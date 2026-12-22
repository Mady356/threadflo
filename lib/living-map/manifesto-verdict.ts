/**
 * An agent verdict: what two agents on a Mac found when they judged a map item against its manifesto
 * (docs/architecture/hq-shared-worker.md, "Judging an item against its manifesto"). Pure, and safe in the browser.
 *
 * A verdict is never a rating. HQ reads the receipt a Mac posted, recounts it here, and shows it as the agents'
 * verdict. It becomes a rating only through the existing assessment proposal and a founder's approval.
 * Nothing the Mac computed is trusted: the count, the overall answer and the level are derived again from the criteria.
 */

export const assessFormat = "threadflo-hq-mac/assess/1";
export const assessReceiptFormat = "threadflo-hq-mac/assess-receipt/1";
export const assessPolicy = "read-only-assess-v1";
export const judges = ["codex", "claude", "gemini"] as const;
/** The 1–5 scale every rating uses (`goalScale` in the map directory shows the same names). */
export const levelNames = ["Goal defined", "Early progress", "Core path works", "Close to goal", "Goal met"] as const;

export type CriterionVerdict = "met" | "not_met" | "unclear";
export type VerdictEvidence = { path: string; lines: string; note: string };
export type JudgedCriterion = {
  id: string; verdict: CriterionVerdict;
  /** What each judge said, in the plan's order. Both are kept when they disagree. */
  judged: { judge: string; verdict: CriterionVerdict; reason: string }[];
  evidence: VerdictEvidence[];
};
export type AgentVerdict = {
  component: string; manifestoPath: string; manifestoRevision: string; base: string; judges: string[]; judgedAt: string | null;
  overall: "achieved" | "not_yet"; met: number; total: number; level: 1 | 2 | 3 | 4 | 5;
  criteria: JudgedCriterion[]; gaps: string[]; nextCheck: string;
  /** Evidence paths a judge cited that are not in the commit. They were dropped and never count. */
  dropped: number;
};
export type VerdictSummary = Omit<AgentVerdict, "criteria" | "gaps" | "nextCheck"> & { goal: string; at: string };

const isObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown, limit: number) => typeof value === "string" ? value.slice(0, limit) : "";
const verdicts = ["met", "not_met", "unclear"];
const sha = /^[0-9a-f]{64}$/, commit = /^[0-9a-f]{40}$/;

/**
 * The suggested level, from the criteria alone. `met` counts criteria both judges found met, with evidence in the commit.
 *   5 Goal met         every criterion is met
 *   4 Close to goal    at least two thirds are met
 *   3 Core path works  at least half are met
 *   2 Early progress   at least one is met
 *   1 Goal defined     none is met
 */
export function suggestedLevel(met: number, total: number): 1 | 2 | 3 | 4 | 5 {
  if (!(total > 0) || !(met > 0)) return 1;
  if (met >= total) return 5;
  if (3 * met >= 2 * total) return 4;
  if (2 * met >= total) return 3;
  return 2;
}

/** Reads the receipt of a finished judge job. Null when it is not one, or names a criterion twice. */
export function readVerdict(candidate: unknown): AgentVerdict | null {
  const receipt = isObject(candidate) && isObject(candidate.receipt) ? candidate.receipt : null;
  if (!receipt || receipt.format !== assessReceiptFormat || typeof receipt.component !== "string" || !sha.test(String(receipt.manifestoRevision)) ||
      !commit.test(String(receipt.base)) || !Array.isArray(receipt.criteria) || !receipt.criteria.length || receipt.criteria.length > 12 ||
      !Array.isArray(receipt.judges) || receipt.judges.length !== 2 || receipt.judges[0] === receipt.judges[1] ||
      !receipt.judges.every(judge => (judges as readonly string[]).includes(judge as string))) return null;
  const criteria: JudgedCriterion[] = [];
  for (const item of receipt.criteria) {
    if (!isObject(item) || typeof item.id !== "string" || !/^D[1-9]\d?$/.test(item.id) || criteria.some(seen => seen.id === item.id) ||
        !verdicts.includes(item.verdict as string)) return null;
    const judged = (Array.isArray(item.judged) ? item.judged : []).filter(isObject).slice(0, 2).map(one => ({
      judge: text(one.judge, 20), verdict: (verdicts.includes(one.verdict as string) ? one.verdict : "unclear") as CriterionVerdict, reason: text(one.reason, 400) }));
    const evidence = (Array.isArray(item.evidence) ? item.evidence : []).filter(isObject).filter(one => typeof one.path === "string" && one.path)
      .slice(0, 6).map(one => ({ path: text(one.path, 240), lines: /^\d+(-\d+)?$/.test(String(one.lines)) ? String(one.lines) : "", note: text(one.note, 300) }));
    // Met needs both judges and a file to open. Anything less is shown as unclear, whatever the Mac wrote.
    const met = item.verdict === "met" && judged.length === 2 && judged.every(one => one.verdict === "met") && evidence.length > 0;
    criteria.push({ id: item.id, verdict: met ? "met" : item.verdict === "met" ? "unclear" : item.verdict as CriterionVerdict, judged, evidence });
  }
  const met = criteria.filter(item => item.verdict === "met").length;
  return {
    component: receipt.component, manifestoPath: text(receipt.manifestoPath, 200), manifestoRevision: String(receipt.manifestoRevision),
    base: String(receipt.base), judges: receipt.judges as string[],
    judgedAt: typeof receipt.judgedAt === "string" && !Number.isNaN(Date.parse(receipt.judgedAt)) ? receipt.judgedAt : null,
    overall: met === criteria.length ? "achieved" : "not_yet", met, total: criteria.length, level: suggestedLevel(met, criteria.length), criteria,
    gaps: (Array.isArray(receipt.gaps) ? receipt.gaps : []).filter((gap): gap is string => typeof gap === "string" && Boolean(gap)).slice(0, 8).map(gap => gap.slice(0, 300)),
    nextCheck: text(receipt.nextCheck, 300), dropped: Number.isSafeInteger(receipt.dropped) ? receipt.dropped as number : 0,
  };
}

/** A verdict holds only for the manifesto revision it judged. An edited manifesto, or none, makes it stale. */
export const verdictStale = (verdict: Pick<AgentVerdict, "manifestoRevision">, current: string | null | undefined) =>
  !current || verdict.manifestoRevision !== current;

export type VerdictCounts = { achieved: number; notYet: number; notJudged: number };
/** Items by their latest verdict that is not stale. `revisionOf` gives the current manifesto revision of an item. */
export function verdictCounts(items: string[], latest: Pick<VerdictSummary, "component" | "overall" | "manifestoRevision">[],
    revisionOf: (id: string) => string | null | undefined): VerdictCounts {
  const counts = { achieved: 0, notYet: 0, notJudged: 0 };
  for (const id of items) {
    const verdict = latest.find(item => item.component === id);
    if (!verdict || verdictStale(verdict, revisionOf(id))) counts.notJudged++;
    else if (verdict.overall === "achieved") counts.achieved++;
    else counts.notYet++;
  }
  return counts;
}

export type AssessPlan = { kind: "assess"; format: string; component: string; manifestoPath: string; manifestoRevision: string; base: string;
  judge: string; second: string; limits: { starts: string; minutes: string }; boundary: string; unavailable: string[] };
/** The plan a Mac proposes for a judge job, exactly as `assessPlan()` in hq-mac/judge.mjs builds it. */
export function readAssessPlan(plan: unknown): AssessPlan | null {
  if (!isObject(plan) || plan.format !== assessFormat || plan.kind !== "assess" || !isObject(plan.limits)) return null;
  return { kind: "assess", format: assessFormat, component: text(plan.component, 100), manifestoPath: text(plan.manifestoPath, 200),
    manifestoRevision: text(plan.manifestoRevision, 64), base: text(plan.base, 40), judge: text(plan.judge, 20), second: text(plan.second, 20),
    limits: { starts: text(plan.limits.starts, 4), minutes: text(plan.limits.minutes, 4) }, boundary: text(plan.boundary, 400),
    unavailable: Array.isArray(plan.unavailable) ? plan.unavailable.filter((item): item is string => typeof item === "string") : [] };
}

/** The rating proposal a founder may make from a verdict: the wording HQ records, never a score of its own. */
export function verdictProposal(verdict: AgentVerdict, names: (judge: string) => string) {
  const unmet = verdict.criteria.filter(item => item.verdict !== "met");
  const rationale = `Agent verdict, not a founder's judgement. ${names(verdict.judges[0])} and ${names(verdict.judges[1])} judged this item ` +
    `at commit ${verdict.base.slice(0, 12)} against manifesto revision ${verdict.manifestoRevision.slice(0, 12)}: ` +
    `${verdict.met} of ${verdict.total} criteria met` + (unmet.length ? ` (${unmet.map(item => item.id + " " + item.verdict.replace("_", " ")).join(", ")}).` : ".") +
    ` Suggested level ${verdict.level}, ${levelNames[verdict.level - 1]}. It holds only for that commit and that manifesto revision.`;
  const milestone = verdict.level === 5 ? null
    : (verdict.nextCheck || verdict.gaps[0] || "Meet " + unmet.map(item => item.id).join(", ") + " in the manifesto.").slice(0, 350);
  return { score: verdict.level, rationale: rationale.slice(0, 900), milestone };
}

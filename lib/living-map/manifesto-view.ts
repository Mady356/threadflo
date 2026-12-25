import { agentName, type WorkerJobView } from "./hq-work";
import { judgeable, sourceUrl, type LoadedManifesto } from "./manifesto";
import { levelNames, verdictStale, type AgentVerdict, type CriterionVerdict, type VerdictCounts, type VerdictSummary } from "./manifesto-verdict";

/**
 * Pure helpers for the manifesto and agent-verdict blocks in HQ. They only put what the server returned into
 * plain words. An agent verdict is never worded as a rating, and never as approved.
 */

type Tone = "neutral" | "accent" | "warn" | "ok";
export const manifestoStatus = (manifesto: Pick<LoadedManifesto, "status">): { label: string; tone: Tone } =>
  manifesto.status === "approved" ? { label: "Approved by founders", tone: "ok" } : { label: "Draft", tone: "warn" };

const open = ["queued", "claimed", "discovery", "awaiting_plan_approval", "running", "candidate_ready", "paused", "stalled"];
/** The open judge job for an item, if any. One at a time. */
export const openJudgeJob = (jobs: Pick<WorkerJobView, "goal" | "kind" | "assess" | "state">[], component: string) =>
  jobs.find(job => job.kind === "assess" && job.assess?.component === component && open.includes(job.state)) ?? null;

/** Whether "Ask agents to judge" can be pressed, and the reason when it cannot. */
export function judgeAction(input: { queue: "loading" | "ready" | "unset" | "failed"; manifesto: Pick<LoadedManifesto, "criteria"> | null;
    jobs: Pick<WorkerJobView, "goal" | "kind" | "assess" | "state">[]; component: string }): { enabled: boolean; reason: string; job: string | null } {
  const off = (reason: string, job: string | null = null) => ({ enabled: false, reason, job });
  if (!input.manifesto) return off("This item has no manifesto yet.");
  if (!judgeable(input.manifesto)) return off("The manifesto has no criteria yet. Write \"Done means\" first.");
  if (input.queue === "unset") return off("The Mac queue isn’t set up on this HQ yet.");
  if (input.queue === "loading") return off("Checking the Mac queue…");
  if (input.queue === "failed") return off("Couldn’t reach the Mac queue.");
  const job = openJudgeJob(input.jobs, input.component);
  if (job) return off("A judge job for this item is already open.", job.goal);
  return { enabled: true, reason: "Two agents on a founder’s Mac read the code and judge each criterion. It runs only after a founder approves the plan. Then a person confirms it on the Mac, unless that Mac runs small jobs without asking.", job: null };
}

const words: Record<CriterionVerdict, { label: string; tone: Tone }> = {
  met: { label: "Met", tone: "ok" }, not_met: { label: "Not met", tone: "warn" }, unclear: { label: "Unclear", tone: "neutral" },
};
export const criterionLabel = (verdict: CriterionVerdict) => words[verdict] ?? words.unclear;
export const judgedBy = (judges: string[]) => judges.map(agentName).join(" and ");
/** "Judged at commit 1a2b3c4d against manifesto revision 9f8e7d6c5b4a". */
export const judgedLine = (verdict: Pick<VerdictSummary, "base" | "manifestoRevision">) =>
  `Judged at commit ${verdict.base.slice(0, 8)} against manifesto revision ${verdict.manifestoRevision.slice(0, 12)}`;

export type VerdictView = {
  /** Achieved, or Not yet. Never a level, never "approved". */
  label: "Achieved" | "Not yet"; tone: Tone; count: string; judged: string; by: string; stale: boolean; staleText: string;
  /** "Agents suggest 4/5 · Close to goal". A suggestion until a founder approves a rating. */
  suggestion: string;
};
export function verdictView(verdict: Pick<VerdictSummary, "overall" | "met" | "total" | "level" | "base" | "manifestoRevision" | "judges">,
    current: string | null | undefined): VerdictView {
  const stale = verdictStale(verdict, current);
  return {
    label: verdict.overall === "achieved" ? "Achieved" : "Not yet", tone: stale ? "neutral" : verdict.overall === "achieved" ? "ok" : "warn",
    count: `${verdict.met} of ${verdict.total} criteria met`, judged: judgedLine(verdict), by: judgedBy(verdict.judges), stale,
    staleText: stale ? "Stale: the manifesto changed after this verdict. Ask the agents to judge again." : "",
    suggestion: `Agents suggest ${verdict.level}/5 · ${levelNames[verdict.level - 1]}`,
  };
}

export type CriterionRow = { id: string; text: string; label: string; tone: Tone; reasons: string[];
  evidence: { path: string; href: string | null; note: string }[] };
/** One row for each judged criterion. The criterion's words come from the manifesto only while the verdict is not stale. */
export function criterionRows(verdict: Pick<AgentVerdict, "criteria" | "base" | "manifestoRevision">, manifesto: Pick<LoadedManifesto, "criteria" | "revision"> | null): CriterionRow[] {
  const fresh = manifesto && !verdictStale(verdict, manifesto.revision) ? manifesto : null;
  return verdict.criteria.map(item => {
    const disagree = item.judged.length === 2 && item.judged[0].verdict !== item.judged[1].verdict;
    const reasons = item.judged.filter(one => one.reason).map(one => `${agentName(one.judge)}${disagree ? " (" + criterionLabel(one.verdict).label.toLowerCase() + ")" : ""}: ${one.reason}`);
    return { id: item.id, text: fresh?.criteria.find(criterion => criterion.id === item.id)?.text ?? "", ...criterionLabel(item.verdict),
      reasons: disagree ? ["The two agents disagree.", ...reasons] : reasons,
      // A withheld path has no link: its name did not leave the Mac.
      evidence: item.evidence.map(one => ({ path: one.path + (one.lines ? ":" + one.lines : ""), note: one.note,
        href: one.path.startsWith("withheld ") ? null : sourceUrl(verdict.base, one.path, one.lines) })) };
  });
}

/** "3 achieved · 10 not yet · 116 not judged". Agent verdicts only, shown apart from founder-approved ratings. */
export const countsLine = (counts: VerdictCounts) => `${counts.achieved} achieved · ${counts.notYet} not yet · ${counts.notJudged} not judged`;

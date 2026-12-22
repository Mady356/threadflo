/**
 * Steward jobs: four read-only checks a founder asks a Mac to run (docs/architecture/hq-shared-worker.md, "Steward jobs").
 * Pure, and safe in the browser.
 *
 * A report is a suggestion. HQ reads the receipt a Mac posted and checks it again here: the check and the commit must be
 * the ones the job's packet pinned, every row's status must be one HQ knows, the counts are counted here, links are built
 * here from a pull request number or two commits, and all text is cut to length. Nothing in a report approves a plan,
 * sets a rating, edits the backlog or passes a release gate. There is no action that turns a report into any of those.
 */

export const stewardFormat = "threadflo-hq-mac/steward/1";
export const stewardReceiptFormat = "threadflo-hq-mac/steward-receipt/1";
export const stewardPolicy = "read-only-steward-v1";
export const stewardAgents = ["release-steward", "stack-librarian", "findings-triage", "evaluation-steward"] as const;
export type StewardAgent = typeof stewardAgents[number];
export const isStewardAgent = (value: unknown): value is StewardAgent => (stewardAgents as readonly string[]).includes(value as string);

/** What a founder sees for each check: the button, the job title and one plain line about what it reads. */
export const stewardChecks: Record<StewardAgent, { button: string; title: string; reads: string; github: boolean }> = {
  "release-steward": { button: "Check releases", title: "Check releases", github: true,
    reads: "What is deployed, how far main is ahead of it, and which migration files main adds. It cannot see a database." },
  "stack-librarian": { button: "Check PR stacks", title: "Check pull request stacks", github: true,
    reads: "Open pull requests: stale bases, missing reviews, failing or blocked checks, and closed work that never landed." },
  "findings-triage": { button: "Triage findings", title: "Triage findings", github: false,
    reads: "Every engineering finding against the files it cites, with a suggested status and order. The backlog is not edited." },
  "evaluation-steward": { button: "Compare evaluations", title: "Compare evaluations", github: false,
    reads: "Runs the registered evaluations and compares the scores with the last run recorded here." },
};

export type StewardTone = "attention" | "unverified" | "info" | "ok";
export const stewardToneLabel: Record<StewardTone, string> = { attention: "Needs attention", unverified: "Not verified", info: "For information", ok: "Fine" };
export type StewardRow = { tone: StewardTone; title: string; detail: string; href: string | null };
export type StewardReport = {
  agent: StewardAgent; base: string; ranAt: string | null; headline: string; rows: StewardRow[];
  /** Counted by HQ from the rows it accepted, not taken from the Mac. */
  tally: Record<StewardTone, number>;
  /** Rows the Mac left out to stay within the receipt limit, and pieces of text it withheld as private-looking. */
  omitted: number; withheld: number; caveats: string[];
  /** Evaluation runs only: the score lines the next run is compared with. Checked again before they are reused. */
  history: string[];
};
export type StewardPlan = { kind: "steward"; format: string; agent: StewardAgent; base: string; source: "github" | "checkout"; reads: string;
  compares: string | null; limits: { starts: string; minutes: string }; boundary: string };

const isObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
// eslint-disable-next-line no-control-regex
const text = (value: unknown, limit: number) => typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, " ").trim().slice(0, limit) : "";
const count = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0 ? Math.min(value as number, 9999) : 0;
const commit = /^[0-9a-f]{40}$/;
const tones: readonly string[] = ["attention", "unverified", "info", "ok"];
const github = "https://github.com/Mady356/threadflo/";

/** A link HQ builds itself, from a pull request number or two full commits. Anything else gets no link. */
export function stewardLink(ref: unknown): string | null {
  if (typeof ref !== "string") return null;
  return /^pull\/\d{1,7}$/.test(ref) || /^compare\/[0-9a-f]{40}\.\.\.[0-9a-f]{40}$/.test(ref) ? github + ref : null;
}

/** Reads the receipt of a finished steward job. Null when it is not one. `pinned` is what the job's own packet says. */
export function readStewardReport(candidate: unknown, pinned?: { agent: string; baseline: string } | null): StewardReport | null {
  const receipt = isObject(candidate) && isObject(candidate.receipt) ? candidate.receipt : null;
  if (!receipt || receipt.format !== stewardReceiptFormat || receipt.kind !== "steward" || !isStewardAgent(receipt.agent) ||
      !commit.test(String(receipt.base)) || !Array.isArray(receipt.rows) || receipt.rows.length > 80) return null;
  // A receipt about another check or another commit than the one HQ queued is not this job's report.
  if (pinned && (pinned.agent !== receipt.agent || pinned.baseline !== receipt.base)) return null;
  const rows: StewardRow[] = [];
  const tally: Record<StewardTone, number> = { attention: 0, unverified: 0, info: 0, ok: 0 };
  for (const item of receipt.rows) {
    if (!isObject(item) || !tones.includes(item.tone as string)) return null;
    const tone = item.tone as StewardTone;
    rows.push({ tone, title: text(item.title, 160) || "Untitled", detail: text(item.detail, 500), href: stewardLink(item.ref) });
    tally[tone]++;
  }
  return {
    agent: receipt.agent, base: String(receipt.base),
    ranAt: typeof receipt.ranAt === "string" && !Number.isNaN(Date.parse(receipt.ranAt)) ? receipt.ranAt : null,
    headline: text(receipt.headline, 220), rows, tally, omitted: count(receipt.omitted), withheld: count(receipt.withheld),
    caveats: (Array.isArray(receipt.caveats) ? receipt.caveats : []).map(item => text(item, 260)).filter(Boolean).slice(0, 8),
    history: receipt.agent === "evaluation-steward" && Array.isArray(receipt.history)
      ? receipt.history.filter((line): line is string => typeof line === "string" && line.length > 1 && line.length <= 4000 && !/[\u0000-\u001f\u007f]/.test(line)).slice(0, 4) : [],
  };
}

/** "3 need attention · 2 not verified · 4 fine", counted by HQ. */
export function stewardTallyText(report: Pick<StewardReport, "tally" | "omitted">) {
  const { attention, unverified, info, ok } = report.tally;
  const parts = [attention ? attention + (attention === 1 ? " needs attention" : " need attention") : "", unverified ? unverified + " not verified" : "",
    info ? info + " for information" : "", ok ? ok + " fine" : "", report.omitted ? report.omitted + " more not shown" : ""].filter(Boolean);
  return parts.join(" · ") || "Nothing to report";
}

/** The plan a Mac proposes for a steward job, exactly as `stewardPlan()` in hq-mac/steward.mjs builds it. */
export function readStewardPlan(plan: unknown): StewardPlan | null {
  if (!isObject(plan) || plan.format !== stewardFormat || plan.kind !== "steward" || !isStewardAgent(plan.agent) || !isObject(plan.limits)) return null;
  return { kind: "steward", format: stewardFormat, agent: plan.agent, base: text(plan.base, 40), source: plan.source === "github" ? "github" : "checkout",
    reads: text(plan.reads, 400), compares: typeof plan.compares === "string" && /^\d$/.test(plan.compares) ? plan.compares : null,
    limits: { starts: text(plan.limits.starts, 4), minutes: text(plan.limits.minutes, 4) }, boundary: text(plan.boundary, 700) };
}

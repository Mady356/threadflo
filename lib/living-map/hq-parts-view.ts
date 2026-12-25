import type { WorkerJobView } from "./hq-work";

/** The plans HQ can build part by part. Pure: safe for the browser. Each file is on main and read by the Mac, not by HQ. */
export type RepoPlan = { id: string; name: string; file: string; about: string };
export const partPolicy = "repo-part-v1";
export const repoPlans: readonly RepoPlan[] = [
  { id: "hq-sales", name: "HQ Sales", file: "docs/plans/hq-sales.md", about: "The sales board, Gmail, suggestions and call notes, in five parts." },
];
export const findRepoPlan = (id: unknown) => repoPlans.find(plan => plan.id === id) ?? null;

export const isPartJob = (job: Pick<WorkerJobView, "kind">) => job.kind === "part";
const ended = ["awaiting_delivery", "failed", "cancelled"];
type Row = Pick<WorkerJobView, "kind" | "part" | "state" | "goal">;
/** The job building a part of this plan now, else the newest one. The list is newest first. */
export function partJob<T extends Row>(jobs: T[], plan: RepoPlan): { open: T | null; last: T | null } {
  const mine = jobs.filter(job => isPartJob(job) && job.part?.plan === plan.file);
  return { open: mine.find(job => !ended.includes(job.state)) ?? null, last: mine[0] ?? null };
}
/** What approving a part also says is done: the founder's line before it, from the plan itself. */
export function partConfirms(plan: unknown): string | null {
  const value = plan && typeof plan === "object" && !Array.isArray(plan) ? plan as Record<string, unknown> : {};
  return value.format === "threadflo-hq-mac/part/1" && typeof value.confirms === "string" && value.confirms.trim() ? value.confirms.trim() : null;
}

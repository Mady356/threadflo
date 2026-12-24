/**
 * The draft pull request of a finished build job (docs/architecture/hq-shared-worker.md, "Delivery"). Pure and safe in
 * the browser. The Mac reports a number, a branch and a commit, or a reason. HQ checks each part, keeps them beside the
 * job's result (`candidate.delivery`) and always builds the link itself: an address from a Mac is never stored or shown.
 */

export const deliveryRepository = "Mady356/threadflo";
export const deliveryBase = "main";
/** After this many tries that ended without an answer from the Mac, HQ stops asking and a founder decides. */
export const deliveryAttempts = 3;

type Json = Record<string, unknown>;
export const isObject = (value: unknown): value is Json => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const branchOf = /^hq\/job-([0-9a-f]{8})(?:-[2-9])?$/;
/** What HQ shows. A cloud job's branch has Claude's own prefix; a Mac may never report one (`branchOf`). */
const shownBranch = /^(?:hq\/job-|claude\/hq-job-)[0-9a-f]{8}(?:-[2-9])?$/;
const commitOf = /^[0-9a-f]{40}$/;
const reasonOf = /^[a-z][a-z0-9_]{0,63}$/;
const isNumber = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0 && (value as number) < 1_000_000_000;

export const pullRequestUrl = (number: number) => `https://github.com/${deliveryRepository}/pull/${number}`;
/** The number in exactly this repository's pull request address, or null. */
export function pullRequestNumber(url: unknown): number | null {
  const found = typeof url === "string" ? /^https:\/\/github\.com\/Mady356\/threadflo\/pull\/([1-9][0-9]{0,8})$/.exec(url) : null;
  return found && found[0] === url ? Number(found[1]) : null;
}

export type DeliveryReport = { state: "opened"; number: number; branch: string; commit: string } | { state: "kept"; reason: string; detail?: string };
/** What a Mac says happened, or null when any part is not exactly what HQ expects for this job. */
export function readDeliveryReport(value: unknown, goal: string): DeliveryReport | null {
  if (!isObject(value)) return null;
  const keys = Object.keys(value).sort().join();
  if (value.state === "opened") {
    const { url, branch, commit } = value;
    const number = pullRequestNumber(url);
    const job = typeof branch === "string" ? branchOf.exec(branch)?.[1] : undefined;
    return keys === "branch,commit,state,url" && number !== null && job === goal.slice(0, 8).toLowerCase() && typeof commit === "string" && commitOf.test(commit)
      ? { state: "opened", number, branch: branch as string, commit } : null;
  }
  if (value.state !== "kept" || (keys !== "reason,state" && keys !== "detail,reason,state") || typeof value.reason !== "string" || !reasonOf.test(value.reason)) return null;
  const { detail } = value;
  if (detail !== undefined && (typeof detail !== "string" || !detail || detail.length > 200 || /[\u0000-\u001f\u007f]/.test(detail))) return null;
  return { state: "kept", reason: value.reason, ...(detail === undefined ? {} : { detail: detail as string }) };
}

/**
 * planned: the approved plan says the Mac opens it. requested: a founder asked. opening: a Mac is on it. opened: done.
 * kept: it was not opened, and the patches are on the Mac.
 */
export type JobDelivery = { state: "planned" | "requested" | "opening" | "opened" | "kept"; attempt: number;
  number: number | null; url: string | null; branch: string | null; reason: string | null; detail: string | null };
type JobPart = { state: string; candidate: unknown };

/** The delivery of a job as HQ stored it. A Mac that stopped partway too often counts as "kept". */
export function jobDelivery(job: JobPart): JobDelivery | null {
  const value = isObject(job.candidate) ? job.candidate.delivery : null;
  if (!isObject(value) || !["planned", "requested", "opening", "opened", "kept"].includes(String(value.state))) return null;
  const attempt = Number.isSafeInteger(value.attempt) && (value.attempt as number) > 0 ? value.attempt as number : 0;
  const none = { number: null, url: null, branch: null, reason: null, detail: null };
  if (value.state === "opened") {
    return isNumber(value.number) ? { ...none, state: "opened", attempt, number: value.number, url: pullRequestUrl(value.number),
      branch: typeof value.branch === "string" && shownBranch.test(value.branch) ? value.branch : null } : null;
  }
  if (value.state === "kept") {
    return { ...none, state: "kept", attempt, reason: typeof value.reason === "string" ? value.reason : null, detail: typeof value.detail === "string" ? value.detail.slice(0, 200) : null };
  }
  if (value.state === "opening" && job.state !== "candidate_ready" && attempt >= deliveryAttempts) return { ...none, state: "kept", attempt, reason: "delivery_interrupted" };
  return { ...none, state: value.state as JobDelivery["state"], attempt };
}

/** Whether a plan ends in a draft pull request to this repository's main branch. */
export const plansPullRequest = (plan: unknown) => isObject(plan) && isObject(plan.delivery) && plan.delivery.mode === "draft_pull_request" &&
  plan.delivery.repository === deliveryRepository && plan.delivery.base === deliveryBase;

export type PlanDelivery = { opens: boolean; branch: string; reason: string | null };
/** What a plan says happens to a finished result. Null for a plan made before plans said so. */
export function planDelivery(plan: unknown): PlanDelivery | null {
  if (!isObject(plan) || !isObject(plan.delivery)) return null;
  const { branch, reason } = plan.delivery;
  return plansPullRequest(plan) ? { opens: true, branch: typeof branch === "string" && shownBranch.test(branch) ? branch : "", reason: null }
    : { opens: false, branch: "", reason: typeof reason === "string" ? reason : null };
}

const reasons: Record<string, string> = {
  gh_missing: "the GitHub command line tool (gh) is not installed on the Mac",
  gh_not_signed_in: "the GitHub command line tool (gh) on the Mac is not signed in, or could not reach GitHub",
  git_identity_missing: "git on the Mac has no name and email set",
  baseline_unprotected: "the job started from a version of the code that would let Vercel build the branch. Queue the job again to use the current version",
  baseline_not_on_main: "the version the job started from is not on main",
  sensitive_files: "it changes files HQ never sends to GitHub, such as settings, database, sign-in, money or stock code",
  private_text: "the change contains something that looks like a key, an email address or a private path",
  files_differ: "the job changed a file that is not in the approved plan",
  patch_changed: "the patches on the Mac are missing or no longer match the recorded fingerprints",
  patch_does_not_apply: "the patches no longer apply cleanly to the version the job started from",
  digest_mismatch: "the plan fingerprint did not match",
  origin_mismatch: "the Mac's copy of the code does not point at the Threadflo repository",
  github_unreachable: "the Mac could not read the repository on GitHub. Check its internet and GitHub sign-in",
  push_failed: "GitHub did not accept the branch from the Mac. Check that its GitHub sign-in can write to the repository",
  branch_changed: "someone changed the job's branch on GitHub",
  branch_taken: "every branch name for this job is already used on GitHub",
  drafts_not_supported: "GitHub does not allow draft pull requests on this repository's plan, and HQ never opens a ready one",
  pull_request_failed: "GitHub did not open the pull request. The branch may already be there; trying again uses it",
  low_disk_space: "the Mac is low on disk space",
  stopped_on_mac: "it was stopped on the Mac",
  delivery_interrupted: "the Mac stopped partway three times",
  delivery_failed: "the Mac could not finish the step",
};
export const deliveryReason = (code: string | null | undefined) => !code ? "no reason was given" : Object.hasOwn(reasons, code) ? reasons[code] : code.replaceAll("_", " ");
// Trying again cannot change these: the job itself would have to be different.
const final = ["sensitive_files", "private_text", "files_differ", "patch_does_not_apply", "digest_mismatch", "baseline_unprotected", "baseline_not_on_main", "patch_changed"];

/** A founder can ask for the pull request: a finished build job with patches, none planned or open, and a reason that can change. */
export function canRequestPullRequest(job: JobPart & { kind?: string; plan?: unknown; worker?: string | null }) {
  if (job.state !== "awaiting_delivery" || job.kind === "assess" || job.kind === "steward" || !job.worker || !isObject(job.candidate) || !isObject(job.candidate.receipt)) return false;
  const delivery = jobDelivery(job);
  if (delivery) return delivery.state === "kept" && !final.includes(delivery.reason ?? "");
  return !final.includes(planDelivery(job.plan)?.reason ?? "");
}

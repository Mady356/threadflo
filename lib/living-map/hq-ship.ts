import { deliveryRepository, isObject, jobDelivery, pullRequestUrl } from "./hq-delivery";
import { cloudDevice } from "./hq-cloud-view";
import { ownLimits, ownReason } from "./hq-improve-view";
import { suites as knownSuites } from "./hq-loop";

/**
 * What happens to a finished job's draft pull request (docs/architecture/hq-shared-worker.md, "Merge"). Pure and safe in
 * the browser. HQ holds no GitHub credentials: the Mac that built the job checks, merges and closes, and reports back.
 * HQ keeps the answer beside the job's result (`candidate.ship`), checks every part of it and builds every link itself.
 *
 *  - Nothing is merged without a founder's press, and a press names the job, the pull request, its exact commit and the
 *    exact commit of main it was checked with. The one exception is a small job HQ started by itself, while a founder
 *    allows that (docs/architecture/hq-improve.md): HQ asks for exactly the same merge, and every text here says it was HQ.
 *  - No Merge is offered before the Mac has checked that exact pair.
 */

export const shipAttempts = 3;
/** A press the Mac did not get to within this time merges nothing: main and people's minds move on. */
export const mergeMinutes = 60;
/** How often a Mac looks whether the HQ deployment of a merge finished: about once a minute. */
export const watchLooks = 40;
/** Follow-ups of one task, over Slack and HQ together. */
export const changeLimit = 5;

type Json = Record<string, unknown>;
const commitOf = /^[0-9a-f]{40}$/;
const reasonOf = /^[a-z][a-z0-9_]{0,63}$/;
const isCount = (value: unknown, max = 1_000_000): value is number => Number.isSafeInteger(value) && (value as number) >= 0 && (value as number) <= max;
const isCommit = (value: unknown): value is string => typeof value === "string" && commitOf.test(value);

/** What the Mac is asked next, and what it may answer to each. */
const answers: Record<string, string[]> = {
  checking: ["checked", "blocked", "merged", "closed"], merging: ["merged", "blocked", "closed"],
  closing: ["closed", "open", "merged"], watching: ["deployment"],
};
export type ShipChecks = { main: string; files: number; added: number; removed: number; linted: number; suites: string[];
  github: { passed: number; failed: number; running: number } };
export type ShipReport = ({ state: "checked"; head: string } & ShipChecks)
  | { state: "blocked"; reason: string; detail?: string }
  | { state: "merged"; head: string; merge: string; by_hand: boolean; exact: boolean }
  | { state: "closed"; by_hand: boolean } | { state: "open"; reason: string } | { state: "deployment"; live: "live" | "failed" | "waiting" | "unknown" };

const readGithub = (value: unknown) => isObject(value) && Object.keys(value).sort().join() === "failed,passed,running" &&
  [value.passed, value.failed, value.running].every(count => isCount(count, 1000)) ? value as ShipChecks["github"] : null;
/** A Mac's answer to `asked`, or null when any part is not exactly what HQ expects. */
export function readShipReport(value: unknown, asked: unknown): ShipReport | null {
  if (!isObject(value) || typeof value.state !== "string" || typeof asked !== "string" || !Object.hasOwn(answers, asked) || !answers[asked].includes(value.state)) return null;
  const keys = Object.keys(value).sort().join();
  switch (value.state) {
    case "checked": {
      const { suites, github } = value;
      return keys === "added,files,github,head,linted,main,removed,state,suites" && isCommit(value.head) && isCommit(value.main) && isCount(value.files, 10_000) && value.files > 0 &&
        isCount(value.added) && isCount(value.removed) && isCount(value.linted, 10_000) && readGithub(github) && Array.isArray(suites) &&
        new Set(suites).size === suites.length && suites.every(name => typeof name === "string" && Object.hasOwn(knownSuites, name)) ? value as ShipReport : null;
    }
    case "blocked": {
      const { detail } = value;
      return (keys === "reason,state" || keys === "detail,reason,state") && typeof value.reason === "string" && reasonOf.test(value.reason) &&
        // eslint-disable-next-line no-control-regex
        (detail === undefined || (typeof detail === "string" && detail.length > 0 && detail.length <= 300 && !/[\u0000-\u001f\u007f]/.test(detail))) ? value as ShipReport : null;
    }
    case "merged": return keys === "by_hand,exact,head,merge,state" && isCommit(value.head) && isCommit(value.merge) && typeof value.by_hand === "boolean" && typeof value.exact === "boolean" ? value as ShipReport : null;
    case "closed": return keys === "by_hand,state" && typeof value.by_hand === "boolean" ? value as ShipReport : null;
    case "open": return keys === "reason,state" && typeof value.reason === "string" && reasonOf.test(value.reason) ? value as ShipReport : null;
    default: return keys === "live,state" && ["live", "failed", "waiting", "unknown"].includes(String(value.live)) ? value as ShipReport : null;
  }
}

/**
 * check: due. checking: a Mac is on it. ready: checked, a founder may merge. blocked: not mergeable from here, with the reason.
 * merge: a founder pressed. merging: a Mac is on it. merged. closed. replaced: a follow-up job took over; the draft stays
 * open until that job has its own. close and closing: it is being closed because it has.
 */
export type ShipState = "check" | "checking" | "ready" | "blocked" | "merge" | "merging" | "merged" | "closed" | "replaced" | "close" | "closing";
const states: ShipState[] = ["check", "checking", "ready", "blocked", "merge", "merging", "merged", "closed", "replaced", "close", "closing"];
export type JobShip = { state: ShipState; number: number; url: string; head: string | null; checks: ShipChecks | null; reason: string | null; detail: string | null;
  by: string | null; merge: string | null; byHand: boolean; exact: boolean; live: "live" | "failed" | "waiting" | "unknown" | null; next: number | null;
  /** HQ merged it by itself, or is about to. */ auto: boolean;
  /** A job of HQ's own: it looks again in a few minutes, or left this to a founder, and why. */ own: { state: "wait" | "leave"; reason: string } | null };
type JobPart = { state: string; candidate: unknown };

export const storedShip = (candidate: unknown): Json | null => isObject(candidate) && isObject(candidate.ship) ? candidate.ship : null;
/** Where the pull request of a job stands. Null: it has none, or no Mac has been asked about it. */
export function jobShip(job: JobPart): JobShip | null {
  const delivery = jobDelivery(job), ship = storedShip(job.candidate);
  if (delivery?.state !== "opened" || !delivery.number || !ship || !states.includes(ship.state as ShipState)) return null;
  const checks = isObject(ship.checks) && isCommit(ship.checks.main) && isCommit(ship.head) ? ship.checks as ShipChecks : null;
  const view: JobShip = { state: ship.state as ShipState, number: delivery.number, url: pullRequestUrl(delivery.number), head: isCommit(ship.head) ? ship.head : null, checks,
    reason: typeof ship.reason === "string" ? ship.reason : null, detail: typeof ship.detail === "string" ? ship.detail.slice(0, 300) : null,
    by: typeof ship.by === "string" ? ship.by : null, merge: isCommit(ship.merge) ? ship.merge : null, byHand: ship.by_hand === true, exact: ship.exact !== false,
    live: ["live", "failed", "waiting", "unknown"].includes(String(ship.live)) ? ship.live as JobShip["live"] : null, next: isCount(ship.next, 1_000_000_000) ? ship.next : null,
    auto: ship.auto === true, own: isObject(ship.own) && (ship.own.state === "wait" || ship.own.state === "leave") && typeof ship.own.reason === "string" ? { state: ship.own.state, reason: ship.own.reason } : null };
  if (view.state === "ready" && (!checks || !view.head)) return { ...view, state: "blocked", reason: "check_failed" };
  // A Mac that stopped partway three times is not asked again by itself.
  if (job.state !== "candidate_ready" && Number(ship.attempt) >= shipAttempts) {
    if (view.state === "checking") return { ...view, state: "blocked", reason: "check_interrupted" };
    if (view.state === "merging") return { ...view, state: "blocked", reason: "merge_unknown" };
    if (view.state === "closing") return { ...view, state: "replaced" };
  }
  return view;
}

const reasons: Record<string, string> = {
  sandbox_unavailable: "the Mac’s sandbox could not be used, and code agents wrote is never run outside it",
  dependencies_differ: "the packages installed on the Mac are not the ones main names. Run npm ci in its Threadflo folder",
  types_failed: "the type check failed, so HQ would not build with this change",
  lint_failed: "the code check that a build also runs (ESLint) failed",
  tests_failed: "a repository test failed with this change",
  check_timeout: "the checks did not finish in time",
  check_failed: "the checks could not run on the Mac",
  check_interrupted: "the Mac stopped partway three times",
  conflicts: "it conflicts with what is on main now",
  git_too_old: "git on the Mac is too old to try the merge first. Update Apple’s Command Line Tools",
  release_guard_changed: "main’s rule that a merge never releases the merchant app is not the one this Mac app knows. Update the app on the Mac after checking that rule",
  head_changed: "the pull request is no longer the commit this job made. Review it on GitHub",
  extra_commits: "someone added commits to the pull request. Review it on GitHub",
  patch_changed: "the pull request does not match the patches on the Mac",
  digest_mismatch: "the plan fingerprint did not match",
  base_changed: "the pull request no longer goes to main",
  sensitive_files: "it changes files HQ never merges",
  origin_mismatch: "the Mac’s copy of the code does not point at the Threadflo repository",
  github_unreachable: "the Mac could not reach GitHub",
  gh_missing: "the GitHub command line tool (gh) is not installed on the Mac",
  gh_not_signed_in: "the GitHub command line tool (gh) on the Mac is not signed in",
  not_mergeable: "GitHub says it cannot be merged now: a branch rule or a conflict is in the way",
  merge_refused: "GitHub did not accept the merge",
  merge_expired: "the Mac got to it more than an hour after the press, so it did nothing",
  merge_unknown: "the Mac stopped partway, and HQ does not know whether it was merged. Look at the pull request on GitHub",
  main_moving: "main kept moving while the Mac was checking",
  low_disk_space: "the Mac is low on disk space",
  stopped_on_mac: "it was stopped on the Mac",
  ship_failed: "the Mac could not finish the step",
};
export const shipReason = (code: string | null) => !code ? "no reason was given" : Object.hasOwn(reasons, code) ? reasons[code] : code.replaceAll("_", " ");
// Checking the same commit again cannot change these.
const settled = ["head_changed", "extra_commits", "patch_changed", "digest_mismatch", "base_changed", "sensitive_files"];

type Finished = JobPart & { kind?: string | null; worker?: string | null; plan?: unknown };
/** A founder may ask the Mac to check (again): nothing is running, and another try could answer differently. */
export function canCheck(job: Finished) {
  // A cloud job's draft is on no Mac: a founder merges it on GitHub.
  if (job.state !== "awaiting_delivery" || !job.worker || job.worker === cloudDevice || jobDelivery(job)?.state !== "opened") return false;
  const ship = jobShip(job);
  return !ship || ship.state === "replaced" || ship.state === "ready" || (ship.state === "blocked" && !settled.includes(ship.reason ?? ""));
}
/** A founder may ask for changes: the job has a draft that is neither merged nor on its way to be. Also while it is being checked. */
export function canChange(job: Finished) {
  if (job.worker === cloudDevice || !["awaiting_delivery", "candidate_ready"].includes(job.state) || jobDelivery(job)?.state !== "opened") return false;
  const ship = jobShip(job);
  // "Unknown" may well be merged: look first.
  return !ship || ["check", "checking", "ready"].includes(ship.state) || (ship.state === "blocked" && ship.reason !== "merge_unknown");
}

const count = (n: number, one: string, many = one + "s") => n + " " + (n === 1 ? one : many);
export const shortCommit = (commit: string) => commit.slice(0, 8);
export const commitUrl = (commit: string) => `https://github.com/${deliveryRepository}/commit/${commit}`;
/** Said beside every Merge button. The Mac refuses to merge when main's own release rule is not the one it knows. */
export const mergeMeaning = "Merging puts this on main and rebuilds HQ (hq.threadflo.in). It never releases the merchant app: that stays a separate step.";
export const sizeOf = (checks: ShipChecks) => `${count(checks.files, "file")}, ${checks.added} added and ${count(checks.removed, "removed line", "removed lines")}`;
/** What was checked and what was not, each a plain line. */
export function checkLines(checks: ShipChecks): { passed: string[]; not: string[] } {
  const { github } = checks;
  return {
    passed: [`Full type check of the app, with this change on top of main at ${shortCommit(checks.main)}`,
      ...(checks.linted ? [`Code check (ESLint) of ${count(checks.linted, "changed file")}`] : []),
      ...(checks.suites.length ? ["Repository tests that use these files: " + checks.suites.join(", ")] : [])],
    not: ["A full production build, how it looks in a browser, and how it behaves with real data",
      ...(checks.suites.length ? [] : ["No repository test on HQ’s list uses these files, so none was run"]),
      ...(github.failed ? [`GitHub’s own checks: ${github.failed} failed there. They do not block this merge; look at them on GitHub`] : []),
      ...(github.running ? [`GitHub’s own checks: ${github.running} still running`] : [])],
  };
}

export type ShipText = { tone: "ok" | "warn" | "accent" | "neutral"; label: string; text: string };
/** Where the pull request stands, in plain words. `who` names the founder who pressed Merge. */
export function shipText(ship: JobShip, who: string | null = null, mac = "The Mac"): ShipText {
  const by = who ?? "A founder", { own } = ship;
  switch (ship.state) {
    case "check": return { tone: "accent", label: "Checking next", text: `${mac} checks it against main next. Merge appears here when the checks pass.` };
    case "checking": return { tone: "accent", label: "Checking", text: `${mac} is checking it against main now. This can take 10 minutes or more.` };
    case "ready": return own?.state === "wait" ? { tone: "accent", label: "HQ merges it soon", text: `The checks on the Mac passed. ${ownReason(own.reason, true)}. HQ looks again every ${ownLimits.minutes} minutes and then merges it by itself. You can also merge it now. ` + mergeMeaning }
      : { tone: "ok", label: "Ready to merge", text: "The checks passed. " + (own ? `HQ did not merge it by itself, because ${ownReason(own.reason)}. ` : "") + "Nothing is merged until a founder presses Merge. " + mergeMeaning };
    case "merge": return { tone: "accent", label: "Merging next", text: `${ship.auto ? "HQ merges this small change by itself." : by + " pressed Merge."} ${mac} checks everything once more and then merges.` };
    case "merging": return { tone: "accent", label: "Merging", text: `${ship.auto ? "HQ merges this small change by itself." : by + " pressed Merge."} ${mac} is checking once more and merging now.` };
    case "blocked": return { tone: "warn", label: ship.reason === "merge_unknown" ? "Look on GitHub" : "Not ready to merge",
      text: (ship.reason === "merge_unknown" ? "Unclear: " : "No Merge button, because ") + shipReason(ship.reason) + "." + (ship.detail ? " " + ship.detail : "") + (own?.state === "wait" ? " HQ checks again by itself in a few minutes." : "") };
    case "merged": return { tone: ship.live === "failed" ? "warn" : "ok", label: "Merged",
      text: (ship.byHand ? "It was merged on GitHub." : ship.auto ? "HQ merged this small change by itself, as a founder allowed on Work." : `${by} pressed Merge, and the Mac that built it merged it.`) + (ship.exact ? "" : " Main moved at the same moment, so this exact combination was not checked.") + " " +
        (ship.live === "live" ? "HQ is live with it." : ship.live === "failed" ? "The HQ deployment FAILED, so HQ still runs the version before it. The merge itself stands."
          : ship.live === "waiting" ? "HQ is being rebuilt; it says here when that is done." : "HQ could not tell whether its deployment finished. Look at Vercel if something seems off.") + " The merchant app was not released." };
    case "replaced": return { tone: "neutral", label: "Replaced", text: "A follow-up job is making a new version. This draft stays open, without a Merge button, until the new one has its own pull request." };
    case "close": case "closing": return { tone: "neutral", label: "Closing", text: `A newer version exists${ship.next ? " as pull request " + ship.next : ""}. ${mac} closes this draft.` };
    default: return { tone: "neutral", label: "Closed", text: ship.byHand ? "The pull request was closed on GitHub without merging." : `Closed without merging${ship.next ? ": pull request " + ship.next + " replaced it" : ""}.` };
  }
}

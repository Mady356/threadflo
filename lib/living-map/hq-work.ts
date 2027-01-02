import type { WhatsAppAttention } from "@/lib/communication-pilot/attention-view";
import type { ConnectionsView } from "./hq-connections";
import type { AgentVerdict, VerdictSummary } from "./manifesto-verdict";
import type { SlackView } from "./hq-slack-view";
import type { NotesView } from "./hq-slack-notes-view";
import type { LogisticsAttentionView, TodayActivityView } from "./hq-today";
import type { TodosView } from "./hq-todos-view";
import { deliveryReason, jobDelivery, planDelivery, type PlanDelivery } from "./hq-delivery";
import { planContext, planNotes, planPicture, type JobContext, type PlanNotes } from "./hq-job-context-view";
import { cloudDevice, cloudFormat, cloudName } from "./hq-cloud-view";
import { jobShip, shipText } from "./hq-ship";
import { planLoop, type Loop } from "./hq-loop";

/**
 * Pure helpers for the HQ Work screens of the Mac worker queue (docs/architecture/hq-shared-worker.md).
 * The founder API (`/api/internal/hq-worker/founder`) is the only source. Nothing here decides a transition:
 * the server enforces every rule, and these helpers only describe what it returned in plain words.
 */

export type WorkerDeviceView = { id: string; name: string; enrolledAt: string; lastSeenAt: string | null; revokedAt: string | null };
export type WorkerJobView = {
  goal: string; state: string; parked: boolean; control: string | null; fence: number; worker: string | null;
  leaseExpiresAt: string | null; stalledAt: string | null; plan: unknown; planSha256: string | null;
  approvedPlanSha256: string | null; approvedBy: string | null; approvedAt: string | null; proposedBy: string | null;
  proposedByName: string | null; anyDevice: boolean; macApproved: boolean; macApprovedBy: string | null;
  /** Its waiting plan looks small (hq-job-size.ts): a hint, the Mac decides. Absent on older servers. */
  small?: boolean;
  /** A small job this Mac started by itself: nobody clicked there. Absent on older servers. */
  macAutomatic?: boolean;
  macApprovedAt: string | null; candidate: unknown; reason: string | null; queuedBy: string | null; queuedAt: string;
  updatedAt: string;
  /** From the stored prompt, derived on the server. The prompt itself is never returned. Absent on older servers. */
  title?: string | null;
  /** "assess" for a judge job: two agents judge one map item against its manifesto, read only. */
  kind?: string;
  assess?: { component: string; manifestoPath: string; manifestoRevision: string; baseline: string } | null;
  /** Set when `kind` is "steward": one of four read-only checks, with no agent, at this commit. */
  steward?: { agent: string; baseline: string } | null;
  /** Set when `kind` is "part": the plan file whose next part this job builds. */
  part?: { plan: string } | null;
  /** The loop a founder asked for when queueing. The plan says whether the Mac took it. Absent on older servers. */
  loop?: unknown;
  /** Whether HQ pinned background for the planner ("given") or the founder left it out. Absent on older servers. */
  context?: "given" | "left_out" | null;
  /** Started from a founder's picture in Slack. */
  picture?: boolean;
  /** Claude plans and builds it in the cloud (hq-cloud.ts). No Mac is asked. Absent on older servers. */
  cloud?: boolean;
  /** HQ started it by itself (docs/architecture/hq-improve.md): the founder who allows that, and the map item. */
  own?: { by: string; item: string | null };
};
/** A judge job only reads. Its plan, steps and result are worded differently. */
export const isJudgeJob = (job: Pick<WorkerJobView, "kind">) => job.kind === "assess";
/** A steward job only reads and reports: a check runs on the Mac, and no agent starts. */
export const isStewardJob = (job: Pick<WorkerJobView, "kind">) => job.kind === "steward";
/** "Judge job · read only", "Steward job · read only" or "HQ job": the kind shown in lists. */
export const jobKindLabel = (job: Pick<WorkerJobView, "kind" | "own">) => job.own ? (isJudgeJob(job) ? "HQ’s own look · read only" : "HQ’s own improvement") : isJudgeJob(job) ? "Judge job · read only" : isStewardJob(job) ? "Steward job · read only" : job.kind === "part" ? "Plan part"
  : isNoteJob(job) ? "HQ job · from a note" : "HQ job";
/** A job a founder queued from a job draft (Slack or a chat): a prose goal for one map item, planned on the Mac, with both approvals. */
export const isNoteJob = (job: Pick<WorkerJobView, "kind">) => job.kind === "note";
export type WorkerEventView = { id: number; fence: number; seq: number; worker: string; kind: string; details: unknown; at: string };
export type WorkerOverviewView = { devices: WorkerDeviceView[]; jobs: WorkerJobView[]; events: WorkerEventView[];
  /** Browser notifications for this founder. Absent on older servers. */
  notifications?: PushView;
  /** Messages from the founders' Slack channel for this page. Display only. Absent on older servers. */
  slack?: SlackView;
  /** Notes the founders sent from Slack for this page. Absent on older servers. */
  notes?: NotesView;
  /** Today: progress lines, planned builders and subscriptions out of tokens. Absent on older servers. */
  activity?: TodayActivityView;
  /** Whether this HQ can start cloud jobs. Absent on older servers. */
  cloud?: boolean;
  /** What a founder's connected chat did to this job, newest first (hq-chat-connector.md). Absent on older servers. */
  chatActions?: { action: string; planSha256: string | null; label: string | null; at: string }[];
  /** Today: the founders' to-do lists. Absent on older servers. */
  todos?: TodosView;
  /** Today: the Logistics entries and HQ settings that can need attention. Absent on older servers. */
  logistics?: LogisticsAttentionView;
  /** Sales: WhatsApp chats on a founder's own number that wait for a reply or a follow-up. Absent when WhatsApp is off. */
  whatsapp?: WhatsAppAttention[];
  /** Connections: WhatsApp accounts this founder may see, and whether HQ has a GitHub key. Absent on older servers. */
  connections?: ConnectionsView;
  /** The latest finished agent verdict for each item. Criteria are included only for the item asked for. */
  verdicts?: (VerdictSummary & Partial<Pick<AgentVerdict, "criteria" | "gaps" | "nextCheck">>)[] };

export const isDigest = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
const isObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const leasedStates = ["claimed", "discovery", "awaiting_plan_approval", "running", "candidate_ready"];

/** A Mac holds the lease: pause and cancel become requests it must acknowledge. */
export const isLeased = (job: Pick<WorkerJobView, "state" | "parked">) => leasedStates.includes(job.state) && !job.parked;
export const isApproved = (job: Pick<WorkerJobView, "planSha256" | "approvedPlanSha256">) =>
  isDigest(job.planSha256) && job.approvedPlanSha256 === job.planSha256;
/** The plan waits for a founder: awaiting approval, and the current digest is not approved yet. */
export const needsApproval = (job: WorkerJobView) =>
  job.state === "awaiting_plan_approval" && !job.control && isDigest(job.planSha256) && !isApproved(job);

/** The plan is approved in HQ and waits for the Mac: for a person's click there, or for a small job the Mac's own start. */
export const awaitsMac = (job: WorkerJobView) =>
  job.state === "awaiting_plan_approval" && !job.control && isApproved(job) && !job.macApproved && !job.cloud;
/** Jobs that wait for a person: a founder's approval in HQ, or a confirmation on a Mac. The count on Today and in the tab title. A job HQ approved itself starts by itself within a minute. */
export const waitingJobs = (jobs: WorkerJobView[]) => jobs.filter(job => needsApproval(job) || (awaitsMac(job) && !job.own)).length;
/** "(2) Living Map | Threadflo": the tab says how many jobs wait, and nothing when none do. */
export const waitingTitle = (title: string, count: number) => (count > 0 ? "(" + count + ") " : "") + title.replace(/^\(\d+\) /, "");
/** Where a job opens in HQ. Notifications link here. */
export const jobPath = (goal: string) => "/internal/control-room/map?area=work&job=" + encodeURIComponent(goal);

// Reason codes from hq-mac/worker.mjs and the queue, in plain words. Anything unknown is shown as its words.
const reasons: Record<string, string> = {
  packet_invalid: "the job could not be read on the Mac",
  packet_unsupported: "the prompt is not a Mac objective yet",
  repository_mismatch: "the Mac has a different repository",
  baseline_mismatch: "the Mac is on a different commit",
  baseline_not_on_main: "the job's version is not on main, so the Mac did not switch to it",
  checkout_changed: "the Mac's copy of the code has local changes, so it did not update itself",
  update_failed: "the Mac could not download HQ's version; check its internet and GitHub sign-in, then queue it again",
  component_out_of_scope: "a task is outside the session's map items",
  objective_rejected: "the Mac's rules rejected the objective",
  preflight_failed: "the Mac's checks before planning failed",
  planning_failed: "the Mac could not make a plan",
  plan_rejected: "the plan made on the Mac broke the Mac's rules",
  plan_unavailable: "the Mac no longer has the plan it made",
  planner_unavailable: "the Mac has no agent chosen to plan",
  plan_rejected_by_hq: "HQ refused the plan",
  subscriptions_exhausted: "the subscriptions on the Mac were out of tokens for a hard task",
  provider_exhausted: "an agent in the plan ran out of tokens or reached its free-tier limit",
  digest_mismatch: "the plan fingerprint did not match",
  plan_mismatch: "the Mac derived a different plan",
  mac_declined: "it was declined on the Mac",
  mac_approval_unrecorded: "the Mac's confirmation was not recorded",
  approval_required: "the plan was not approved in HQ",
  mac_approval_required: "the plan was not confirmed on the Mac",
  stale_plan: "the plan changed",
  invalid_transition: "HQ refused the next step",
  hq_refused: "HQ refused the next step",
  hq_unreachable: "the Mac lost contact with HQ",
  stopped_on_mac: "it was stopped on the Mac",
  run_refused: "the Mac refused to start the run",
  cloud_unreachable: "Claude’s cloud did not answer, so HQ does not know whether a session started. Look at claude.ai/code before you try again",
  cloud_limit: "Claude’s cloud has started too many sessions in the last hour, or the Claude plan is at its limit",
  cloud_refused: "Claude refused HQ’s key for cloud jobs. Make a new one and put it in Vercel (Connections → Claude in the cloud)",
  cloud_paused: "the task that starts cloud jobs is paused or changed in Claude",
  cloud_stopped: "Claude stopped and said why; the job’s history has its words",
  cloud_not_as_planned: "the pull request never matched the approved plan, so HQ did not take it. Close it on GitHub",
  run_failed: "the run failed",
  run_incomplete: "the run stopped before it had a result; the job's history says where",
  review_unresolved: "the reviewer still found problems after the last correction, so the change was not sent",
  review_repeated: "a correction did not fix what the reviewer found, so the change was not sent",
  review_decision: "the reviewer needs a founder to decide something first",
  builder_disputed: "the agent that was to build it said the task cannot be done as written",
  evidence_invalid: "the run's evidence did not check out",
  interrupted: "the Mac restarted during the run",
  unexpected_state: "the job was in an unexpected state",
  loop_invalid: "the loop's limits were not ones the Mac accepts",
  loop_scope: "a job that keeps going until tests pass may not change tests, their settings or package files",
  context_invalid: "HQ's background for the planner was not in a form the Mac accepts",
  picture_scope: "HQ may not open pictures in Slack; add the bot scope files:read to the Slack app and reinstall it",
  picture_unavailable: "the picture could not be opened in Slack",
  picture_unsupported: "the picture is not a PNG, JPEG or WebP",
  picture_too_big: "the picture is too big",
  picture_invalid: "the picture did not arrive whole on the Mac",
  picture_planner: "neither Codex nor Claude is ready on the Mac, and only they plan from a picture",
  picture_unread: "the planner did not say what it saw in the picture",
  loop_rounds_used: "it used all its rounds and still did not pass",
  loop_time_used: "it used all its time and still did not pass",
  loop_no_progress: "a round changed nothing and the same thing still failed",
  loop_needs_founder: "a reviewer asked for a founder's decision",
  loop_round_stopped: "a round could not finish",
  loop_tests_unavailable: "a chosen repository test cannot run at this version of the code",
  loop_dependencies: "the Mac's installed packages do not match this version of the code; run npm ci in its Threadflo folder, then queue it again",
  sandbox_unavailable: "the Mac could not run the repository tests in a sealed sandbox, so it did not run them",
  manifesto_mismatch: "the manifesto on the Mac's commit is not the revision HQ pinned",
  verdict_rejected: "a judge's answer was not a verdict",
  verdict_withheld: "the verdict could not be sent safely",
  judging_failed: "a judge could not finish",
  gh_missing: "the GitHub command line tool (gh) is not installed on the Mac",
  gh_not_signed_in: "the GitHub command line tool (gh) on the Mac is not signed in, or could not reach GitHub",
  github_read_failed: "the Mac could not read this repository on GitHub",
  report_rejected: "the check did not produce a report",
  report_withheld: "the report could not be sent safely",
  steward_failed: "the check could not finish on the Mac",
  steward_busy: "the Mac was busy or on another commit",
  steward_unavailable: "the app on the Mac cannot run this check yet",
  part_waits_for_founder: "the next thing in the plan is a founder's own step, with nothing to build after it",
  part_finished: "every step of the plan is done",
  part_plan_unreadable: "the Mac could not read the plan at this version of the code",
  part_files_refused: "the plan names files a job may never change",
  part_nothing_passed: "the first step did not pass its checks, so there is nothing to show",
};
export const reasonText = (code: string | null | undefined) =>
  !code ? "no reason given" : reasons[code] ?? code.replaceAll("_", " ");

export type Tone = "neutral" | "accent" | "warn" | "ok";
export type JobStatus = { label: string; tone: Tone; needsYou: boolean };

const macName = (job: WorkerJobView, devices: Pick<WorkerDeviceView, "id" | "name">[], id = job.worker) => id === cloudDevice ? cloudName :
  devices.find(device => device.id === id)?.name ?? (id && id === job.proposedBy ? job.proposedByName : null) ?? "a Mac";

/** The one-line state shown in lists and as the job's tag. */
export function jobStatus(job: WorkerJobView, devices: Pick<WorkerDeviceView, "id" | "name">[] = []): JobStatus {
  switch (job.state) {
    case "queued": return { label: "Queued", tone: "neutral", needsYou: false };
    case "claimed": case "discovery": return job.cloud ? { label: "Planning in the cloud", tone: "accent", needsYou: false } : { label: "Planning on " + macName(job, devices), tone: "accent", needsYou: false };
    case "awaiting_plan_approval":
      return needsApproval(job) ? { label: "Needs your approval", tone: "warn", needsYou: true }
        : { label: job.cloud ? "Starting in the cloud" : "Waiting for the Mac", tone: "accent", needsYou: false };
    case "running": return job.cloud ? { label: "Building in the cloud", tone: "accent", needsYou: false } : { label: (isJudgeJob(job) ? "Judging on " : isStewardJob(job) ? "Checking on " : "Running on ") + macName(job, devices), tone: "accent", needsYou: false };
    case "candidate_ready": case "awaiting_delivery": {
      const delivery = jobDelivery(job)?.state, ship = jobShip(job);
      if (ship) { const { label, tone } = shipText(ship); return { label: "Pull request · " + label.replace(/^(?!HQ)./, letter => letter.toLowerCase()), tone, needsYou: ship.state === "ready" && ship.own?.state !== "wait" }; }
      if (delivery === "opened") return { label: "Draft pull request ready", tone: "ok", needsYou: false };
      if (delivery === "opening" || delivery === "requested" || delivery === "planned") return { label: "Opening a draft pull request", tone: "accent", needsYou: false };
      return { label: isJudgeJob(job) ? "Verdict ready" : isStewardJob(job) ? "Report ready" : "Result ready", tone: "ok", needsYou: false };
    }
    case "paused": return { label: "Paused", tone: "neutral", needsYou: false };
    case "stalled": return { label: "Stalled", tone: "warn", needsYou: false };
    case "failed": return { label: "Failed · " + reasonText(job.reason), tone: "warn", needsYou: false };
    case "cancelled": return { label: "Cancelled", tone: "neutral", needsYou: false };
    default: return { label: job.state.replaceAll("_", " "), tone: "neutral", needsYou: false };
  }
}

export const steps = ["Prompt", "Plan", "Approved in HQ", "Mac’s go-ahead", "Run", "Report"] as const;
/** A judge job goes through the same two approvals. It then reads and judges; it builds nothing. */
export const judgeSteps = ["Manifesto", "Plan", "Approved in HQ", "Mac’s go-ahead", "Judge (read only)", "Verdict"] as const;
/** A steward job: the same two approvals, then one read-only check and its report. */
export const stewardSteps = ["Check", "Plan", "Approved in HQ", "Mac’s go-ahead", "Run (read only)", "Report"] as const;
const openStates = ["queued", "claimed", "discovery", "awaiting_plan_approval", "running", "candidate_ready", "paused", "stalled"];
/** The open job of one check, if there is one: a check is queued once at a time. */
export const openStewardJob = (jobs: Pick<WorkerJobView, "kind" | "steward" | "state" | "goal">[], agent: string) =>
  jobs.find(job => isStewardJob(job) && job.steward?.agent === agent && openStates.includes(job.state)) ?? null;
/** The step a job is on, 0 to 5. Every step before it is done. */
export function jobStep(job: WorkerJobView) {
  if (job.candidate || ["candidate_ready", "awaiting_delivery"].includes(job.state)) return 5;
  if (job.state === "running") return 4;
  if (job.macApproved && isApproved(job)) return 4;
  if (isApproved(job)) return 3;
  return 1;
}

/** A job's title: the server's title when it sent one, else from the prompt or plan below. */
export function titleFor(job: Pick<WorkerJobView, "title" | "goal">, objective: string | null | undefined) {
  const title = typeof job.title === "string" ? job.title.trim() : "";
  return title || jobTitle(objective, job.goal);
}

/** A prompt's title: the `Goal:` line of a V5 objective, else its first line. */
export function jobTitle(objective: string | null | undefined, goal: string) {
  const lines = (objective ?? "").split("\n").map(line => line.trim()).filter(Boolean);
  const named = lines.find(line => /^goal:/i.test(line));
  const first = named ? named.slice(5).trim() : lines.find(line => !/^hq v5:/i.test(line));
  return first ? (first.length > 140 ? first.slice(0, 139) + "…" : first) : "Job " + goal.slice(0, 8);
}

export type PlanTask = { component: string; order: string; files: string[]; checks: string; difficulty: string; builder: string; reviewer: string;
  /** Who takes over when the open model that builds this task cannot finish it. Empty when the plan names nobody. */
  backup: string; instructions: string };
/** localCorrections and localMinutes are present when the local model builds a task; cloudCorrections and cloudMinutes when a cloud model does. */
export type PlanLimits = { sessions: string; tasks: string; starts: string; maxStarts: string; corrections: string; minutes: string;
  localCorrections: string; localMinutes: string; cloudCorrections: string; cloudMinutes: string;
  /** Corrections for an agent that took over from an open model. */
  backupCorrections: string };
/** The cloud service and model that build the simple tasks: where their code is sent. */
export type OpenModel = { backend: string; model: string };
/** A plan the Mac made from a prose goal: the goal, the agent that planned it and its one read-only start. */
export type PlanOrigin = { prose: string; planner: string; planningStarts: string };
export type KnownPlan = { kind: "plan"; format: string; base: string; key: string; goal: string; objective: string;
  tasks: PlanTask[]; limits: PlanLimits; boundary: string; planned: PlanOrigin | null;
  /** The Ollama model that builds the simple tasks, when the plan uses it. */
  localModel: string;
  /** The cloud service and model that build the simple tasks, when the plan uses one. */
  openModel: OpenModel | null;
  /** What the Mac planned around: subscriptions out of tokens, and "cloud" when the free tier was at its limit. */
  unavailable: string[];
  /** What happens to a finished result: a draft pull request, or the patches stay on the Mac. Null in an older plan. */
  delivery: PlanDelivery | null;
  /** The approved loop: how many rounds and hours, and what it waits for. Null when the plan runs once. */
  loop: (Loop & { text: string }) | null;
  /** What HQ told the planner, word for word. Null when it was told nothing. */
  context: JobContext | null;
  /** What every agent of the job reads beside it. Null: an older HQ app, or a job no agent planned. */
  notes: PlanNotes | null;
  /** What the planner understood from the founder's picture. */
  picture: { file: string; saw: string } | null };
export type Pair = { key: string; value: string };
export type FallbackPlan = { kind: "fallback"; pairs: Pair[] };

const text = (value: unknown) => typeof value === "string" ? value : "";

/**
 * Flattens any JSON value into readable "a.b[0]" key/value text. Used for plans in an unknown shape and for receipts.
 * Bounded, so a large value cannot flood the page. Values are plain text: the caller renders them as text nodes.
 */
export function flatten(value: unknown, limit = 200): Pair[] {
  const pairs: Pair[] = [];
  const walk = (item: unknown, path: string, depth: number) => {
    if (pairs.length >= limit) return;
    if (Array.isArray(item) || isObject(item)) {
      const entries: [string, unknown][] = Array.isArray(item) ? item.map((v, i) => [`[${i}]`, v]) : Object.entries(item);
      if (!entries.length) pairs.push({ key: path || "(value)", value: Array.isArray(item) ? "(empty list)" : "(empty)" });
      else if (depth > 6) pairs.push({ key: path || "(value)", value: "(nested too deeply to show)" });
      else for (const [key, child] of entries) walk(child, path ? (key.startsWith("[") ? path + key : path + "." + key) : key, depth + 1);
      return;
    }
    const shown = item === null ? "null" : typeof item === "string" ? item : typeof item === "number" || typeof item === "boolean" ? String(item) : "";
    pairs.push({ key: path || "(value)", value: shown.length > 2000 ? shown.slice(0, 1999) + "…" : shown });
  };
  walk(value, "", 0);
  if (pairs.length >= limit) pairs.push({ key: "…", value: "More fields are not shown." });
  return pairs;
}

/** The plan exactly as `packetPlan()` in hq-mac/worker.mjs builds it, or a key/value fallback for anything else. */
export function readPlan(plan: unknown): KnownPlan | FallbackPlan | null {
  if (plan === null || plan === undefined) return null;
  if (isObject(plan) && typeof plan.format === "string" && (plan.format.startsWith("threadflo-hq-mac/") || plan.format === cloudFormat) && Array.isArray(plan.tasks) &&
      isObject(plan.limits) && plan.tasks.every(task => isObject(task) && Array.isArray(task.files) && task.files.every(f => typeof f === "string"))) {
    const limits = plan.limits;
    return {
      kind: "plan", format: plan.format, base: text(plan.base), key: text(plan.key), goal: text(plan.goal), objective: text(plan.objective),
      boundary: text(plan.boundary),
      tasks: (plan.tasks as Record<string, unknown>[]).map(task => ({ component: text(task.component), order: text(task.order),
        files: task.files as string[], checks: text(task.checks), difficulty: text(task.difficulty), builder: text(task.builder),
        reviewer: text(task.reviewer), backup: text(task.backup), instructions: text(task.instructions) })),
      limits: { sessions: text(limits.sessions), tasks: text(limits.tasks), starts: text(limits.starts), maxStarts: text(limits.maxStarts),
        corrections: text(limits.corrections), minutes: text(limits.minutes), localCorrections: text(limits.localCorrections),
        localMinutes: text(limits.localMinutes), cloudCorrections: text(limits.cloudCorrections), cloudMinutes: text(limits.cloudMinutes), backupCorrections: text(limits.backupCorrections) },
      planned: plan.origin === "planned" ? { prose: text(plan.prose), planner: text(plan.planner), planningStarts: text(limits.planningStarts) } : null,
      localModel: text(plan.localModel),
      openModel: isObject(plan.openModel) ? { backend: text(plan.openModel.backend), model: text(plan.openModel.model) } : null,
      unavailable: Array.isArray(plan.unavailable) ? plan.unavailable.filter((item): item is string => typeof item === "string") : [],
      delivery: planDelivery(plan),
      loop: planLoop(plan),
      context: planContext(plan),
      notes: planNotes(plan),
      picture: planPicture(plan),
    };
  }
  return { kind: "fallback", pairs: flatten(plan) };
}

/** Founder API errors in plain words. */
const errors: Record<string, string> = {
  unknown_goal: "This job is not in your HQ queue any more.",
  stale_plan: "The plan changed while you were reading it. The new plan and its fingerprint are shown now.",
  invalid_transition: "That is not possible in the job's current state. The page now shows the latest state.",
  already_queued: "This is already queued.",
  part_not_merged: "The last part is built from this same version. Merge its pull request and wait a few minutes for HQ to rebuild, then build the next part.",
  already_running: "The job has already started, so its plan can no longer change.",
  revalidation_required: "The handoff needs to be checked again before it can be queued.",
  origin_denied: "HQ refused the request from this page. Reload and try again.",
  invalid_command: "HQ did not accept that request.",
  cloud_unset: "Cloud jobs aren’t set up on this HQ yet. Connections → Claude in the cloud says how.",
  cloud_no_pause: "Work in the cloud can’t be paused. Let it finish, or cancel it.",
  cloud_no_loop: "A cloud job doesn’t repeat in rounds: Claude runs the tests itself. Turn “Keep going” off, or use a Mac.",
  cloud_no_picture: "A cloud job can’t see a Slack picture yet. Describe it in words, or use a Mac.",
  cloud_on_github: "This was built in the cloud. Change or merge its pull request on GitHub, or ask in its Claude session.",
  delivery_in_progress: "The Mac is working on this job’s pull request right now. Try again in a few minutes.",
  already_merging: "It is already being merged, or it is merged. Nothing happens twice.",
  stale_merge: "What was checked changed since you saw it, so this Merge no longer counts. Look at the latest state.",
  change_limit: "This task was already changed five times. Start a new one that says everything at once.",
  task_too_long: "With this change the task is too long for a Mac to plan. Start a new one in fewer words.",
  mac_unavailable: "The Mac that has the patches is no longer enrolled, so nothing can be done with its pull request from HQ.",
  unknown_device: "That Mac is already revoked or no longer enrolled.",
  not_found: "The Mac queue isn't set up on this HQ yet.",
  no_criteria: "This manifesto has no criteria yet, so there is nothing to judge.",
  unknown_component: "This item has no manifesto in this build.",
  baseline_configuration_required: "This HQ does not know which commit it runs, so it cannot pin a judge job.",
  verdict_stale: "The manifesto changed after this verdict. Ask the agents to judge again.",
  not_rateable: "This item cannot be rated yet: it has no registered goal.",
  decision_changed: "The item's goal changed. Reload and try again.",
  decision_conflict: "A rating proposal for this item changed meanwhile. Reload and try again.",
  session_conflict: "The session changed meanwhile. Reload and try again.",
  scope_denied: "Your session for this item cannot record a rating.",
  workspace_unavailable: "The Mac queue isn't available right now. Try again in a moment.",
  push_unset: "Notifications aren't set up on this HQ yet: its notification keys are not set.",
  push_unstored: "Notifications aren't set up on this HQ yet: its database has no place to remember devices.",
  invalid_subscription: "HQ can't send to this browser's notification service. Try Chrome, Edge, Firefox or Safari.",
  unknown_subscription: "HQ no longer has this device. Turn notifications on again.",
  slack_unset: "Slack isn't set up on this HQ yet.",
  slack_unstored: "Slack isn't set up on this HQ yet: its database has no Slack table.",
  unknown_message: "HQ no longer has this Slack message.",
  notes_unset: "Notes from Slack aren't set up on this HQ yet.",
  notes_unstored: "HQ isn't set up for notes yet: its database is missing the notes table (migration 006).",
  unknown_note: "HQ no longer has this note.",
  private_text: "That text looks like it holds a file path or a key. Take it out and try again.",
  invalid_loop: "Choose 2 to 5 rounds, 1 to 4 hours and at most three tests from the list.",
  not_a_job: "Only a job draft can be queued.",
  item_required: "Choose the map item this job is about first.",
  todos_unstored: "To-dos aren’t set up on this HQ yet: its database is missing the to-do table (migration 008).",
  groups_unstored: "Groups need one more change in HQ’s database. Run supabase/hq/027_todo_groups.sql once.",
  how_unstored: "Steps and answers need one more table in HQ’s database. Run supabase/hq/024_todo_steps.sql once.",
  bad_link: "Use a whole address that starts with https://.",
  suggest_unset: "HQ’s AI isn’t set up here. Write the steps yourself.",
  suggest_failed: "HQ’s AI couldn’t write steps for this one. Try again, or write your own.",
  suggest_limit: "HQ has suggested steps 60 times today. Write your own, or try again tomorrow.",
  entry_changed: "Your co-founder changed this to-do a moment ago. Their change is shown now; try again if you still need to.",
  unknown_entry: "This to-do is no longer in HQ.",
};

/** Whether HQ can notify a founder's browser, and which of their browsers have asked. From the founder API. */
export type PushView = { state: "ready" | "unset" | "unstored"; publicKey: string | null; devices: string[] };
/** What this browser can do and has done, read on the device itself. */
export type PushDevice = { supported: boolean; permission: "default" | "granted" | "denied"; hash: string | null };
export type NotifyState = "unsupported" | "unset" | "unstored" | "blocked" | "off" | "on";
/** One state for "Notify me on this device". On needs both: this browser subscribed, and HQ remembers it. */
export function notifyState(server: PushView, device: PushDevice): NotifyState {
  if (!device.supported) return "unsupported";
  if (server.state !== "ready" || !server.publicKey) return server.state === "unstored" ? "unstored" : "unset";
  if (device.permission === "denied") return "blocked";
  return device.permission === "granted" && device.hash && server.devices.includes(device.hash) ? "on" : "off";
}
export const notifyText: Record<NotifyState, string> = {
  unsupported: "This browser can't show HQ notifications. On an iPhone or iPad, add HQ to the Home Screen and open it from there.",
  unset: "Not set up on this HQ yet: its notification keys are not set. The count on Today still shows what is waiting.",
  unstored: "Not set up on this HQ yet: its database has no place to remember devices. The count on Today still shows what is waiting.",
  blocked: "Notifications from HQ are blocked in this browser. Allow them in the browser's site settings, then reload.",
  off: "Off on this device.",
  on: "On for this device.",
};
const agentNames: Record<string, string> = { codex: "Codex", claude: "Claude Code", gemini: "Gemini", cursor: "Cursor", local: "Local model", cloud: "Cloud model" };
const serviceNames: Record<string, string> = { openrouter: "OpenRouter", cloudflare: "Cloudflare" };
/** "OpenRouter". Unknown services are shown as sent. */
export const serviceName = (id: string) => Object.hasOwn(serviceNames, id) ? serviceNames[id] : id || "a cloud service";
/** "Codex", "Gemini" and so on. Unknown names are shown as sent. */
export const agentName = (id: string) => Object.hasOwn(agentNames, id) ? agentNames[id] : id || "an agent";
/**
 * Who builds and reviews a task: "Open model on OpenRouter (qwen/qwen3-coder:free) · reviewed by Codex",
 * "Local model (qwen2.5-coder:32b) · reviewed by Codex", or "Built by Claude Code · reviewed by Codex". When the plan
 * names a backup, the open model's name is followed by "then Claude Code if it cannot finish".
 */
export function taskAgents(task: Pick<PlanTask, "builder" | "reviewer"> & Partial<Pick<PlanTask, "backup">>, plan: Pick<KnownPlan, "localModel"> & Partial<Pick<KnownPlan, "openModel">>) {
  const reviewer = agentName(task.reviewer), then = task.backup ? `, then ${agentName(task.backup)} if it cannot finish` : "";
  if (task.builder === "cloud") return `Open model on ${plan.openModel ? serviceName(plan.openModel.backend) : "a cloud service"} (${plan.openModel?.model || "model not named"})${then} · reviewed by ${reviewer}`;
  return task.builder === "local" ? `Local model (${plan.localModel || "model not named"})${then} · reviewed by ${reviewer}`
    : `Built by ${agentName(task.builder)} · reviewed by ${reviewer}`;
}
/**
 * How the open model did on the small tasks it was given, from the jobs the founder API returned (the newest 200): tasks it
 * finished itself, tasks its backup took over, and jobs with such tasks that stopped without a result. The receipt says who
 * wrote each accepted patch. Null when no job used an open model.
 */
export function openModelRecord(jobs: Pick<WorkerJobView, "state" | "plan" | "candidate" | "macApproved">[]) {
  let own = 0, taken = 0, stopped = 0;
  for (const job of jobs) {
    const plan = readPlan(job.plan);
    const tasks = plan?.kind === "plan" ? plan.tasks.filter(task => task.builder === "cloud" || task.builder === "local") : [];
    if (!tasks.length) continue;
    const receipt = isObject(job.candidate) && isObject(job.candidate.receipt) ? job.candidate.receipt : null;
    if (!receipt) {
      if (job.state === "failed" && job.macApproved) stopped++;
      continue;
    }
    const patches = Array.isArray(receipt.patches) ? receipt.patches.filter(isObject) : [];
    for (const task of tasks) {
      const patch = patches.find(item => Array.isArray(item.files) && item.files.length > 0 && item.files.every(file => task.files.includes(file as string)));
      if (patch?.builder === task.builder) own++;
      else if (patch && task.backup && patch.builder === task.backup) taken++;
    }
  }
  return own + taken + stopped ? { own, taken, stopped } : null;
}
/**
 * Where code goes when a cloud service builds a task, in the same words as the Mac dialog. Null when no task in the
 * plan is built in the cloud.
 */
export function sentTo(plan: Pick<KnownPlan, "tasks" | "openModel">) {
  if (!plan.openModel && !plan.tasks.some(task => task.builder === "cloud")) return null;
  return `Simple tasks are sent to ${plan.openModel ? serviceName(plan.openModel.backend) : "a cloud service"} (${plan.openModel?.model || "model not named"}). Free tiers may log prompts.`;
}
/** "Planned around Codex: out of tokens on the Mac." and, for the cloud free tier, why simple tasks stayed with the subscriptions. */
export function plannedAround(unavailable: string[]) {
  const subscriptions = unavailable.filter(id => id !== "cloud").map(agentName);
  return [subscriptions.length ? `Planned around ${subscriptions.join(" and ")}: out of tokens on the Mac.` : "",
    unavailable.includes("cloud") ? "The cloud model was at its free-tier limit, so simple tasks go to the subscriptions." : ""].filter(Boolean).join(" ");
}
/** "Simple" or "Hard". A plan from before difficulty existed says nothing. */
export const difficultyLabel = (value: string) => value === "simple" ? "Simple" : value === "hard" ? "Hard" : "";

const exhaustedReasons = ["subscriptions_exhausted", "provider_exhausted"];
/** The job stopped because a subscription ran out of tokens or the cloud free tier reached its limit. */
export const isExhausted = (reason: string | null | undefined) => exhaustedReasons.includes(reason ?? "");
/**
 * A small note for Today and Work when a job failed in the last day because a subscription on a Mac ran out of tokens
 * or its cloud model reached a free-tier limit. Null when none did.
 */
export function exhaustionNote(jobs: Pick<WorkerJobView, "state" | "reason" | "updatedAt">[], now = Date.now()) {
  const count = jobs.filter(job => job.state === "failed" && exhaustedReasons.includes(job.reason ?? "") &&
    now - Date.parse(job.updatedAt) < 86_400_000).length;
  if (!count) return null;
  return (count === 1 ? "1 HQ job" : count + " HQ jobs") + " stopped because an agent on a Mac ran out of tokens or reached its free-tier limit. "
    + "Queue " + (count === 1 ? "it" : "them") + " again after they reset: the Mac makes a new plan, which needs new approvals.";
}
/** The name of a provider_exhausted event: a subscription is out of tokens, a cloud free tier is at its limit. */
export const exhaustedLabel = (details: Record<string, unknown>) => details.provider === "cloud" ? "Free-tier limit reached" : "Out of tokens";
/** The detail of a provider_exhausted event: "Claude Code · until 18:30". */
export function exhaustedDetail(details: Record<string, unknown>, clock: (value: string) => string) {
  const who = typeof details.provider === "string" ? agentName(details.provider) : "An agent";
  const until = typeof details.until === "string" && !Number.isNaN(Date.parse(details.until)) ? " · until " + clock(details.until) : "";
  return who + until;
}

/** What a plan says happens at the end, in plain words. `own`: HQ approved it by itself, and may merge it too, or only build it. */
export function endsWith(plan: Pick<KnownPlan, "delivery"> & { format?: string }, own: "merge" | "build" | null = null) {
  if (!plan.delivery) return null;
  if (plan.format === cloudFormat) return { title: "Opens a draft pull request when it passes",
    detail: `Claude pushes ${plan.delivery.branch} and opens a draft against main. HQ checks on GitHub that it changes only the files below. Nothing is merged: a founder reviews it and merges it on GitHub.` };
  return plan.delivery.opens ? { title: "Opens a draft pull request when it passes",
    detail: `The Mac pushes a new branch${plan.delivery.branch ? " " + plan.delivery.branch : ""} and opens a draft against main with its own GitHub sign-in. ${own === "merge" ? "HQ merges it by itself if every check passes and it stays small. Otherwise it waits for a founder." : own === "build" ? "A founder merges it, because it changes a screen that is not on the list HQ may merge by itself." : "Nothing is merged by itself: a founder reviews it, and only a founder’s press on Merge merges it."}` }
    : { title: "Patches stay on the Mac", detail: `No pull request is opened because ${deliveryReason(plan.delivery.reason)}.` };
}

/** "Planned on Advik's Mac by Gemini from the prose goal". */
export const plannedLine = (mac: string, planner: string) => `Planned on ${mac} by ${agentName(planner)} from the prose goal`;

export const errorText = (code: unknown) =>
  typeof code === "string" && Object.hasOwn(errors, code) ? errors[code] : "Something went wrong. Nothing was changed. Try again.";

/** "just now", "4 min ago", "2 h ago", "yesterday 22:10", "12 Dec 09:30". */
export function relativeTime(value: string | null, now = Date.now()) {
  if (!value) return "never";
  const at = new Date(value);
  const seconds = Math.round((now - at.getTime()) / 1000);
  if (Number.isNaN(seconds)) return "unknown";
  if (seconds < 60) return "just now";
  if (seconds < 3600) return Math.floor(seconds / 60) + " min ago";
  const clock = at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const days = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86_400_000);
  if (days === 0) return Math.floor(seconds / 3600) + " h ago";
  if (days === 1) return "yesterday " + clock;
  return at.toLocaleDateString("en-GB", { day: "numeric", month: "short" }) + " " + clock;
}

/** "9 min", "1:05", "Expired". */
export function countdown(expiresAt: string, now = Date.now()) {
  const left = Math.floor((new Date(expiresAt).getTime() - now) / 1000);
  if (!(left > 0)) return "Expired";
  if (left >= 120) return Math.ceil(left / 60) + " min";
  return Math.floor(left / 60) + ":" + String(left % 60).padStart(2, "0");
}

/** A Mac that heartbeats every 20 s and asks once a minute while waiting counts as online for 3 minutes. */
export const isOnline = (device: Pick<WorkerDeviceView, "lastSeenAt" | "revokedAt">, now = Date.now()) =>
  !device.revokedAt && Boolean(device.lastSeenAt) && now - new Date(device.lastSeenAt as string).getTime() < 3 * 60_000;

export const formatCode = (code: string) => code.length === 6 ? code.slice(0, 3) + "-" + code.slice(3) : code;

// ---------------------------------------------------------------- Usage

/**
 * What a job used, as the Mac reports it in the receipt and in one `usage` event (hq-mac/usage.mjs). Tokens are null
 * when the agent's CLI reported none: nothing here fills them in. `usdEstimate` is the CLI's own estimate, when it
 * printed one. No price is worked out in HQ.
 */
export type UsageRow = { task: number | null; role: string; provider: string; model: string | null; tier: string; starts: number;
  seconds: number; input: number | null; output: number | null; reported: number; usdEstimate: number | null };
export type UsageTotals = { starts: number; seconds: number; input: number | null; output: number | null; reported: number; usdEstimate: number | null };
export type JobUsage = { totals: UsageTotals; rows: UsageRow[] };

const amount = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
const short = (value: unknown, limit: number) => typeof value === "string" ? value.slice(0, limit) : "";

/** Reads a usage summary from untrusted JSON. Bounded: sixteen rows at most, short strings, and only real numbers. */
export function readUsage(value: unknown): JobUsage | null {
  if (!isObject(value) || typeof value.format !== "string" || !value.format.startsWith("threadflo-hq-mac/usage/") || !isObject(value.totals)) return null;
  const count = (item: unknown) => Math.round(amount(item) ?? 0);
  const tokens = (item: unknown) => { const n = amount(item); return n === null ? null : Math.round(n); };
  const rows = (Array.isArray(value.rows) ? value.rows : []).filter(isObject).slice(0, 16).map(row => ({
    task: Number.isSafeInteger(row.task) && (row.task as number) > 0 ? row.task as number : null, role: short(row.role, 16), provider: short(row.provider, 24),
    model: short(row.model, 96) || null, tier: short(row.tier, 24), starts: count(row.starts), seconds: count(row.seconds),
    input: tokens(row.input), output: tokens(row.output), reported: count(row.reported), usdEstimate: amount(row.usdEstimate) }));
  const totals = value.totals;
  return { rows, totals: { starts: count(totals.starts), seconds: count(totals.seconds), input: tokens(totals.input), output: tokens(totals.output),
    reported: count(totals.reported), usdEstimate: amount(totals.usdEstimate) } };
}

/** A job's usage: from its receipt when it finished, else from the last `usage` event the Mac sent before it stopped. */
export function jobUsage(job: Pick<WorkerJobView, "candidate">, events: Pick<WorkerEventView, "kind" | "details">[] = []): JobUsage | null {
  const receipt = isObject(job.candidate) && isObject(job.candidate.receipt) ? job.candidate.receipt : null;
  return readUsage(receipt?.usage) ?? readUsage(events.findLast(event => event.kind === "usage")?.details);
}

/** "under 1 min", "4 min", "1 h 05 min". */
export function formatDuration(seconds: number) {
  const minutes = Math.round(seconds / 60);
  if (seconds > 0 && minutes < 1) return "under 1 min";
  if (minutes < 60) return minutes + " min";
  return Math.floor(minutes / 60) + " h " + String(minutes % 60).padStart(2, "0") + " min";
}
/** "950", "5,670", "125k", "1.2M". Input and output together; null when neither was reported. */
export const totalTokens = (item: { input: number | null; output: number | null }) =>
  item.input === null && item.output === null ? null : (item.input ?? 0) + (item.output ?? 0);
export function formatTokens(count: number | null) {
  if (count === null) return "not reported";
  if (count >= 1_000_000) return (count / 1_000_000).toFixed(1).replace(/\.0$/, "") + "M";
  if (count >= 100_000) return Math.round(count / 1000) + "k";
  return count.toLocaleString("en-GB");
}
/** For a Work row: "4 min · 5,670 tokens", or "4 min · tokens not reported". */
export function usageLine(usage: JobUsage) {
  const tokens = totalTokens(usage.totals);
  return formatDuration(usage.totals.seconds) + " · " + (tokens === null ? "tokens not reported" : formatTokens(tokens) + " tokens");
}
const roleNames: Record<string, string> = { planner: "Planned by", builder: "Built by", reviewer: "Reviewed by" };
const tierNames: Record<string, string> = { subscription: "Subscription", local: "On the Mac", "cloud-free": "Cloud free tier" };
export const tierName = (tier: string) => Object.hasOwn(tierNames, tier) ? tierNames[tier] : tier || "Unknown";
/** One row in plain words: who, on what, how long, and what the CLI reported. */
export function usageRowText(row: UsageRow) {
  const tokens = totalTokens(row);
  return {
    title: (row.task === null ? "Planning" : "Task " + row.task) + " · " + (Object.hasOwn(roleNames, row.role) ? roleNames[row.role] : row.role || "Run by") + " "
      + agentName(row.provider) + (row.model ? " (" + row.model + ")" : ""),
    detail: [tierName(row.tier), row.starts === 1 ? "1 start" : row.starts + " starts", formatDuration(row.seconds),
      tokens === null ? "tokens not reported" : formatTokens(row.input) + " in · " + formatTokens(row.output) + " out"
        + (row.reported < row.starts ? " (from " + row.reported + " of " + row.starts + " starts)" : ""),
      row.usdEstimate === null ? "" : "$" + row.usdEstimate.toFixed(2) + " estimate"].filter(Boolean).join(" · "),
  };
}
/** The totals line of a job, also used for a `usage` event: "6 starts · 4 min · 3,800 in · 870 out". */
export function usageTotalsText(totals: UsageTotals) {
  return [totals.starts === 1 ? "1 start" : totals.starts + " starts", formatDuration(totals.seconds),
    totalTokens(totals) === null ? "tokens not reported" : formatTokens(totals.input) + " in · " + formatTokens(totals.output) + " out",
    totals.usdEstimate === null ? "" : "$" + totals.usdEstimate.toFixed(2) + " estimate"].filter(Boolean).join(" · ");
}

export type WeekAgent = { provider: string; name: string; tier: string; starts: number; seconds: number; tokens: number | null };
export type WeekUsage = { jobs: number; seconds: number; tokens: number | null; agents: WeekAgent[] };
/**
 * "This week" on Work: the finished jobs of the last seven days that reported usage, their hours, and tokens by agent.
 * Worked out in the page from the jobs the founder API already returns. Null when no job reported usage.
 */
export function weekUsage(jobs: Pick<WorkerJobView, "candidate" | "updatedAt">[], now = Date.now()): WeekUsage | null {
  const agents = new Map<string, WeekAgent>();
  let count = 0, seconds = 0, tokens: number | null = null;
  for (const job of jobs) {
    const age = now - Date.parse(job.updatedAt);
    const usage = age >= 0 && age < 7 * 86_400_000 ? jobUsage(job) : null;
    if (!usage) continue;
    count++;
    seconds += usage.totals.seconds;
    for (const row of usage.rows) {
      const entry = agents.get(row.provider) ?? { provider: row.provider, name: agentName(row.provider), tier: row.tier, starts: 0, seconds: 0, tokens: null };
      const used = totalTokens(row);
      entry.starts += row.starts; entry.seconds += row.seconds;
      if (used !== null) { entry.tokens = (entry.tokens ?? 0) + used; tokens = (tokens ?? 0) + used; }
      agents.set(row.provider, entry);
    }
  }
  if (!count) return null;
  return { jobs: count, seconds, tokens, agents: [...agents.values()].sort((a, b) => b.seconds - a.seconds || a.name.localeCompare(b.name)) };
}
/** "0.4 h", "12.5 h". */
export const formatHours = (seconds: number) => (Math.round(seconds / 360) / 10).toFixed(1) + " h";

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
  macApprovedAt: string | null; candidate: unknown; reason: string | null; queuedBy: string | null; queuedAt: string;
  updatedAt: string;
  /** From the stored prompt, derived on the server. The prompt itself is never returned. Absent on older servers. */
  title?: string | null;
};
export type WorkerEventView = { id: number; fence: number; seq: number; worker: string; kind: string; details: unknown; at: string };
export type WorkerOverviewView = { devices: WorkerDeviceView[]; jobs: WorkerJobView[]; events: WorkerEventView[] };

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

// Reason codes from hq-mac/worker.mjs and the queue, in plain words. Anything unknown is shown as its words.
const reasons: Record<string, string> = {
  packet_invalid: "the job could not be read on the Mac",
  packet_unsupported: "the prompt is not a Mac objective yet",
  repository_mismatch: "the Mac has a different repository",
  baseline_mismatch: "the Mac is on a different commit",
  component_out_of_scope: "a task is outside the session's map items",
  objective_rejected: "the Mac's rules rejected the objective",
  preflight_failed: "the Mac's checks before planning failed",
  planning_failed: "the Mac could not make a plan",
  plan_rejected: "the plan made on the Mac broke the Mac's rules",
  plan_unavailable: "the Mac no longer has the plan it made",
  planner_unavailable: "the Mac has no agent chosen to plan",
  plan_rejected_by_hq: "HQ refused the plan",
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
  run_failed: "the run failed",
  run_incomplete: "the run did not finish",
  evidence_invalid: "the run's evidence did not check out",
  interrupted: "the Mac restarted during the run",
  unexpected_state: "the job was in an unexpected state",
};
export const reasonText = (code: string | null | undefined) =>
  !code ? "no reason given" : reasons[code] ?? code.replaceAll("_", " ");

export type Tone = "neutral" | "accent" | "warn" | "ok";
export type JobStatus = { label: string; tone: Tone; needsYou: boolean };

const macName = (job: WorkerJobView, devices: Pick<WorkerDeviceView, "id" | "name">[], id = job.worker) =>
  devices.find(device => device.id === id)?.name ?? (id && id === job.proposedBy ? job.proposedByName : null) ?? "a Mac";

/** The one-line state shown in lists and as the job's tag. */
export function jobStatus(job: WorkerJobView, devices: Pick<WorkerDeviceView, "id" | "name">[] = []): JobStatus {
  switch (job.state) {
    case "queued": return { label: "Queued", tone: "neutral", needsYou: false };
    case "claimed": case "discovery": return { label: "Planning on " + macName(job, devices), tone: "accent", needsYou: false };
    case "awaiting_plan_approval":
      return needsApproval(job) ? { label: "Needs your approval", tone: "warn", needsYou: true }
        : { label: "Waiting for the Mac", tone: "accent", needsYou: false };
    case "running": return { label: "Running on " + macName(job, devices), tone: "accent", needsYou: false };
    case "candidate_ready": case "awaiting_delivery": return { label: "Result ready", tone: "ok", needsYou: false };
    case "paused": return { label: "Paused", tone: "neutral", needsYou: false };
    case "stalled": return { label: "Stalled", tone: "warn", needsYou: false };
    case "failed": return { label: "Failed · " + reasonText(job.reason), tone: "warn", needsYou: false };
    case "cancelled": return { label: "Cancelled", tone: "neutral", needsYou: false };
    default: return { label: job.state.replaceAll("_", " "), tone: "neutral", needsYou: false };
  }
}

export const steps = ["Prompt", "Plan", "Approved in HQ", "Confirmed on Mac", "Run", "Report"] as const;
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

export type PlanTask = { component: string; order: string; files: string[]; checks: string; builder: string; reviewer: string; instructions: string };
export type PlanLimits = { sessions: string; tasks: string; starts: string; maxStarts: string; corrections: string; minutes: string };
/** A plan the Mac made from a prose goal: the goal, the agent that planned it and its one read-only start. */
export type PlanOrigin = { prose: string; planner: string; planningStarts: string };
export type KnownPlan = { kind: "plan"; format: string; base: string; key: string; goal: string; objective: string;
  tasks: PlanTask[]; limits: PlanLimits; boundary: string; planned: PlanOrigin | null };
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
  if (isObject(plan) && typeof plan.format === "string" && plan.format.startsWith("threadflo-hq-mac/") && Array.isArray(plan.tasks) &&
      isObject(plan.limits) && plan.tasks.every(task => isObject(task) && Array.isArray(task.files) && task.files.every(f => typeof f === "string"))) {
    const limits = plan.limits;
    return {
      kind: "plan", format: plan.format, base: text(plan.base), key: text(plan.key), goal: text(plan.goal), objective: text(plan.objective),
      boundary: text(plan.boundary),
      tasks: (plan.tasks as Record<string, unknown>[]).map(task => ({ component: text(task.component), order: text(task.order),
        files: task.files as string[], checks: text(task.checks), builder: text(task.builder), reviewer: text(task.reviewer),
        instructions: text(task.instructions) })),
      limits: { sessions: text(limits.sessions), tasks: text(limits.tasks), starts: text(limits.starts), maxStarts: text(limits.maxStarts),
        corrections: text(limits.corrections), minutes: text(limits.minutes) },
      planned: plan.origin === "planned" ? { prose: text(plan.prose), planner: text(plan.planner), planningStarts: text(limits.planningStarts) } : null,
    };
  }
  return { kind: "fallback", pairs: flatten(plan) };
}

/** Founder API errors in plain words. */
const errors: Record<string, string> = {
  unknown_goal: "This job is not in your HQ queue any more.",
  stale_plan: "The plan changed while you were reading it. The new plan and its fingerprint are shown now.",
  invalid_transition: "That is not possible in the job's current state. The page now shows the latest state.",
  already_queued: "This work is already queued.",
  revalidation_required: "The handoff needs to be checked again before it can be queued.",
  origin_denied: "HQ refused the request from this page. Reload and try again.",
  invalid_command: "HQ did not accept that request.",
  unknown_device: "That Mac is already revoked or no longer enrolled.",
  not_found: "The Mac queue isn't set up on this HQ yet.",
  workspace_unavailable: "The Mac queue isn't available right now. Try again in a moment.",
};
const agentNames: Record<string, string> = { codex: "Codex", claude: "Claude Code", gemini: "Gemini", cursor: "Cursor" };
/** "Codex", "Gemini" and so on. Unknown names are shown as sent. */
export const agentName = (id: string) => Object.hasOwn(agentNames, id) ? agentNames[id] : id || "an agent";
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

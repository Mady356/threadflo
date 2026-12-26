import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { atlas } from "./atlas";
import { asksCloud, cloudDevice, isCloudPlan } from "./hq-cloud-view";
import { jobDelivery } from "./hq-delivery";
import { forChat, shownWhole } from "./hq-chat-tools";
import { readLoop } from "./hq-loop";
import { gatherContext, leavesOutContext } from "./hq-job-context";
import { contextCount, planContext, planNotes, planPicture, privateLine } from "./hq-job-context-view";
import { canChange, canCheck, changeLimit, checkLines, jobShip, shipText, sizeOf } from "./hq-ship";
import { jobSize, sizeLine } from "./hq-job-size";
import { noticeFrom, type SlackOutcome, type WorkerNotice } from "./hq-notify";
import { pictureNotice, pictureOf, pictureProblems, pictureWords, type PictureReader } from "./hq-picture";
import { mentionsIn, slackPermalink, type MatchItem, type SlackConfig, type SlackInbound } from "./hq-slack";
import { fallbackSummary, finishNote, helpText, insertNote, looksPrivate, notePacket, notesStored, parseHqCommand, readUnderstood, screenNoteText,
  type NoteItem, type NotesSend, type SlackFounders, type Understand } from "./hq-slack-notes";
import { storeRequest } from "./hq-files-view";
import { indiaToday } from "./hq-logistics";
import { aboutTodos, readTodos, saveTodos, todosSaved } from "./hq-slack-todos";
import { todosStored } from "./hq-todos";
import { agentName, errorText, jobPath, readPlan, reasonText } from "./hq-work";
import { founderControl, queueJob, replaceJob, transaction, WorkerError } from "./hq-worker";

/**
 * Tasks founders give HQ in Slack (docs/architecture/hq-slack.md, "Tasks"). A founder writes `@HQ <what to do>` or
 * `/hq job <what to do>`; HQ queues it, posts the Mac's plan in the thread and puts Approve and Cancel under it. A
 * founder's reply asks for changes and makes a new plan. Progress and the pull request link follow in the same thread.
 *
 * What holds:
 *  - Only the founders in THREADFLO_HQ_SLACK_FOUNDERS, tied to their HQ accounts, can start, change, approve or cancel.
 *    Slack signs every request; approving is a button press, never a word in a message.
 *  - Only the founder's own message becomes the task. Nobody else's text, no thread and no model's summary does.
 *  - Approve carries the exact plan's fingerprint. A plan HQ had to shorten or hold back has no Approve button.
 *  - A change makes a new job and ends the old one in one transaction (`replaceJob`), so an old button approves nothing.
 *  - A finished pull request is merged only by a founder's press on Merge, which names its exact commit and the exact
 *    commit of main it was checked with (hq-ship.ts). The Mac that built it checks again and merges; HQ cannot.
 *  - The Mac's own go-ahead is untouched: a person's click there, or its own start for a small job.
 */

export const threadLimit = { task: 850, change: 500, objective: 1990, outline: 1200, revisions: 5 } as const;
export const actions = { approve: "hq_plan_approve", cancel: "hq_plan_cancel", item: "hq_plan_item",
  merge: "hq_ship_merge", check: "hq_ship_check", change: "hq_ship_change" } as const;
/** After "Change this", the next founder reply within this time is the change. */
const askingHours = 24;

type Json = Record<string, unknown>;
type Message = Extract<SlackInbound, { kind: "message" }>;
export type PlansDeps = { config: SlackConfig; founders: SlackFounders; send: NotesSend; understand: Understand | null; items: NoteItem[]; match: MatchItem[];
  pin: { repository: string; baseline: string | null };
  /** The HQ account of a founder's label, or null when the setting does not say whose it is. */
  account: (label: string) => string | null;
  /** The label of an HQ account. */
  label: (account: string | null) => string | null;
  tell: (notice: WorkerNotice | null) => void;
  /** Whether this HQ can start cloud jobs (hq-cloud.ts). */
  cloud?: boolean;
  /** Whether HQ may open a picture in Slack. Without it no picture starts a job. */
  picture?: PictureReader["check"];
  /** Stores the files of a "store this" message and returns HQ's one reply (hq-files-slack.ts). Without it nothing is stored. */
  files?: (input: { files: string[]; rest: string; founder: string; ts: string }) => Promise<{ text: string }> };
/** What HQ's own notices need: no founder and no model. */
export type ThreadDeps = Pick<PlansDeps, "config" | "send" | "label">;

const object = (value: unknown): Json | null => value && typeof value === "object" && !Array.isArray(value) ? value as Json : null;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const sha = /^[0-9a-f]{64}$/;
const slackTs = /^\d{9,11}\.\d{6}$/;
const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const capital = (text: string | null) => text ? text.charAt(0).toUpperCase() + text.slice(1) : "A founder";

const nameOf = (id: string, names: NoteItem[]) => names.find(item => item.id === id)?.name ?? atlas[id]?.name ?? id;

// Migration 012 is applied by hand, some time after this code. Until it is seen once, each use asks first.
let stored = false;
export async function threadsStored(db: Pick<Pool, "query">) {
  if (stored) return true;
  stored = Boolean((await db.query("SELECT to_regclass('threadflo_hq.slack_threads') AS found")).rows[0]?.found);
  return stored;
}

// ------------------------------------------------------------------ The founder's words

/** Slack's markup as plain words, without the mention of HQ itself. */
export function plainWords(text: string, bot: string | null) {
  return text.replace(/<@([UW][A-Z0-9]+)(?:\|[^>]*)?>/g, (_all, id) => id === bot ? " " : "@someone")
    .replace(/<([^<>|]*)\|([^<>]*)>/g, "$2").replace(/<([^<>]*)>/g, "$1")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/\r\n?/g, "\n")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, " ").replace(/[ ]{2,}/g, " ").trim();
}
export const mentions = (text: string, bot: string | null) => Boolean(bot) && new RegExp("<@" + bot + "(?:\\|[^>]*)?>").test(text);

/** A reply that is only a yes, a no or a thank you. None of them changes a plan, and a yes approves nothing. */
export function shortReply(text: string): "yes" | "no" | "chat" | null {
  const line = text.toLowerCase().replace(/[.!,\s]+$/g, "").replace(/\s+/g, " ").trim();
  if (/^(?:yes|yep|yeah|yup|ya+|ok|okay|k|sure|approved?|i approve|approve (?:it|this)|go|go ahead|go for it|do it|run it|start|start it|lgtm|looks good|looks good to me|sounds good|ship it|perfect|:\+1:|👍|✅|:white_check_mark:)$/.test(line)) return "yes";
  if (/^(?:no|nope|cancel|cancel (?:it|this)|stop|stop it|abort|drop it|:-1:|👎)$/.test(line)) return "no";
  if (/^(?:thanks?|thank you|ty|nice|cool|great|good|haha|lol|hmm+|(?::[a-z0-9_+-]+:\s*)+)$/.test(line) || !/[\p{L}\p{N}]/u.test(line)) return "chat";
  return null;
}

/** `picture`: Slack's id of a picture that came with these words. An entry without words is the picture of the task itself. */
type Change = { by: string; text: string; picture?: string };
type Task = { task: string; changes: Change[]; applied: number; outline: string | null };
/**
 * The objective a Mac plans: the founder's task, and for a later version the last plan they read, shortened, and what they
 * asked to change in it. "Skip the second part" only means something next to that plan. Null when it is too long.
 */
export function composeObjective({ task, changes, applied, outline }: Task): string | null {
  const said = (rows: Change[]) => rows.filter(row => row.text);
  const list = (rows: Change[]) => rows.map(row => "- " + row.text.replace(/\s+/g, " ")).join("\n");
  const before = said(changes.slice(0, applied)), asked = said(changes.slice(applied));
  const fixed = [task, ...(before.length ? ["Changes the founder asked for earlier. Keep them:\n" + list(before)] : []),
    ...(asked.length ? [(outline ? "What the founder now asks to change in the plan above:\n" : "The founder added:\n") + list(asked)] : [])];
  const room = threadLimit.objective - fixed.join("\n\n").length;
  if (room < 0) return null;
  const heading = "The plan the founder read for this, shortened and only for reference:\n";
  if (outline && room > heading.length + 80) fixed.splice(fixed.length - (asked.length ? 1 : 0), 0, heading + clip(outline, room - heading.length - 4));
  return fixed.join("\n\n");
}
const clip = (text: string, limit: number) => text.length > limit ? text.slice(0, limit - 1).trimEnd() + "…" : text;
/** The parts of a plan in a few words each, numbered as the founder saw them. */
export function outlineOf(plan: unknown, names: NoteItem[] = []) {
  const known = readPlan(plan);
  if (known?.kind !== "plan") return null;
  return clip(known.tasks.map((task, at) => `Part ${at + 1} (${nameOf(task.component, names)}): ` +
    clip(task.files.join(", "), 160) + ". " + forChat(task.instructions, 160)).join("\n"), threadLimit.outline);
}

// ------------------------------------------------------------------ One thread

type Row = Task & { channel: string; root_ts: string; note: string; revision: number; plan_ts: string | null; plan_goal: string | null; plan_sha256: string | null;
  status_ts: string | null; goal: string | null; component: string | null };
const fields = `t.channel, t.root_ts, t.note::text AS note, t.task, t.changes, t.applied, t.outline, t.revision, t.plan_ts, t.plan_goal::text AS plan_goal,
  t.plan_sha256, t.status_ts, n.queued_goal::text AS goal, n.component`;
const from = "threadflo_hq.slack_threads t JOIN threadflo_hq.slack_notes n ON n.id=t.note";
type Reader = Pick<Pool, "query"> | PoolClient;
const byRoot = async (db: Reader, channel: string, root: string, lock = "") =>
  (await (db as Pool).query<Row>(`SELECT ${fields} FROM ${from} WHERE t.channel=$1 AND t.root_ts=$2 AND n.deleted_at IS NULL ${lock}`, [channel, root])).rows[0] ?? null;
/** The thread a job belongs to, also when a newer version has replaced that job. */
const byGoal = async (db: Reader, goal: string) => (await (db as Pool).query<Row>(`SELECT ${fields} FROM threadflo_hq.worker_jobs j
  JOIN threadflo_hq.slack_threads t ON t.note::text=j.packet->'spec'->>'note' JOIN threadflo_hq.slack_notes n ON n.id=t.note WHERE j.goal=$1`, [goal])).rows[0] ?? null;

type Job = { goal: string; state: string; control: string | null; waiting: boolean; plan: unknown; plan_sha256: string | null; approved: boolean; approved_by: string | null;
  reason: string | null; candidate: Json | null; automatic: boolean; worker: string | null };
const jobOf = async (db: Reader, goal: string) => (await (db as Pool).query<Job>(`SELECT goal::text AS goal, state, control, (state='awaiting_plan_approval' AND worker IS NULL) AS waiting,
    plan, plan_sha256, coalesce(approved_plan_sha256=plan_sha256, false) AS approved, approved_by::text AS approved_by, reason, candidate, worker::text AS worker,
    EXISTS (SELECT 1 FROM threadflo_hq.worker_events e WHERE e.goal=j.goal AND e.fence=j.fence AND e.kind='mac_approved' AND e.details->>'automatic'='true') AS automatic
  FROM threadflo_hq.worker_jobs j WHERE goal=$1`, [goal])).rows[0] ?? null;

const say = (deps: Pick<PlansDeps, "config" | "send">, root: string, text: string, blocks?: Json[]) =>
  deps.send("chat.postMessage", { channel: deps.config.channel, thread_ts: root, text, unfurl_links: false, unfurl_media: false, ...(blocks && { blocks }) });
const change = (deps: Pick<PlansDeps, "config" | "send">, ts: string, text: string, blocks: Json[] = [section(text)]) =>
  deps.send("chat.update", { channel: deps.config.channel, ts, text, blocks });
/** Only the person who pressed sees it. */
const whisper = (deps: Pick<PlansDeps, "config" | "send">, user: string, root: string | null, text: string) =>
  deps.send("chat.postEphemeral", { channel: deps.config.channel, user, text, ...(root && { thread_ts: root }) });
const section = (text: string): Json => ({ type: "section", text: { type: "mrkdwn", text } });
const link = (deps: Pick<PlansDeps, "config">, goal: string) => "<" + escape(deps.config.origin + jobPath(goal)) + "|Open in HQ>";

// ------------------------------------------------------------------ The plan as a message

const plain = (text: string) => ({ type: "plain_text", text });
/**
 * The whole plan as Slack blocks. `whole` is false when any part had to be shortened, held back or left out: then there
 * is no Approve button, because nobody should approve what they could not read.
 */
export function planBlocks(plan: unknown, names: NoteItem[] = []): { whole: boolean; blocks: Json[]; text: string } {
  const known = readPlan(plan);
  if (known?.kind !== "plan") return { whole: false, blocks: [section("This plan is in a form only HQ shows.")], text: "Plan ready" };
  let whole = true, length = 0;
  const all = (value: string) => {
    const shown = shownWhole(value);
    whole &&= shown.whole;
    return escape(shown.text);
  };
  const block = (text: string): Json => {
    if (text.length > 2900) whole = false;
    length += text.length;
    return section(clip(text, 2900));
  };
  const { limits, loop, delivery } = known;
  const told = planContext(plan), pulls = planNotes(plan)?.pulls?.length ?? 0, seen = planPicture(plan);
  const blocks = [block("*" + all(known.goal) + "*"), ...(seen ? [block("*What it understood from your picture:* " + all(seen.saw) + "\n_If that is wrong, reply with what the picture shows._")] : []), ...known.tasks.map((task, at) => {
    if (task.files.some(file => file.includes("`"))) whole = false;
    return block(`*${at + 1}. ${escape(nameOf(task.component, names))}* · ${task.files.map(file => "`" + all(file).replaceAll("`", "'") + "`").join(", ")}\n` +
      all(task.instructions) + `\n_Check: ${all(task.checks)} · built by ${escape(agentName(task.builder))}${task.backup ? `, then ${escape(agentName(task.backup))} if it cannot finish` : ""}, reviewed by ${escape(agentName(task.reviewer))}_`);
  }), block([`*Limits:* at most ${all(limits.maxStarts || limits.starts)} agent starts, ${all(limits.minutes)} minutes${loop ? " a round" : ""}.` + (loop ? " " + all(loop.text) : ""),
    ...(known.openModel ? ["*Sent to an outside model:* " + all(known.openModel.backend + " " + known.openModel.model)] : []),
    "*When it finishes:* " + (delivery ? all((delivery as { text?: string }).text ?? "") || "see HQ." : "the patches stay on the Mac."),
    "*Size:* " + escape(sizeLine(jobSize(plan)))].join("\n")),
  // The words are long, so the thread says how much there is and HQ shows all of it. They are background; the tasks above are all that runs.
  ...(told || pulls ? [block("*HQ told the " + (planNotes(plan) ? "agents" : "planner") + ":* " + escape([told && contextCount(told), pulls && pulls + (pulls === 1 ? " open pull request" : " open pull requests")].filter(Boolean).join(", and ")) + ". Open it in HQ to read them.")] : []),
  { type: "context", elements: [{ type: "mrkdwn", text: clip(all(known.boundary), 1900) }] }];
  // Slack shows at most 50 blocks. The length keeps a message readable in a thread.
  if (blocks.length > 40 || length > 12000 || known.boundary.length > 1800) whole = false;
  return { whole, blocks: blocks.slice(0, 40), text: "Plan ready: " + forChat(known.goal, 150) };
}

const button = (action: string, label: string, value: string, extra: Json = {}) => ({ type: "button", action_id: action, text: plain(label), value, ...extra });
/** The plan's message as it should look now: buttons only for what can still be done with exactly this plan. */
function planMessage(deps: ThreadDeps, thread: Row, job: Job, names: NoteItem[] = []) {
  const { whole, blocks, text } = planBlocks(job.plan, names);
  const value = JSON.stringify({ g: job.goal, p: job.plan_sha256 });
  const stop = button(actions.cancel, "Cancel", value, { style: "danger", confirm: { title: plain("Cancel this task?"), text: plain("It cannot be brought back. Start a new one instead."), confirm: plain("Cancel it"), deny: plain("Keep it") } });
  const who = capital(deps.label(job.approved_by));
  const asking = job.waiting && !job.control && !job.approved;
  const status = job.control === "cancel" || job.state === "cancelled" ? "Cancelled." : job.control === "pause" || job.state === "paused" ? "Paused. Resume it in HQ."
    : asking ? whole ? "Press *Approve*, or reply in this thread with what to change." : "Part of this plan could not be shown here, so it can only be approved in HQ. You can still reply with what to change."
      : job.state === "awaiting_plan_approval" ? "Approved by " + who + "." : job.state === "running" ? "Approved by " + who + ". Running." : job.state === "failed" ? "Stopped." : job.state === "stalled" ? (isCloudPlan(job.plan) ? "The cloud session ran out of time." : "The Mac has gone quiet.") : "Finished.";
  const open = asking || (["awaiting_plan_approval", "running"].includes(job.state) && !job.control);
  const buttons = [...(asking && whole ? [button(actions.approve, "Approve", value, { style: "primary" })] : []), ...(open ? [stop] : [])];
  return { text: asking ? text : "Plan: " + status, blocks: [...(thread.revision ? [section("*Version " + (thread.revision + 1) + "*")] : []), ...blocks,
    section(status + " " + link(deps, job.goal)), ...(buttons.length ? [{ type: "actions", elements: buttons }] : [])] };
}

/** Redraws the plan's message after anything that changes what can be done with it, from Slack, HQ or a chat. */
export async function refreshPlan(db: Pool, goal: string, deps: ThreadDeps, names: NoteItem[] = []) {
  if (!(await threadsStored(db))) return false;
  const thread = await byGoal(db, goal);
  if (!thread?.plan_ts || thread.plan_goal !== goal || thread.goal !== goal) return false;
  const job = await jobOf(db, goal);
  if (!job || job.plan_sha256 !== thread.plan_sha256) return false;
  return Boolean(await deps.send("chat.update", { channel: thread.channel, ts: thread.plan_ts, ...planMessage(deps, thread, job, names) }));
}

const replaced = "This plan was replaced by a newer version. Its buttons no longer do anything.";
/**
 * A queue notice about a job that lives in a thread, posted there once (`deliverNotice` holds the claim). Null: the job
 * has no thread, and the notice goes to the channel as before.
 */
export async function threadNotice(db: Pool, notice: WorkerNotice, deps: ThreadDeps, names: NoteItem[] = []): Promise<SlackOutcome | null> {
  if (!(await threadsStored(db))) return null;
  const thread = await byGoal(db, notice.goal);
  if (!thread) return null;
  // A version the founders already replaced has nothing left to say.
  const job = thread.goal === notice.goal ? await jobOf(db, notice.goal) : null;
  if (!job) return "skipped";
  if (notice.kind === "plan_ready") {
    if (job.plan_sha256 !== notice.key) return "skipped";
    const posted = await deps.send("chat.postMessage",
      { channel: thread.channel, thread_ts: thread.root_ts, unfurl_links: false, unfurl_media: false, ...planMessage(deps, thread, job, names) });
    if (!posted || typeof posted.ts !== "string" || !slackTs.test(posted.ts)) return "failed";
    // Only if this is still the thread's job and its plan: a founder may have asked for a change while Slack answered.
    const { rowCount } = await db.query(`UPDATE threadflo_hq.slack_threads t SET plan_ts=$2, plan_goal=$3, plan_sha256=$4, updated_at=clock_timestamp()
      FROM threadflo_hq.slack_notes n, threadflo_hq.worker_jobs j WHERE t.note=$1 AND n.id=t.note AND n.queued_goal=$3 AND j.goal=$3 AND j.plan_sha256=$4`,
      [thread.note, posted.ts, notice.goal, notice.key]);
    if (!rowCount) await change(deps, posted.ts, replaced);
    else {
      if (thread.plan_ts) await change(deps, thread.plan_ts, replaced);
      // Approved or cancelled in HQ in the meantime: say so.
      await refreshPlan(db, notice.goal, deps, names);
    }
    return "posted";
  }
  let text: string;
  if (notice.kind === "confirm") text = "Approved by " + capital(deps.label(job.approved_by)) + ". " + (isCloudPlan(job.plan) ? "Claude starts building it in the cloud now." : escape(sizeLine(jobSize(job.plan))));
  else if (notice.kind === "failed") text = "This stopped: " + escape(reasonText(notice.reason)) + ". Nothing was changed in the app. " + (thread.revision < threadLimit.revisions ? "Reply with different words to try again, or open it: " : "") + link(deps, job.goal);
  else if (jobDelivery(job)?.state === "opened") {
    const posted = await deps.send("chat.postMessage", { channel: thread.channel, thread_ts: thread.root_ts, unfurl_links: false, unfurl_media: false, ...resultMessage(deps, thread, job, names) });
    if (typeof posted?.ts === "string" && slackTs.test(posted.ts)) {
      await keep(db, job.goal, { message: posted.ts });
      // The Mac may have answered while Slack did.
      await refreshResult(db, job.goal, deps, names);
    }
    await refreshPlan(db, notice.goal, deps, names);
    return posted ? "posted" : "failed";
  } else {
    const tests = forChat(object(object(job.candidate)?.receipt)?.tests ? object(object(object(job.candidate)?.receipt)?.tests)?.summary : "", 240);
    text = "Finished. No pull request was opened; the patches are on the Mac. " + link(deps, job.goal) + (tests ? "\n" + escape(tests) : "");
  }
  const posted = await say(deps, thread.root_ts, text);
  if (notice.kind === "confirm" && typeof posted?.ts === "string" && slackTs.test(posted.ts)) {
    await db.query("UPDATE threadflo_hq.slack_threads SET status_ts=$2, updated_at=clock_timestamp() WHERE note=$1", [thread.note, posted.ts]);
    // A small job may have started while Slack answered.
    if (["running", "candidate_ready", "awaiting_delivery"].includes(job.state)) await startedText(deps, posted.ts, job);
  }
  await refreshPlan(db, notice.goal, deps, names);
  return posted ? "posted" : "failed";
}

/**
 * The result's message as it should look now: what changed, what was checked and what was not, the pull request, and
 * buttons only for what can still be done with exactly this commit.
 */
function resultMessage(deps: ThreadDeps, thread: Row, job: Job, names: NoteItem[] = []) {
  const known = readPlan(job.plan), delivery = jobDelivery(job)!, ship = jobShip(job), current = thread.goal === job.goal;
  const tests = forChat(object(object(object(job.candidate)?.receipt)?.tests)?.summary, 240), checks = ship?.checks ? checkLines(ship.checks) : null;
  const pull = `<${escape(delivery.url ?? "")}|Pull request ${delivery.number}>`;
  const cloud = isCloudPlan(job.plan);
  const status = cloud ? { label: "Ready for a founder to review", text: "Nothing is merged, and no second agent reviewed it. Read it on GitHub, press *Ready for review* there and then *Merge*. To change it, ask in its Claude session, which is linked in HQ." } : ship ? shipText(ship, ship.by ? capital(deps.label(ship.by)) : null) : { label: "Ready to review", text: "Nothing is merged. Press *Check for merging* and the Mac checks it against main first. If nothing happens, the app on the Mac is too old: run install.sh there." };
  const changed = known?.kind === "plan" ? known.tasks.slice(0, 8).map(task => `• *${escape(nameOf(task.component, names))}*: ${escape(forChat(task.instructions, 220))}\n   ${escape(clip(task.files.join(", "), 200))}`) : [];
  const list = (rows: string[]) => rows.map(row => "• " + escape(row) + ".").join("\n");
  const value = JSON.stringify({ g: job.goal, n: delivery.number, h: ship?.head ?? null, m: ship?.checks?.main ?? null });
  const open = current && ["awaiting_delivery", "candidate_ready"].includes(job.state);
  const buttons = [
    ...(open && ship?.state === "ready" ? [button(actions.merge, "Merge", value, { style: "primary", confirm: { title: plain("Merge this?"),
      text: plain("The Mac checks it once more, merges it into main and HQ is rebuilt with it. The merchant app is not released."), confirm: plain("Merge"), deny: plain("Not yet") } })] : []),
    ...(open && canCheck(job) && ship?.state !== "ready" && ship?.state !== "replaced" ? [button(actions.check, ship ? "Check again" : "Check for merging", value)] : []),
    ...(open && canChange(job) && thread.revision < threadLimit.revisions ? [button(actions.change, "Change this", value)] : [])];
  const blocks = [section(`*Finished${thread.revision && current ? ", version " + (thread.revision + 1) : ""}: ${escape(known?.kind === "plan" ? forChat(known.goal, 200) : "this task")}*\n${pull}${ship?.checks ? " · " + sizeOf(ship.checks) : ""}`),
    ...(changed.length ? [section(clip("*What it changes, from the approved plan*\n" + changed.join("\n"), 2900))] : []),
    ...(tests ? [section("*Checked while building*\n" + escape(tests))] : []),
    ...(checks ? [section(clip("*Checked on top of main*\n" + list(checks.passed) + "\n*Not checked*\n" + list(checks.not), 2900))] : []),
    section(`*${status.label}.* ${ship ? escape(status.text) : status.text} ${link(deps, job.goal)}`),
    ...(buttons.length ? [{ type: "actions", elements: buttons }] : [])];
  return { text: `Pull request ${delivery.number}: ${status.label}`, blocks };
}
const messageOf = (job: Job | null) => { const ts = object(job?.candidate)?.message; return typeof ts === "string" && slackTs.test(ts) ? ts : null; };
const keep = (db: Reader, goal: string, values: Json) => (db as Pool).query(`UPDATE threadflo_hq.worker_jobs SET candidate=(candidate::jsonb || $2::jsonb)::json WHERE goal=$1 AND candidate IS NOT NULL`, [goal, JSON.stringify(values)]);
/** Redraws the result's message after anything that changes what can be done with it. */
export async function refreshResult(db: Pool, goal: string, deps: ThreadDeps, names: NoteItem[] = []) {
  if (!(await threadsStored(db))) return false;
  const thread = await byGoal(db, goal), job = thread && await jobOf(db, goal), ts = messageOf(job);
  if (!thread || !job || !ts || jobDelivery(job)?.state !== "opened") return false;
  return Boolean(await deps.send("chat.update", { channel: thread.channel, ts, ...resultMessage(deps, thread, job, names) }));
}
/** The Mac answered about the pull request: the result's message follows, and one short reply says what a founder would want to know. */
export async function threadShip(db: Pool, goal: string, deps: ThreadDeps, names: NoteItem[] = []) {
  if (!(await refreshResult(db, goal, deps, names))) return false;
  const thread = await byGoal(db, goal), ship = jobShip((await jobOf(db, goal))!);
  if (!thread || !ship || !["ready", "blocked", "merged", "closed"].includes(ship.state)) return false;
  const { label, text } = shipText(ship, ship.by ? capital(deps.label(ship.by)) : null);
  // A draft that was closed because a newer version exists is news only in one line.
  return Boolean(await say(deps, thread.root_ts, ship.state === "ready" ? `The checks passed for pull request ${ship.number}. *Merge* and *Change this* are under the result above.`
    : `*Pull request ${ship.number}: ${label}.* ${escape(text)}`));
}

const startedText = (deps: ThreadDeps, ts: string, job: Job) => change(deps, ts, "Approved by " + capital(deps.label(job.approved_by)) + ". " +
  (isCloudPlan(job.plan) ? "Claude is building it in the cloud. No Mac is needed." : job.automatic ? "The Mac judged it a small job and started it without a click." : "Someone confirmed it on the Mac, and it is running.") + " The result will be posted here.");
/** The job started on a Mac: the "approved" message says so, once for each job. No new message. */
export async function threadStarted(db: Pool, goal: string, deps: ThreadDeps, names: NoteItem[] = []) {
  if (!(await threadsStored(db))) return false;
  const thread = await byGoal(db, goal);
  if (!thread || thread.goal !== goal) return false;
  const claim = await db.query("UPDATE threadflo_hq.slack_threads SET started_goal=$2, updated_at=clock_timestamp() WHERE note=$1 AND started_goal IS DISTINCT FROM $2::uuid RETURNING status_ts",
    [thread.note, goal]);
  if (!claim.rowCount) return false;
  const job = await jobOf(db, goal);
  if (job && claim.rows[0].status_ts) await startedText(deps, claim.rows[0].status_ts, job);
  await refreshPlan(db, goal, deps, names);
  return true;
}

// ------------------------------------------------------------------ Starting a task

/** Whether a Mac has asked HQ for work in the last three minutes, and whether one is busy. */
async function macs(db: Pool) {
  const { rows: [row] } = await db.query<{ online: boolean; busy: boolean }>(`SELECT
    EXISTS (SELECT 1 FROM threadflo_hq.worker_devices WHERE revoked_at IS NULL AND last_seen_at > clock_timestamp() - interval '3 minutes') AS online,
    EXISTS (SELECT 1 FROM threadflo_hq.worker_jobs WHERE state='running' AND worker<>$1) AS busy`, [cloudDevice]);
  return !row.online ? "No Mac with the HQ app is on right now. The plan comes as soon as one is." : row.busy ? "A Mac writes the plan when its current job is done. It will appear here."
    : "A Mac is writing the plan. It will appear here in a few minutes.";
}

const cloudPlans = "Claude reads the code in the cloud and writes the plan, with no Mac. It will appear here in a few minutes.";

/** What HQ tells the planner of this task. `context` null: the founder left it out. Undefined: HQ found nothing. */
async function contextFor(db: Pool, row: Row | null, component: string, account: string, more = "") {
  if (!row) return { context: undefined, details: null, privateLeftOut: 0 };
  const words = [row.task, ...row.changes.map(item => item.text), more].join("\n");
  if (leavesOutContext(words)) return { context: null, details: null, privateLeftOut: 0 };
  const { context, details, privateLeftOut } = await gatherContext(db, { component, task: words, founder: account, note: row.note });
  return { context: context ?? undefined, details, privateLeftOut };
}
const toldLine = (told: string) => told ? ` HQ also tells the planner what it knows about this: ${told}. To leave that out, reply “without HQ context”.` : "";
/** The number of a founder's own private chats is for that founder. Slack shows an ephemeral message to them alone. */
const tellPrivate = (deps: PlansDeps, label: string, root: string, count: number) => {
  const user = [...deps.founders].find(([, name]) => name === label)?.[0];
  return count && user ? whisper(deps, user, root, privateLine(count)) : null;
};

/** Whether these words, or the version before them, ask for the cloud. Refused in words when this HQ cannot do it. */
function cloudFor(texts: string[], before: boolean, picture: string | null, deps: Pick<PlansDeps, "cloud">) {
  const cloud = asksCloud(texts) ?? before;
  if (cloud && !deps.cloud) throw new WorkerError("cloud_unset");
  if (cloud && picture) throw new WorkerError("cloud_no_picture");
  return cloud;
}

/** Queues the thread's task for one map item, once. Another press, or "Queue this job" in HQ, finds it already queued. */
async function queueTask(db: Pool, thread: Pick<Row, "channel" | "root_ts">, account: string, component: string, deps: PlansDeps): Promise<{ goal: string; cloud: boolean; told: string; privateLeftOut: number; picture: boolean } | "already"> {
  // Read before the lock. The words may gain a change in between; the context is only background.
  const draft = await byRoot(db, thread.channel, thread.root_ts);
  const { context, details, privateLeftOut } = await contextFor(db, draft, component, account);
  return transaction(db, async client => {
    const row = await byRoot(client, thread.channel, thread.root_ts, "FOR UPDATE");
    if (!row) throw new WorkerError("unknown_goal", 404);
    if (row.goal) return "already";
    const objective = composeObjective(row);
    if (!objective) throw new WorkerError("task_too_long", 400);
    const goal = randomUUID(), cloud = cloudFor([row.task, ...row.changes.map(item => item.text)], false, pictureOf(row.changes), deps);
    await queueJob(client, account, goal, notePacket(goal, row.note, objective, component, { repository: deps.pin.repository, baseline: deps.pin.baseline ?? "" }, null,
      { ...(context !== undefined && { context }), details, picture: pictureOf(row.changes), cloud }));
    await client.query(`UPDATE threadflo_hq.slack_notes SET queued_goal=$2, component=$3, confidence='high', queued_by=$4, queued_at=clock_timestamp(), updated_at=clock_timestamp(),
      understood=CASE WHEN understood='pending' THEN 'fallback' ELSE understood END WHERE id=$1`, [row.note, goal, component, account]);
    return { goal, cloud, told: context ? contextCount(context) : "", privateLeftOut, picture: pictureOf(row.changes) !== null };
  });
}

/** A menu of every map item, by kind. Slack allows 100 groups of 100. */
export function itemMenu(items: NoteItem[]): Json {
  const groups = new Map<string, NoteItem[]>();
  for (const item of [...items].sort((a, b) => a.name.localeCompare(b.name))) {
    const kind = item.id.split(":")[0], known = groups.get(kind) ?? [];
    groups.set(kind, [...known, item]);
  }
  return { type: "static_select", action_id: actions.item, placeholder: plain("Which part of the app?"),
    option_groups: [...groups].flatMap(([kind, list]) => Array.from({ length: Math.ceil(list.length / 100) }, (_, page) => ({ label: plain(clip(capital(kind), 75)),
      options: list.slice(page * 100, page * 100 + 100).map(item => ({ text: plain(clip(item.name, 75)), value: item.id })) }))) };
}

const long = (limit: number, length: number) => `That is ${length} characters. HQ takes at most ${limit}, and it never cuts your words. Say it shorter.`;
/** Starts one task in its thread: finds its map item, or asks. False: it could not live in a thread, so it stays a draft. */
async function begin(db: Pool, { note, root, text, label, account, picture }: { note: string; root: string; text: string; label: string; account: string; picture?: string }, deps: PlansDeps) {
  const kept = await db.query(`INSERT INTO threadflo_hq.slack_threads(channel, root_ts, note, task, changes) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`,
    [deps.config.channel, root, note, text, JSON.stringify(picture ? [{ by: label, text: "", picture }] : [])]);
  if (!kept.rowCount) return false;
  // Named in the message, by id or full name, is certain. Otherwise one model call may recognise it; anything unsure is asked.
  let component = mentionsIn(text, deps.match, deps.config.origin).component;
  let summary: string | null = null;
  if (!component && deps.understand) {
    const read = readUnderstood(await deps.understand({ kind: "job", founderText: text, lines: [] }).catch(() => null),
      { kind: "job", components: new Set(deps.items.map(item => item.id)), founders: [...deps.founders.values()] });
    if (read.ok) { summary = read.note.summary; if (read.note.confidence === "high") component = read.note.component; }
  }
  // The task itself stays the founder's words. The summary only names the note in HQ's lists.
  await db.query(`UPDATE threadflo_hq.slack_notes SET summary=$2, detail=$3, component=$4, confidence=$5, understood=$6, ack_ts=$7, permalink=coalesce(permalink, $8), updated_at=clock_timestamp()
    WHERE id=$1 AND edited_at IS NULL AND queued_goal IS NULL`, [note, fallbackSummary(text, summary), text.length > 200 ? clip(text, 800) : null, component, component ? "high" : "low",
    summary ? "model" : "fallback", root, slackPermalink(deps.config.channel, root)]);
  if (!component) {
    const ask = "Got it, " + capital(label) + ". Which part of the app is this for?" + (picture ? " " + pictureNotice : "");
    await say(deps, root, ask, [section(ask), { type: "actions", elements: [itemMenu(deps.items)] }]);
    return true;
  }
  await started(db, { channel: deps.config.channel, root_ts: root }, account, component, label, deps);
  return true;
}
async function started(db: Pool, thread: Pick<Row, "channel" | "root_ts">, account: string, component: string, label: string, deps: PlansDeps) {
  const goal = await queueTask(db, thread, account, component, deps);
  if (goal === "already") return goal;
  const { told, privateLeftOut, picture, cloud } = goal;
  const name = deps.items.find(item => item.id === component)?.name ?? component;
  await say(deps, thread.root_ts, `On it, ${capital(label)}. Filed under *${escape(name)}*. ${cloud ? cloudPlans : await macs(db)}${picture ? " " + pictureNotice : ""}${toldLine(told)} ${link(deps, goal.goal)}`);
  await tellPrivate(deps, label, thread.root_ts, privateLeftOut);
  return goal.goal;
}

const unlinked = "HQ doesn’t know which HQ account is yours, so it can’t start work for you from Slack. Ask for THREADFLO_HQ_FOUNDER_LABELS to be set. Your message is saved as a draft on Work.";
/** `/hq job <text>`: HQ posts the task as a new message and works in its thread. False: keep it as a draft, as before. */
export async function commandTask(db: Pool, task: { note: string; label: string; text: string }, deps: PlansDeps) {
  if (!(await threadsStored(db))) return false;
  const text = plainWords(task.text, null), account = deps.account(task.label);
  if (!account || !text || text.length > threadLimit.task) return false;
  const root = await deps.send("chat.postMessage", { channel: deps.config.channel, text: "*Task from " + capital(task.label) + "*\n>" + escape(text).replaceAll("\n", "\n>"), unfurl_links: false, unfurl_media: false });
  if (typeof root?.ts !== "string" || !slackTs.test(root.ts)) return false;
  await begin(db, { ...task, text, root: root.ts, account }, deps).catch(error => tellError(deps, root.ts as string, error));
  return true;
}

/** Says a refusal in the thread. Anything unexpected goes on to the log, by its class. */
async function tellError(deps: PlansDeps, root: string, error: unknown) {
  if (!(error instanceof WorkerError)) {
    await say(deps, root, "HQ couldn’t do that right now. Nothing was started. Try again in a moment.");
    throw error;
  }
  await say(deps, root, error.code === "task_too_long" ? "With all the changes this task is too long for a Mac to plan. Start a new one in fewer words."
    : error.code === "already_running" ? "It is already running, so its plan can’t change any more. Press *Cancel* under the plan to stop it, or wait for the result and start a new task."
      : error.code === "already_merging" ? "It is being merged or already merged, so it can’t change any more. Start a new task for the next step."
      : error.code === "invalid_transition" ? "This task is over, so HQ changed nothing. Start a new one: write @Threadflo HQ and what to do." : escape(errorText(error.code)));
}

/** One new message in the founders' channel: `@HQ …`, or a reply in a task's thread. Everything else is left alone. */
export async function heardMessage(db: Pool, event: Message, deps: PlansDeps) {
  const named = mentions(event.text, event.bot);
  if (!named && !event.threadTs) return "ignored";
  const ready = await threadsStored(db);
  const root = event.threadTs ?? event.ts;
  const thread = ready && event.threadTs ? await byRoot(db, event.channel, event.threadTs) : null;
  if (!named && !thread) return "ignored";
  const label = deps.founders.get(event.user);
  if (!label) {
    // Other people may talk in the thread. HQ answers only someone who asked it something.
    if (named) await say(deps, root, "Sorry, only the founders can give HQ work. Nothing was started.");
    return "refused";
  }
  const text = plainWords(event.text, event.bot);
  if (looksPrivate(text)) {
    await say(deps, root, "That looks like it holds a password, a key or a private path, so HQ did nothing with it. Remove it from Slack and put it in the vault.");
    return "private";
  }
  try {
    // "@HQ store …" with files keeps them and starts nothing. Any other words are a task, as before.
    const keep = named && event.fileIds?.length ? storeRequest(text) : null;
    if (keep) return await keepFiles(event, root, keep.rest, label, deps);
    if (event.picture && "problem" in event.picture) { await say(deps, root, pictureProblems.picture_unsupported); return "picture_refused"; }
    if (thread) return await reply(db, thread, event, text, label, deps);
    return await newTask(db, event, root, text, label, deps);
  } catch (error) { await tellError(deps, root, error); return "refused"; }
}

/** A founder's files, stored in HQ's file storage (docs/architecture/hq-files.md). One reply, whatever happened. */
async function keepFiles(event: Message, root: string, rest: string, label: string, deps: PlansDeps) {
  const account = deps.account(label);
  if (!account) { await say(deps, root, "HQ doesn’t know which HQ account is yours, so it can’t store files for you from Slack. Ask for THREADFLO_HQ_FOUNDER_LABELS to be set. Nothing was stored."); return "refused"; }
  if (!deps.files) { await say(deps, root, "File storage isn’t set up on this HQ yet. Nothing was stored."); return "files_unset"; }
  const { text } = await deps.files({ files: event.fileIds ?? [], rest, founder: account, ts: event.ts });
  await say(deps, root, text);
  return "files";
}

const pictureIn = (event: Message) => event.picture && "file" in event.picture ? event.picture.file : undefined;
const morePictures = (event: Message) => Boolean(event.picture && "file" in event.picture && event.picture.more);
const onePicture = "HQ takes one picture at a time, so the planner gets only the first one.";
/** Whether HQ can open this picture is asked before anything starts, so a missing Slack permission is said here and not by a failed job. */
async function pictureRefused(deps: PlansDeps, root: string, picture: string) {
  const problem = deps.picture ? await deps.picture(picture) : "picture_scope";
  if (problem) await say(deps, root, pictureProblems[problem]);
  return Boolean(problem);
}

async function newTask(db: Pool, event: Message, root: string, text: string, label: string, deps: PlansDeps) {
  // To-dos are read first and by rules: they are not work for a Mac, and need no model and no HQ account.
  if (aboutTodos(text) && await notesStored(db) && await todosStored(db)) {
    const list = readTodos(text, { people: [...deps.founders.values()], author: label, today: indiaToday() });
    if (list && "problem" in list) { await say(deps, root, list.problem); return "todo_problem"; }
    if (list) {
      const added = await saveTodos(db, list.items, { eventId: event.eventId, channel: event.channel, ts: event.ts, threadTs: event.threadTs, user: event.user, label });
      if (added) await say(deps, root, todosSaved(list, deps.config.origin + "/internal/control-room/map?area=overview"));
      return "todos";
    }
  }
  const picture = pictureIn(event);
  const parsed = parseHqCommand(text), kind = parsed?.kind ?? (aboutTodos(text) ? "todo" : "job"), words = (parsed?.text ?? text) || (picture && kind === "job" ? pictureWords : "");
  if (!words || /^help\W*$/i.test(words) || shortReply(words)) { await say(deps, root, helpText); return "help"; }
  if (!(await notesStored(db))) { await say(deps, root, "HQ isn’t set up for notes yet: its database is missing the notes table (migration 006)."); return "unstored"; }
  if (kind === "job" && words.length > threadLimit.task) { await say(deps, root, long(threadLimit.task, words.length)); return "long"; }
  if (kind === "job") cloudFor([words], false, picture ?? null, deps);
  if (picture && kind === "job" && await pictureRefused(deps, root, picture)) return "picture_refused";
  const screened = screenNoteText(words);
  const saved = await insertNote(db, { key: "cmd:" + event.eventId, kind, source: "command", channel: event.channel, ts: event.ts, threadTs: event.threadTs, author: event.user, authorLabel: label,
    founderText: screened.text, withheld: screened.withheld, summary: fallbackSummary(screened.text) });
  if (saved === "duplicate" || saved === "unstored") return saved;
  const account = deps.account(label);
  if (kind === "job" && account && await threadsStored(db) && await begin(db, { note: saved.id, root, text: words, label, account, ...(picture && { picture }) }, deps)) {
    if (morePictures(event)) await say(deps, root, onePicture);
    return "started";
  }
  await finishNote(db, { id: saved.id, kind, source: "command", channel: event.channel, ts: event.ts, threadTs: event.threadTs, founderText: screened.text, founderWithheld: screened.withheld },
    { config: deps.config, founders: deps.founders, send: deps.send, understand: deps.understand, items: deps.items });
  if (kind === "job" && !account) await say(deps, root, unlinked);
  if (picture) await say(deps, root, "The picture is not part of this draft. HQ takes a picture only with a job it starts itself.");
  return "noted";
}

// ------------------------------------------------------------------ A founder's reply

async function reply(db: Pool, thread: Row, event: Message, text: string, label: string, deps: PlansDeps) {
  // "@someone …" is said to that person, not to HQ.
  if (/^\s*<@[UW][A-Z0-9]+/.test(event.text) && !mentions(event.text, event.bot)) return "ignored";
  const picture = pictureIn(event), short = picture ? null : shortReply(text);
  if (!picture && !text) return "ignored";
  if (short === "chat") return "ignored";
  const account = deps.account(label);
  if (!account) { await say(deps, thread.root_ts, "HQ doesn’t know which HQ account is yours, so it can’t change this from Slack. Open it in HQ."); return "refused"; }
  const job = thread.goal ? await jobOf(db, thread.goal) : null;
  if (short) {
    const waiting = job?.waiting && !job.approved && !job.control;
    if (!waiting && short === "yes" && job && thread.goal === job.goal && jobShip(job)?.state === "ready") {
      await say(deps, thread.root_ts, "To merge, press *Merge* under the result. A typed yes doesn’t count.");
      return "press_button";
    }
    if (waiting) await say(deps, thread.root_ts, short === "yes" ? "To approve, press *Approve* under the plan. A typed yes doesn’t count, so nobody approves the wrong version."
      : "To cancel, press *Cancel* under the plan. Or reply with what to change.");
    return waiting ? "press_button" : "ignored";
  }
  if (picture && await pictureRefused(deps, thread.root_ts, picture)) return "picture_refused";
  if (!thread.goal && !picture) {
    const component = mentionsIn(text, deps.match, deps.config.origin).component;
    if (component) { await started(db, thread, account, component, label, deps); return "started"; }
  }
  if (text.length > threadLimit.change) { await say(deps, thread.root_ts, long(threadLimit.change, text.length)); return "long"; }
  // Talk about a finished result is not a new job. Only a reply after "Change this" is.
  if (job && canChange(job) && thread.revision < threadLimit.revisions) {
    const asked = Date.parse(String(object(object(job.candidate)?.asking)?.at ?? ""));
    if (!(Date.now() - asked < askingHours * 3_600_000)) { await say(deps, thread.root_ts, "To change this result, press *Change this* under it first, then reply with what to change. Nothing was started."); return "press_button"; }
  }
  if (picture && morePictures(event)) await say(deps, thread.root_ts, onePicture);
  return revise(db, thread, account, { by: label, text: text || (picture ? "Look at the new picture." : ""), ...(picture && { picture }) }, deps);
}

const itemOf = async (db: Pool, goal: string | null) => goal ? (await db.query<{ item: string | null }>(
  "SELECT packet->'knowledge'->'pinned'->'components'->>0 AS item FROM threadflo_hq.worker_jobs WHERE goal=$1", [goal])).rows[0]?.item ?? null : null;

/** What the next plan is told about a version that was already built: its code is on no branch the Mac starts from. */
const builtOutline = (outline: string | null, built?: number) => built ? clip(`This was built once as pull request ${built}, which is NOT merged: none of it is in the code yet, so plan all of it again.\n${outline ?? ""}`, threadLimit.outline) : outline;

/**
 * "Change this" on the job's page in HQ. A task from a Slack thread goes through its thread, so both places agree. A job
 * from another note becomes a follow-up with the same note. Jobs from a session have no note, and are changed there.
 */
export async function changeResult(db: Pool, account: string, label: string, goal: string, value: unknown, deps: PlansDeps): Promise<{ goal: string; state: "queued"; control: null }> {
  const text = typeof value === "string" ? plainWords(value.replace(/[<>&]/g, " "), null) : "";
  if (!text || text.length > threadLimit.change) throw new WorkerError("invalid_command", 400);
  if (looksPrivate(text)) throw new WorkerError("private_text", 400);
  const thread = await threadsStored(db) ? await byGoal(db, goal) : null;
  if (thread) {
    if (thread.goal !== goal) throw new WorkerError("invalid_transition");
    const job = await jobOf(db, goal);
    if (!job || !canChange(job)) throw new WorkerError(["merge", "merging", "merged"].includes(job ? jobShip(job)?.state ?? "" : "") ? "already_merging" : "invalid_transition");
    if (await revise(db, thread, account, { by: label, text }, deps) !== "revised") throw new WorkerError("invalid_transition");
    return { goal: (await byRoot(db, thread.channel, thread.root_ts))!.goal!, state: "queued", control: null };
  }
  // The follow-up is a new job, so it gets what HQ knows now, unless the context was left out of this one.
  const { rows: [about] } = await db.query<{ item: string | null; note: string | null }>("SELECT packet->'knowledge'->'pinned'->'components'->>0 AS item, packet->'spec'->>'note' AS note FROM threadflo_hq.worker_jobs WHERE goal=$1", [goal]);
  const { context, details } = about?.item && about.note ? await gatherContext(db, { component: about.item, task: text, founder: account, note: about.note }) : { context: null, details: null };
  return transaction(db, async client => {
    const old = await replaceJob(client, account, goal);
    const spec = object(old.packet.spec), note = spec?.note, pinned = object(object(old.packet.knowledge)?.pinned)?.components;
    // Only a finished job with a pull request is changed here: anything else has its own controls on the page.
    if (!old.built || old.packet.kind !== "note" || typeof note !== "string" || typeof spec?.objective !== "string" || !Array.isArray(pinned)) throw new WorkerError("invalid_transition");
    const { rows: [{ versions }] } = await client.query<{ versions: number }>("SELECT count(*)::int AS versions FROM threadflo_hq.worker_jobs WHERE packet->>'kind'='note' AND packet->'spec'->>'note'=$1", [note]);
    if (versions > changeLimit) throw new WorkerError("change_limit");
    const objective = composeObjective({ task: spec.objective, changes: [{ by: label, text }], applied: 0, outline: builtOutline(outlineOf(old.plan, deps.items), old.built) });
    if (!objective) throw new WorkerError("task_too_long", 400);
    const next = randomUUID();
    await queueJob(client, account, next, notePacket(next, note, objective, String(pinned[0]), { repository: deps.pin.repository, baseline: deps.pin.baseline ?? "" }, readLoop(old.packet.loop),
      { ...(old.packet.context === null ? { context: null } : context && { context, details }) }));
    for (const table of ["slack_notes", "chat_notes"]) {
      if ((await client.query("SELECT to_regclass($1) AS found", ["threadflo_hq." + table])).rows[0].found) {
        await client.query(`UPDATE threadflo_hq.${table} SET queued_goal=$2, queued_by=$3, queued_at=clock_timestamp(), updated_at=clock_timestamp() WHERE id=$1`, [note, next, account]);
      }
    }
    return { goal: next, state: "queued" as const, control: null };
  });
}

/**
 * A change to the task: one transaction locks the thread, ends the current job and queues its successor. Two founders at
 * once are taken one after the other, so both changes count. An approval pressed at the same moment either came first, and
 * is worth nothing for the new job, or finds the old job cancelled.
 */
async function revise(db: Pool, before: Row, account: string, asked: Change, deps: PlansDeps) {
  const { channel, root_ts } = before;
  // A new version is a new job, so it gets what HQ knows now. The transaction reads the thread again; this is only background.
  const about = before.component ?? await itemOf(db, before.goal);
  const known = before.goal && about ? await contextFor(db, before, about, account, asked.text) : { context: undefined, details: null, privateLeftOut: 0 };
  const done = await transaction(db, async client => {
    const row = (await byRoot(client, channel, root_ts, "FOR UPDATE"))!;
    if (!row.goal) {
      if (row.changes.length >= 10 || !composeObjective({ ...row, changes: [...row.changes, asked] })) throw new WorkerError("task_too_long", 400);
      await client.query("UPDATE threadflo_hq.slack_threads SET changes=$2, updated_at=clock_timestamp() WHERE note=$1", [row.note, JSON.stringify([...row.changes, asked])]);
      return { kind: "noted" as const };
    }
    if (row.revision >= threadLimit.revisions) {
      const state = (await jobOf(client, row.goal))?.state ?? "";
      if (["running", "candidate_ready"].includes(state)) throw new WorkerError("already_running");
      if (["awaiting_delivery", "cancelled"].includes(state)) throw new WorkerError("invalid_transition");
      return { kind: "limit" as const };
    }
    const old = await replaceJob(client, account, row.goal);
    let { task, changes, applied } = row;
    // A founder may have reworded and queued the draft in HQ: those words are the task now.
    const ran = object(old.packet.spec)?.objective;
    if (!row.revision && typeof ran === "string" && ran !== composeObjective(row) && ran.length <= threadLimit.task) { task = ran; changes = changes.filter(item => item.picture).map(item => ({ ...item, text: "" })); applied = 0; }
    const outline = builtOutline(outlineOf(old.plan, deps.items) ?? row.outline, old.built);
    if (old.plan) applied = changes.length;
    changes = [...changes, asked];
    const objective = composeObjective({ task, changes, applied, outline });
    if (!objective) throw new WorkerError("task_too_long", 400);
    const goal = randomUUID(), cloud = cloudFor([asked.text], old.packet.runner === "cloud", pictureOf(changes), deps), loop = cloud ? null : readLoop(old.packet.loop);
    const pinned = object(object(old.packet.knowledge)?.pinned)?.components;
    const component = row.component ?? (Array.isArray(pinned) ? String(pinned[0]) : "");
    await queueJob(client, account, goal, notePacket(goal, row.note, objective, component, { repository: deps.pin.repository, baseline: deps.pin.baseline ?? "" }, loop,
      // Left out once, by a word here or by the tick box in HQ, it stays left out for this task.
      { ...(old.packet.context === null ? { context: null } : known.context !== undefined && { context: known.context, details: known.details }), picture: pictureOf(changes), cloud }));
    await client.query("UPDATE threadflo_hq.slack_notes SET queued_goal=$2, queued_by=$3, queued_at=clock_timestamp(), updated_at=clock_timestamp() WHERE id=$1", [row.note, goal, account]);
    await client.query(`UPDATE threadflo_hq.slack_threads SET task=$2, changes=$3, applied=$4, outline=$5, revision=revision+1, plan_ts=NULL, plan_goal=NULL, plan_sha256=NULL, status_ts=NULL,
      updated_at=clock_timestamp() WHERE note=$1`, [row.note, task, JSON.stringify(changes), applied, outline]);
    return { kind: "revised" as const, goal, cloud, version: row.revision + 2, left: threadLimit.revisions - row.revision - 1, old: [row.plan_ts, row.status_ts], was: row.goal, built: old.built, leftOut: old.packet.context === null };
  });
  if (done.kind === "noted") await say(deps, root_ts, "Added. Pick the part of the app above and HQ starts.");
  else if (done.kind === "limit") await say(deps, root_ts, `This plan was already changed ${threadLimit.revisions} times. Approve or cancel it, or start a new task that says everything at once.`);
  else {
    if (done.built) await refreshResult(db, done.was, deps, deps.items);
    else for (const ts of done.old) if (ts) await change(deps, ts, replaced);
    await say(deps, root_ts, `Got it, ${capital(asked.by)}. ${done.built ? `Pull request ${done.built} can no longer be merged from here. It is closed when the new version has its own.` : "The earlier plan is cancelled."} Version ${done.version}: ${done.cloud ? cloudPlans : await macs(db)}` + (done.left ? "" : " This was the last change HQ takes for this task.") + (asked.picture ? " " + pictureNotice : "") + " " + link(deps, done.goal));
    if (!done.leftOut) await tellPrivate(deps, asked.by, root_ts, known.privateLeftOut);
  }
  return done.kind;
}

// ------------------------------------------------------------------ Buttons

/**
 * One press under a plan, or a pick in the item menu. The route has already checked Slack's signature and the workspace.
 * Everything else is checked here again from the database: who pressed, which message, which job and which exact plan.
 */
export async function pressed(db: Pool, payload: Json, deps: PlansDeps) {
  const action = object(Array.isArray(payload.actions) ? payload.actions[0] : null), user = object(payload.user)?.id, message = object(payload.message);
  const id = action?.action_id, ts = message?.ts, root = message?.thread_ts;
  if (!action || !Object.values(actions).includes(id as never) || object(payload.channel)?.id !== deps.config.channel || typeof user !== "string" || typeof ts !== "string" || !slackTs.test(ts) ||
      typeof root !== "string" || !slackTs.test(root)) return "ignored";
  const tell = (text: string) => whisper(deps, user, root, text);
  const label = deps.founders.get(user);
  if (!label) { await tell("Only the founders can do that. Nothing was changed."); return "refused"; }
  const account = deps.account(label);
  if (!account) { await tell("HQ doesn’t know which HQ account is yours (THREADFLO_HQ_FOUNDER_LABELS). Do it in HQ instead."); return "refused"; }
  if (!(await threadsStored(db))) return "ignored";
  const thread = await byRoot(db, deps.config.channel, root);
  if (!thread) { await tell("HQ doesn’t know this task any more."); return "unknown"; }
  try {
    if (id === actions.item) {
      const component = object(action.selected_option)?.value;
      if (typeof component !== "string" || !deps.items.some(item => item.id === component)) return "ignored";
      const goal = await started(db, thread, account, component, label, deps);
      if (goal === "already") { await tell("This task is already queued."); return "already"; }
      await change(deps, ts, `*${escape(deps.items.find(item => item.id === component)!.name)}*, picked by ${capital(label)}.`);
      return "started";
    }
    let value: Json | null;
    try { value = object(JSON.parse(String(action.value ?? ""))); } catch { value = null; }
    if (id === actions.merge || id === actions.check || id === actions.change) return await pressedResult(db, { id, value, ts, root, thread, account, label, tell }, deps);
    const { g: goal, p: plan } = value ?? {};
    if (typeof goal !== "string" || !uuid.test(goal) || typeof plan !== "string" || !sha.test(plan)) return "ignored";
    // The button has to be the one under the thread's current plan.
    if (thread.goal !== goal || thread.plan_goal !== goal || thread.plan_ts !== ts || thread.plan_sha256 !== plan) {
      if (thread.plan_ts !== ts) await change(deps, ts, replaced);
      await tell("That is an older version of the plan. Nothing was changed. Use the newest one in this thread.");
      return "stale";
    }
    const job = await jobOf(db, goal);
    if (!job || job.plan_sha256 !== plan) { await tell("The plan changed. Nothing was approved."); return "stale"; }
    if (id === actions.approve) {
      if (job.approved && ["awaiting_plan_approval", "running"].includes(job.state)) { await tell("It is already approved."); return "already"; }
      if (!planBlocks(job.plan, deps.items).whole) { await tell("This plan can only be approved in HQ."); return "refused"; }
      const input = { action: "approve_plan", goal, planSha256: plan };
      const answer = await founderControl(db, account, input);
      deps.tell(noticeFrom("founder", input, answer, account));
      await refreshPlan(db, goal, deps, deps.items);
      return "approved";
    }
    // Only what can still be stopped. A finished result is kept or discarded in HQ.
    if (!["awaiting_plan_approval", "running"].includes(job.state)) { await refreshPlan(db, goal, deps, deps.items); await tell("There is nothing left to cancel."); return "stale"; }
    await founderControl(db, account, { action: "cancel", goal });
    await refreshPlan(db, goal, deps, deps.items);
    await say(deps, root, "Cancelled by " + capital(label) + ".");
    return "cancelled";
  } catch (error) {
    if (!(error instanceof WorkerError)) { await tell("HQ couldn’t do that right now. Look at the job in HQ before trying again."); throw error; }
    await tell(errorText(error.code) + " Nothing was changed.");
    return "refused";
  }
}

type ResultPress = { id: string; value: Json | null; ts: string; root: string; thread: Row; account: string; label: string; tell: (text: string) => Promise<unknown> };
/** Merge, Check again or Change this. The button has to be under this job's own result message, as HQ keeps it. */
async function pressedResult(db: Pool, { id, value, ts, root, thread, account, label, tell }: ResultPress, deps: PlansDeps) {
  const { g: goal, n: number, h: head, m: main } = value ?? {};
  if (typeof goal !== "string" || !uuid.test(goal) || !Number.isSafeInteger(number)) return "ignored";
  const job = await jobOf(db, goal), own = job && (await byGoal(db, goal))?.note === thread.note;
  if (!own || thread.goal !== goal || messageOf(job) !== ts || jobDelivery(job)?.number !== number) {
    if (own && messageOf(job) === ts) await refreshResult(db, goal, deps, deps.items);
    await tell("That result was replaced by a newer one. Nothing was changed. Use the newest message in this thread.");
    return "stale";
  }
  if (id === actions.change) {
    if (!canChange(job)) { await refreshResult(db, goal, deps, deps.items); await tell("This result can’t be changed any more. Start a new task."); return "stale"; }
    if (thread.revision >= threadLimit.revisions) { await tell("HQ already changed this task as often as it can. Start a new one that says everything at once."); return "limit"; }
    await keep(db, goal, { asking: { by: account, at: new Date().toISOString() } });
    await say(deps, root, `${capital(label)} wants to change this. Reply here with what to change, in at most ${threadLimit.change} characters. HQ makes a new plan from it, and nothing runs before you approve that.`);
    return "asked";
  }
  try {
    await founderControl(db, account, id === actions.merge ? { action: "merge_pull_request", goal, number, head, main } : { action: "check_pull_request", goal });
  } catch (error) {
    if (!(error instanceof WorkerError)) throw error;
    await refreshResult(db, goal, deps, deps.items);
    await tell(errorText(error.code) + (error.code === "already_merging" ? "" : " Nothing was merged."));
    return error.code === "already_merging" ? "already" : error.code === "stale_merge" ? "stale" : "refused";
  }
  await refreshResult(db, goal, deps, deps.items);
  if (id === actions.merge) await say(deps, root, `${capital(label)} pressed Merge for pull request ${number}. The Mac checks it once more and merges it when its current work is done. HQ says here what happened.`);
  return id === actions.merge ? "merging" : "checking";
}

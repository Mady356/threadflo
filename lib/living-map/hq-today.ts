import type { WhatsAppAttention } from "@/lib/communication-pilot/attention-view";
import { accountFlags, daysUntil, formatMoney, minor, personName, type LogisticsView } from "./hq-logistics-view";
import { isChatNote, type NoteView, type NotesView } from "./hq-slack-notes-view";
import { cloudDevice, cloudName } from "./hq-cloud-view";
import { agentName, awaitsMac, formatDuration, isExhausted, isJudgeJob, isLeased, isStewardJob, jobPath, needsApproval, reasonText,
  isOnline, type WorkerDeviceView, type WorkerJobView } from "./hq-work";
import { jobDelivery } from "./hq-delivery";
import { jobShip, shipText } from "./hq-ship";
import type { VerdictSummary } from "./manifesto-verdict";

/**
 * Today (docs/architecture/hq-today.md): what waits on a founder and what runs now, worked out in the page from the
 * one founder API read the whole HQ already makes. Pure and safe in the browser. Only real data: every row comes from
 * a job, an event, a note, a Logistics entry, a setting or a verdict HQ holds. Nothing here starts or changes anything:
 * every action opens the place where a founder decides.
 */

export type ProgressView = { goal: string; text: string; at: string };
export type BuildersView = { goal: string; builders: string[] };
export type ExhaustedView = { goal: string; worker: string; provider: string | null; until: string | null; at: string };
export type TodayActivityView = { progress: ProgressView[]; builders: BuildersView[]; exhausted: ExhaustedView[] };
/** The part of Logistics that can need attention. */
export type LogisticsAttentionView = Pick<LogisticsView, "state" | "today" | "accounts" | "settings">;

export type AttentionKind = "stopped" | "tokens" | "stalled" | "plan" | "mac" | "question" | "whatsapp" | "renewal" | "owner_only" | "vault" | "setting" | "unfiled" | "stale";
export type AttentionItem = {
  key: string; kind: AttentionKind;
  /** warn: amber eyebrow and tile. accent: a founder's next step on a job. quiet: grey. */
  tone: "warn" | "accent" | "quiet";
  icon: string; eyebrow: string; title: string; detail: string;
  action: string;
  /** Where the action opens. Null when it opens in place (a Slack note: answer or attach). */
  href: string | null;
  /** The Slack note an inline action is about. */
  note?: string;
};

/** Order: stopped and stuck jobs, then plans and Mac confirmations, then Slack questions, then WhatsApp chats, then Logistics, then unfiled notes and stale ratings. */
export const attentionOrder: AttentionKind[] = ["stopped", "tokens", "stalled", "plan", "mac", "question", "whatsapp", "renewal", "owner_only", "vault", "setting", "unfiled", "stale"];
/** A job that failed is shown for three days: the queue has no way to close a failed job. */
export const stoppedWindowMs = 3 * 86_400_000;
/** A job whose Mac has been silent this long is stalled on Today. A shorter silence shows in Running now. */
export const stalledAfterMs = 30 * 60_000;
const leaseMs = 90_000;

export type TodayContext = {
  now: number;
  /** A map item's name. */
  itemName: (id: string) => string;
  /** The current manifesto revision of an item, to tell a stale verdict. */
  revisionOf: (id: string) => string | null | undefined;
  /** A job's title as the Work screens show it. */
  titleOf: (job: WorkerJobView) => string;
  /** "08:14", in the reader's time zone. */
  clock: (iso: string) => string;
  /** "19 Dec". */
  day: (iso: string) => string;
};
export const defaultContext = (now = Date.now()): TodayContext => ({
  now, itemName: id => id, revisionOf: () => undefined, titleOf: job => job.title || "Job " + job.goal.slice(0, 8),
  clock: iso => new Date(iso).toISOString().slice(11, 16), day: iso => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }),
});

export type TodayData = {
  jobs: WorkerJobView[]; devices: WorkerDeviceView[]; activity?: TodayActivityView | null; notes?: NotesView | null;
  logistics?: LogisticsAttentionView | null; whatsapp?: WhatsAppAttention[] | null; verdicts?: Pick<VerdictSummary, "component" | "manifestoRevision" | "goal" | "at" | "overall">[] | null;
};

const macOf = (devices: Pick<WorkerDeviceView, "id" | "name">[], id: string | null | undefined, fallback?: string | null) =>
  id === cloudDevice ? cloudName : devices.find(device => device.id === id)?.name ?? fallback ?? "a Mac";
const minutes = (ms: number) => formatDuration(Math.max(0, ms) / 1000);
const relative = (iso: string | null, now: number) => iso ? minutes(now - Date.parse(iso)) + " ago" : "";
/** The item a job is about, when HQ knows it: a judge job's item. */
const jobItem = (job: WorkerJobView, ctx: TodayContext) => job.assess?.component ? ctx.itemName(job.assess.component) : null;
const eyebrow = (kind: string, item: string | null) => item ? kind + " · " + item : kind;
/** When a Mac was last heard about a job: a lease is renewed by every heartbeat and lasts 90 seconds. */
export function lastHeard(job: Pick<WorkerJobView, "state" | "stalledAt" | "leaseExpiresAt">) {
  const at = job.state === "stalled" ? job.stalledAt : job.leaseExpiresAt;
  return at ? new Date(Date.parse(at) - leaseMs).toISOString() : null;
}
/** Stalled on Today: the Mac lost the job and has said nothing for 30 minutes or more. */
export const isStalledLong = (job: Pick<WorkerJobView, "state" | "stalledAt" | "leaseExpiresAt">, now: number) => {
  const heard = lastHeard(job);
  return job.state === "stalled" && Boolean(heard) && now - Date.parse(heard!) >= stalledAfterMs;
};
/** A subscription is out of tokens until its reset time, or for a day when the Mac did not say. */
const stillExhausted = (event: ExhaustedView, now: number) => event.until ? Date.parse(event.until) > now : now - Date.parse(event.at) < 86_400_000;

/** Everything waiting on a founder, most urgent first. `todayParts` says which page shows and counts each row. */
export function attentionItems(data: TodayData, ctx: TodayContext = defaultContext()): AttentionItem[] {
  const { now } = ctx;
  const items: (AttentionItem & { rank: number })[] = [];
  const push = (item: AttentionItem, rank = 0) => items.push({ ...item, rank });
  const jobs = data.jobs;
  const exhausted = (data.activity?.exhausted ?? []).filter(event => stillExhausted(event, now) && jobs.some(job => job.goal === event.goal));

  // Subscriptions out of tokens: one row per Mac and agent, with the jobs that stopped for it.
  const tokens = new Map<string, ExhaustedView[]>();
  for (const event of exhausted) tokens.set(event.worker + ":" + (event.provider ?? ""), [...(tokens.get(event.worker + ":" + (event.provider ?? "")) ?? []), event]);
  const outOfTokens = new Set(exhausted.map(event => event.goal));
  for (const [key, events] of tokens) {
    const [first] = events;
    const mac = macOf(data.devices, first.worker);
    const cloud = first.provider === "cloud";
    const agent = first.provider ? agentName(first.provider) : "an agent";
    const free = data.devices.filter(device => device.id !== first.worker && isOnline(device, now) && !jobs.some(job => job.worker === device.id && isLeased(job)));
    const stopped = new Set(events.map(event => event.goal)).size;
    push({ key: "tokens:" + key, kind: "tokens", tone: "warn", icon: "wallet", eyebrow: cloud ? "Cloud free tier" : "Subscription · " + agent,
      title: cloud ? mac + " reached the cloud free-tier limit" + (first.until ? " until " + ctx.clock(first.until) : "")
        : mac + " is out of " + agent + " tokens" + (first.until ? " until " + ctx.clock(first.until) : ""),
      detail: [stopped === 1 ? "1 job stopped" : stopped + " jobs stopped", free.length ? free[0].name + " is free" : ""].filter(Boolean).join(" · "),
      action: "Open job", href: jobPath(first.goal) }, -Date.parse(first.at));
  }

  for (const job of jobs) {
    const title = ctx.titleOf(job);
    const item = jobItem(job, ctx);
    const href = jobPath(job.goal);
    // HQ's own jobs (hq-improve.md) are told in their own section on Work. Only a plan HQ may not approve itself waits here.
    if (job.own && !needsApproval(job)) continue;
    if (job.state === "failed" && now - Date.parse(job.updatedAt) < stoppedWindowMs && !(isExhausted(job.reason) && outOfTokens.has(job.goal))) {
      push({ key: "stopped:" + job.goal, kind: "stopped", tone: "warn", icon: "triangle-alert", eyebrow: eyebrow("Job stopped", item), title: title + " stopped",
        detail: [reasonText(job.reason).replace(/^./, letter => letter.toUpperCase()), job.worker ? macOf(data.devices, job.worker) : "", ctx.clock(job.updatedAt)].filter(Boolean).join(" · "),
        action: "Open job", href }, Date.parse(job.updatedAt));
    } else if (job.state === "paused") {
      push({ key: "stopped:" + job.goal, kind: "stopped", tone: "warn", icon: "triangle-alert", eyebrow: eyebrow("Job paused", item), title: title + " is paused",
        detail: "Paused " + relative(job.updatedAt, now) + " · resume or cancel it", action: "Open job", href }, Date.parse(job.updatedAt));
    } else if (isStalledLong(job, now)) {
      const heard = lastHeard(job)!;
      push({ key: "stalled:" + job.goal, kind: "stalled", tone: "warn", icon: "clock-3", eyebrow: eyebrow("Job stalled", item),
        title: title + " has not moved for " + minutes(now - Date.parse(heard)),
        detail: [macOf(data.devices, job.worker, job.proposedByName), "last heard " + ctx.clock(heard)].join(" · "), action: "Release", href }, Date.parse(heard));
    } else if (needsApproval(job)) {
      push({ key: "plan:" + job.goal, kind: "plan", tone: "accent", icon: "clipboard-list", eyebrow: eyebrow(job.own ? "HQ’s own plan to approve" : "Plan to approve", item), title,
        detail: ["Planned on " + macOf(data.devices, job.proposedBy, job.proposedByName), relative(job.updatedAt, now)].filter(Boolean).join(" · "),
        action: "Approve plan", href }, Date.parse(job.updatedAt));
    } else if (awaitsMac(job)) {
      const target = job.worker ? macOf(data.devices, job.worker) : job.anyDevice ? "any Mac" : macOf(data.devices, job.proposedBy, job.proposedByName);
      push({ key: "mac:" + job.goal, kind: "mac", tone: "accent", icon: "laptop", eyebrow: eyebrow("Waiting on a Mac", item), title,
        detail: ["Approved in HQ " + relative(job.approvedAt, now), job.small ? "a small job: starts by itself on " + target + " if that is allowed there, else confirm it there" : "confirm on " + target + " to start"].filter(text => !/^Approved in HQ $/.test(text)).join(" · "),
        action: "Open job", href }, Date.parse(job.approvedAt ?? job.updatedAt));
    }
  }

  // Slack: open questions wherever they are filed, then open notes HQ could not file. Decisions are not waiting on anyone.
  const notes = data.notes?.state === "ready" ? data.notes.notes : [];
  for (const note of notes) {
    const by = note.author ? personName(note.author) : "a founder";
    const chat = isChatNote(note);
    if (note.kind === "question" && note.status === "open") {
      push({ key: "question:" + note.id, kind: "question", tone: "warn", icon: "circle-help",
        eyebrow: (chat ? "Question from a chat" : "Question from Slack") + (note.component ? " · " + ctx.itemName(note.component) : ""), title: note.summary,
        detail: "Asked by " + by + " · " + ctx.day(note.at) + " · no answer yet", action: "Answer", href: null, note: note.id }, Date.parse(note.at));
    } else if (!note.component && note.status === "open" && note.kind !== "decision") {
      push({ key: "unfiled:" + note.id, kind: "unfiled", tone: "quiet", icon: "inbox", eyebrow: chat ? "Unfiled note from a chat" : "Unfiled Slack note", title: note.summary,
        detail: (note.kind === "todo" ? "To-do" : "Job draft") + " from " + by + (chat ? " · no map item chosen yet" : " · HQ could not match it to an item"), action: "Attach", href: null, note: note.id }, Date.parse(note.at));
    }
  }

  // WhatsApp on a founder's own number: a stopped connection first, then replies (oldest wait first), then follow-ups. Only accounts this founder may see.
  for (const row of data.whatsapp ?? []) {
    if (row.kind === "offline") {
      push({ key: "whatsapp:offline:" + row.account, kind: "whatsapp", tone: "warn", icon: "triangle-alert", eyebrow: "WhatsApp · " + row.account,
        title: "WhatsApp has stopped updating", detail: row.contact, action: "Open chats", href: "/internal/communication-pilot" }, -1);
      continue;
    }
    const reply = row.kind === "reply";
    push({ key: "whatsapp:" + row.kind + ":" + row.account + ":" + row.contact + ":" + row.since, kind: "whatsapp", tone: reply ? "warn" : "accent",
      icon: reply ? "message-circle" : "clock-3", eyebrow: "WhatsApp · " + row.account,
      title: (reply ? row.group ? "Reply in " : "Reply to " : row.group ? "Follow up in " : "Follow up with ") + row.contact,
      detail: reply ? (row.group ? "Someone asked you " + row.waited + " ago" : "Their message has waited " + row.waited) + (row.mine ? "" : " · not your number") : "No answer for " + row.waited + (row.mine ? "" : " · not your number"),
      action: "Open chats", href: "/internal/communication-pilot" }, (reply ? 0 : 1e15) + Date.parse(row.since));
  }
  // Logistics: worked out by HQ from what the founders entered and from this HQ's own settings.
  const logistics = data.logistics;
  if (logistics?.state === "ready") {
    for (const account of logistics.accounts) {
      for (const flag of accountFlags(account, logistics.today)) {
        if (flag === "renewal_soon") {
          const days = daysUntil(account.renewsOn!, logistics.today);
          const cost = account.costAmount && account.costCurrency ? " · " + formatMoney(minor(account.costAmount), account.costCurrency) : "";
          const date = ctx.day(account.renewsOn! + "T00:00:00Z");
          push({ key: "renewal:" + account.id, kind: "renewal", tone: "warn", icon: "calendar", eyebrow: "Logistics · " + (days < 0 ? "Renewal overdue" : "Renewal soon"),
            title: account.service + (days < 0 ? " was due to renew on " : " renews on ") + date + cost,
            detail: [account.plan, account.payer ? (account.payer === "shared" ? "Shared" : personName(account.payer) + " pays") : ""].filter(Boolean).join(" · ") || "Check the card and auto-renew",
            action: "Renew", href: "/internal/control-room/map?area=logistics#logistics-money" }, days);
        } else if (flag === "owner_only") {
          push({ key: "owner:" + account.id, kind: "owner_only", tone: "warn", icon: "users", eyebrow: "Logistics · One person can sign in",
            title: "Only " + personName(account.owner) + " can sign in to " + account.service, detail: "Share the vault item so either of you can get in",
            action: "Share access", href: "/internal/control-room/map?area=logistics#logistics-accounts" });
        } else {
          push({ key: "vault:" + account.id, kind: "vault", tone: "warn", icon: "key-round", eyebrow: "Logistics · Missing from vault",
            title: account.service + " has no vault link in HQ", detail: "Add where its login lives: a vault item's name or a link",
            action: "Add link", href: "/internal/control-room/map?area=logistics#logistics-accounts" });
        }
      }
    }
  }
  for (const setting of logistics?.settings ?? []) {
    if (setting.status !== "missing") continue;
    push({ key: "setting:" + setting.name, kind: "setting", tone: "quiet", icon: "settings", eyebrow: "Logistics · HQ setting · " + setting.group,
      title: setting.name + (setting.malformed ? " is not in the shape HQ expects" : " is missing on this HQ"),
      detail: "HQ checked its own settings · names only, never values", action: "Open settings", href: "/internal/control-room/map?area=logistics#logistics-settings" });
  }

  // Agent verdicts judged against a manifesto that has changed since.
  for (const verdict of data.verdicts ?? []) {
    const current = ctx.revisionOf(verdict.component);
    if (!current || verdict.manifestoRevision === current) continue;
    const name = ctx.itemName(verdict.component);
    push({ key: "stale:" + verdict.component, kind: "stale", tone: "quiet", icon: "flag", eyebrow: "Rating out of date · " + name,
      title: name + "’s agent verdict is out of date", detail: "Judged " + ctx.day(verdict.at) + " · its manifesto changed since",
      action: "Re-rate", href: "/internal/control-room/map?component=" + encodeURIComponent(verdict.component) + "&explore=1" }, Date.parse(verdict.at));
  }

  return items.sort((a, b) => attentionOrder.indexOf(a.kind) - attentionOrder.indexOf(b.kind) || a.rank - b.rank || a.key.localeCompare(b.key))
    .map(({ rank: _rank, ...item }) => item);
}

/**
 * Where each row lives since Today v4 (Figma frame 119). Today shows only what waits on a founder before work can go on.
 * Stopped jobs and spent subscriptions are on Work, with the rest of the active work. WhatsApp chats to answer are on
 * Sales, under its WhatsApp tab (frame 120). Logistics rows are counted on the Logistics tab. Unfiled notes and
 * out-of-date ratings are not on Today: a to-do note is already on a to-do list, a job draft is on Work, and a rating
 * is on its item.
 */
export const waitingKinds: AttentionKind[] = ["stalled", "plan", "question"];
export const salesKinds: AttentionKind[] = ["whatsapp"];
export const logisticsKinds: AttentionKind[] = ["renewal", "owner_only", "vault", "setting"];
export function todayParts(items: AttentionItem[]) {
  const of = (...kinds: AttentionKind[]) => items.filter(item => kinds.includes(item.kind));
  return { waiting: of(...waitingKinds), stopped: of("stopped"), tokens: of("tokens"), sales: of(...salesKinds), logistics: of(...logisticsKinds) };
}
const partsOf = (data: TodayData | null | undefined, revisionOf: TodayContext["revisionOf"], now: number) =>
  todayParts(data ? attentionItems(data, { ...defaultContext(now), revisionOf }) : []);
/** The number beside Today and in the tab title: what waits on a founder. */
export const attentionCount = (data: TodayData | null | undefined, revisionOf: TodayContext["revisionOf"], now = Date.now()) => partsOf(data, revisionOf, now).waiting.length;
/** The number beside Sales: WhatsApp chats that wait for a reply or a follow-up. */
export const salesCount = (data: TodayData | null | undefined, now = Date.now()) => partsOf(data, () => undefined, now).sales.length;
/** The number beside Logistics: renewals, accounts and settings to look at. */
export const logisticsCount = (data: TodayData | null | undefined, now = Date.now()) => partsOf(data, () => undefined, now).logistics.length;

/** "1 thing", "3 things". */
export const thingCount = (count: number) => count === 1 ? "1 thing waits for you" : count + " things wait for you";

// ------------------------------------------------------------------ Running now

export type RunningCard = {
  goal: string; title: string; eyebrow: string;
  tag: string; tone: "accent" | "warn" | "ok" | "neutral";
  icon: string;
  /** Plan · Build · Review · Done: how far the job is (0–3), for a job that builds. Null for a read-only job. */
  phase: number | null;
  /** How far a read-only job is, when the Mac said "n of m". */
  fraction: number | null;
  line: string;
  /** "26 min", or "waiting 12 min" for a job that has not started. */
  elapsed: string;
  mac: string;
  agent: string | null;
  readOnly: boolean;
};
const counted = /(\d+)\s*(?:\/|of)\s*(\d+)/;
/** "Task 2 of 3" from the Mac's progress line "V5 · 1/1 · 1/3 done" (one of three tasks done, so the second runs). */
export function taskFromProgress(text: string | null | undefined) {
  if (!text) return null;
  const all = [...text.matchAll(new RegExp(counted, "g"))];
  const last = all.at(-1);
  if (!last) return null;
  const done = Number(last[1]), total = Number(last[2]);
  if (!(total > 0) || done > total) return null;
  return { task: /done/i.test(text) ? Math.min(done + 1, total) : Math.max(done, 1), total, fraction: done / total };
}

/** What a progress line says besides its counters: "V5 · 1/1 · 1/3 done" says nothing more. */
const progressWords = (text: string | null) => (text ?? "").replace(/\bV\d+\b|\d+\s*(?:\/|of)\s*\d+|\bdone\b/gi, "").replace(/^[\s·:,-]+|[\s·:,-]+$/g, "").replace(/(?:\s*·\s*)+/g, " · ");

/** The step a job on a Mac is at, in the founders' words. */
export function runningStep(job: WorkerJobView, progress: string | null, builders: string[], devices: WorkerDeviceView[], now: number,
  clock: (iso: string) => string = iso => new Date(iso).toISOString().slice(11, 16)) {
  const judge = isJudgeJob(job), steward = isStewardJob(job);
  const mac = macOf(devices, job.worker, job.proposedByName);
  const since = (iso: string | null | undefined) => iso ? minutes(now - Date.parse(iso)) : "";
  const parsed = taskFromProgress(progress);
  const agent = (index: number) => { const name = builders[index] ?? builders[0]; return name ? agentName(name) : null; };
  if (job.state === "claimed" || job.state === "discovery") {
    return { tag: "Planning", tone: "accent" as const, phase: 0, fraction: null, line: progress ? "Writing the plan · " + progress : "Writing the plan",
      elapsed: since(job.updatedAt), agent: null };
  }
  if (job.state === "awaiting_plan_approval") {
    const target = job.worker ? mac : job.anyDevice ? "any Mac" : macOf(devices, job.proposedBy, job.proposedByName);
    return { tag: "Confirm on Mac", tone: "warn" as const, phase: judge || steward ? null : 1, fraction: null,
      line: job.small ? "Approved. Waiting for " + target + " to start it, or to ask someone there." : "Approved in HQ. Waiting for someone to confirm it on " + target + ".", elapsed: "waiting " + since(job.approvedAt ?? job.updatedAt), agent: agent(0) };
  }
  if (job.state === "stalled") {
    const heard = lastHeard(job);
    return { tag: "Not heard from", tone: "warn" as const, phase: judge || steward ? null : 1, fraction: null,
      line: "The Mac has been silent since " + (heard ? clock(heard) : "a while") + ". It may pick the job up again.",
      elapsed: since(heard), agent: null };
  }
  if (job.state === "candidate_ready") {
    const ship = jobShip(job);
    if (ship) return { tag: "Pull request", tone: "ok" as const, phase: 3, fraction: null, line: ship.state === "merged" ? "Looking whether HQ is live with the merge" : shipText(ship).label + " · pull request " + ship.number, elapsed: since(job.updatedAt), agent: null };
    if (jobDelivery(job)) return { tag: "Finishing", tone: "ok" as const, phase: 3, fraction: null, line: "Opening a draft pull request on GitHub", elapsed: since(job.updatedAt), agent: null };
    return { tag: "Finishing", tone: "ok" as const, phase: judge || steward ? null : 3, fraction: judge || steward ? 1 : null,
      line: judge ? "Writing up the verdict · read-only" : steward ? "Writing up the report · read-only" : "Recording the result", elapsed: since(job.macApprovedAt ?? job.updatedAt), agent: null };
  }
  // Running.
  const elapsed = since(job.macApprovedAt ?? job.updatedAt);
  if (judge) return { tag: "Reading", tone: "ok" as const, phase: null, fraction: parsed?.fraction ?? null,
    line: (progress ?? "Reading the changes against the manifesto") + " · read-only, changes nothing", elapsed, agent: agent(0) ? "Judge · " + agent(0) : "Judge" };
  if (steward) return { tag: "Checking", tone: "neutral" as const, phase: null, fraction: parsed?.fraction ?? null,
    line: (progress ?? "Running the check") + " · read-only", elapsed, agent: "Check" };
  if (progress && /review/i.test(progress)) return { tag: "Reviewing", tone: "accent" as const, phase: 2, fraction: null,
    line: progress, elapsed, agent: agent(parsed ? parsed.task - 1 : 0) };
  return { tag: "Building", tone: "accent" as const, phase: 1, fraction: null,
    line: parsed ? "Task " + parsed.task + " of " + parsed.total + (progressWords(progress) ? " · " + progressWords(progress) : "") : progress ?? "Building the approved plan",
    elapsed, agent: agent(parsed ? parsed.task - 1 : 0) };
}

/** Jobs on a Mac now, and approved plans waiting for a Mac, newest first. A finished job leaves. */
export function runningCards(data: TodayData, ctx: TodayContext = defaultContext()): RunningCard[] {
  const progress = new Map((data.activity?.progress ?? []).map(row => [row.goal, row.text]));
  const builders = new Map((data.activity?.builders ?? []).map(row => [row.goal, row.builders]));
  return data.jobs.filter(job => isLeased(job) || awaitsMac(job) || (job.state === "stalled" && !isStalledLong(job, ctx.now)))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .map(job => {
      const step = runningStep(job, progress.get(job.goal) ?? null, builders.get(job.goal) ?? [], data.devices, ctx.now, ctx.clock);
      const judge = isJudgeJob(job), steward = isStewardJob(job);
      const item = jobItem(job, ctx);
      return { goal: job.goal, title: ctx.titleOf(job), ...step, ...(job.own && { line: "Started by HQ itself · " + step.line }),
        eyebrow: judge ? "Rating check" + (item ? " · " + item : "") : steward ? "Read-only check" : item ?? "HQ job",
        icon: step.tone === "warn" ? "laptop" : judge ? "scan-eye" : steward ? "search-check" : "repeat-2",
        mac: job.worker || !awaitsMac(job) ? macOf(data.devices, job.worker, job.proposedByName) : macOf(data.devices, job.proposedBy, job.proposedByName),
        readOnly: judge || steward };
    });
}

export type MacRow = { id: string; name: string; state: "busy" | "free" | "offline"; detail: string };
/** Finished jobs whose draft pull request waits for a founder: the newest three of the last seven days. */
export function reviewCards(data: TodayData, ctx: TodayContext = defaultContext()): RunningCard[] {
  return data.jobs.filter(job => job.state === "awaiting_delivery" && !isJudgeJob(job) && !isStewardJob(job) && ctx.now - Date.parse(job.updatedAt) < 7 * 86_400_000
      && jobDelivery(job)?.state === "opened" && !["merged", "closed", "replaced"].includes(jobShip(job)?.state ?? "")
      // HQ merges its own small ones. Only what it left to a founder waits for one.
      && (!job.own || (jobShip(job)?.state === "ready" && jobShip(job)?.own?.state === "leave")))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 3)
    .map(job => ({ goal: job.goal, title: ctx.titleOf(job), eyebrow: jobItem(job, ctx) ?? "HQ job", tag: "Ready to review", tone: "ok" as const, icon: "git-pull-request",
      phase: null, fraction: null, line: "Draft pull request " + jobDelivery(job)!.number, elapsed: ctx.day(job.updatedAt), mac: macOf(data.devices, job.worker, job.proposedByName), agent: null, readOnly: false }));
}

/** "Mady’s Mac is busy · Advik’s Mac is free": the Macs in one line. */
export const macLine = (rows: MacRow[]) => rows.map(row => row.name + " is " + row.state).join(" · ");

/** Enrolled Macs for the strip under Running now: busy with how many jobs, free, or offline since when. */
export function macRows(devices: WorkerDeviceView[], jobs: WorkerJobView[], now: number): MacRow[] {
  return devices.filter(device => !device.revokedAt).map(device => {
    const held = jobs.filter(job => job.worker === device.id && isLeased(job));
    const waiting = jobs.filter(job => !job.worker && awaitsMac(job) && !job.anyDevice && job.proposedBy === device.id).length;
    if (!isOnline(device, now)) return { id: device.id, name: device.name, state: "offline" as const,
      detail: device.lastSeenAt ? "Last seen " + relative(device.lastSeenAt, now).replace(/^(\d+) h (\d+) min ago$/, "$1 h ago") : "Not seen yet" };
    const parts = [held.length === 1 ? "1 job" : held.length > 1 ? held.length + " jobs running" : "", waiting ? waiting + " waiting to start" : ""].filter(Boolean);
    return { id: device.id, name: device.name, state: held.length ? "busy" as const : "free" as const,
      detail: "Online · " + (parts.length ? parts.join(" · ") : "seen " + (relative(device.lastSeenAt, now) || "just now").replace(/^under 1 min ago$/, "just now")) };
  });
}

/** "2 jobs · 1 check": what Running now holds. */
export function runningCount(cards: Pick<RunningCard, "readOnly">[]) {
  const checks = cards.filter(card => card.readOnly).length, jobs = cards.length - checks;
  return [jobs ? (jobs === 1 ? "1 job" : jobs + " jobs") : "", checks ? (checks === 1 ? "1 check" : checks + " checks") : ""].filter(Boolean).join(" · ");
}

/** Recent decisions sent from Slack or a chat: the last fourteen days, newest first. */
export const recentDecisions = (notes: NoteView[], now = Date.now()) => notes.filter(note => note.kind === "decision" && now - Date.parse(note.at) < 14 * 86_400_000)
  .sort((a, b) => b.at.localeCompare(a.at));

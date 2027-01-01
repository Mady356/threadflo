import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { NextRequest } from "next/server";
import { attentionCount, attentionItems, attentionOrder, defaultContext, isStalledLong, logisticsCount, macLine, macRows, recentDecisions, reviewCards, runningCards, runningCount, salesCount, todayParts,
  runningStep, taskFromProgress, type TodayData } from "../lib/living-map/hq-today";
import { addDays, dueChoices, dueText, editedBy, founderLabelFor, isOverdue, listCount, mainChange, positionBetween, readTodoEdit, readTodosView,
  sourceText, TodoError, todoChangesSince, todoLists, todoProblem, todoSecretMessage, todoText, type TodoView, type TodosView } from "../lib/living-map/hq-todos-view";
import { secretMessage, type AccountView } from "../lib/living-map/hq-logistics-view";
import { settingsStatus } from "../lib/living-map/hq-logistics-settings";
import type { NoteView } from "../lib/living-map/hq-slack-notes-view";
import type { WorkerDeviceView, WorkerJobView } from "../lib/living-map/hq-work";
import type { WhatsAppAttention } from "../lib/communication-pilot/attention-view";
import { GET, POST } from "../app/api/internal/hq-worker/founder/route";

const now = Date.parse("2026-12-21T10:00:00Z");
const iso = (minutesAgo: number) => new Date(now - minutesAgo * 60_000).toISOString();
const digest = (letter: string) => letter.repeat(64);
const madysMac = randomUUID(), adviksMac = randomUUID();
const devices: WorkerDeviceView[] = [
  { id: madysMac, name: "Mady’s Mac", enrolledAt: iso(9000), lastSeenAt: iso(1), revokedAt: null },
  { id: adviksMac, name: "Advik’s Mac", enrolledAt: iso(9000), lastSeenAt: iso(0.5), revokedAt: null },
];
function job(over: Partial<WorkerJobView>): WorkerJobView {
  return { goal: randomUUID(), state: "queued", parked: false, control: null, fence: 1, worker: null, leaseExpiresAt: null, stalledAt: null, plan: null,
    planSha256: null, approvedPlanSha256: null, approvedBy: null, approvedAt: null, proposedBy: null, proposedByName: null, anyDevice: false,
    macApproved: false, macApprovedBy: null, macApprovedAt: null, candidate: null, reason: null, queuedBy: randomUUID(), queuedAt: iso(120),
    updatedAt: iso(60), title: "A job", kind: "handoff", ...over };
}
function note(over: Partial<NoteView>): NoteView {
  return { id: randomUUID(), kind: "todo", source: "command", summary: "A note", detail: null, component: null, owner: null, due: null, confidence: "high",
    understood: "model", withheld: false, status: "open", queuedGoal: null, permalink: null, author: "mady", at: iso(600), editedAt: null, ...over };
}
const account = (over: Record<string, unknown>) => ({ id: randomUUID(), service: "Vercel", purpose: null, owner: "mady", sharedWith: ["advik"],
  loginWhere: "1Password · Threadflo vault", twoFactor: null, plan: null, costAmount: null, costCurrency: null, costCadence: null, payer: null,
  renewsOn: null, notes: null, updatedAt: iso(1000), updatedBy: randomUUID(), ...over }) as AccountView;

/** One of every kind of attention item, in a deliberately shuffled order. */
function everything(): TodayData {
  const failed = job({ state: "failed", reason: "run_failed", worker: adviksMac, title: "Tally export for November", updatedAt: iso(30) });
  const exhaustedJob = job({ state: "failed", reason: "provider_exhausted", worker: madysMac, title: "Out of tokens job", updatedAt: iso(20) });
  const plan = job({ state: "awaiting_plan_approval", parked: true, planSha256: digest("a"), proposedBy: madysMac, title: "Recover a purchase after a lost reply" });
  const mac = job({ state: "awaiting_plan_approval", parked: true, planSha256: digest("b"), approvedPlanSha256: digest("b"), approvedAt: iso(12),
    proposedBy: adviksMac, title: "Send returned pieces to a returns shelf" });
  const stalled = job({ state: "stalled", stalledAt: iso(40), worker: adviksMac, title: "Checking repeated stock lookups" });
  const verdictItem = "module:purchase";
  return {
    devices,
    jobs: [plan, stalled, mac, failed, exhaustedJob],
    activity: { progress: [], builders: [], exhausted: [{ goal: exhaustedJob.goal, worker: madysMac, provider: "claude", until: new Date(now + 3 * 3600_000).toISOString(), at: iso(20) }] },
    notes: { state: "ready", founders: ["mady", "advik"], notes: [
      note({ kind: "question", summary: "Do karigars need to see the GST amount on job cards?", component: "module:production" }),
      note({ kind: "todo", summary: "Get WhatsApp Business API quotes from two providers", author: "advik" }),
      note({ kind: "decision", summary: "Drop the Shopify sync for now", component: "workflow:purchase.receive", at: iso(60) }),
      note({ kind: "todo", summary: "Filed and open: not unfiled", component: "module:purchase" }),
      note({ kind: "question", summary: "Answered: not waiting", status: "answered" }),
    ] },
    logistics: { state: "ready", today: "2026-12-21", settings: settingsStatus({}).filter(setting => setting.name === "THREADFLO_HQ_WORKER_TOKEN_SECRET"),
      accounts: [account({ service: "GoDaddy · threadflo.in", renewsOn: "2027-01-06", costAmount: "1099.00", costCurrency: "INR", costCadence: "year", payer: "mady" }),
        account({ service: "Supabase · merchant", owner: "advik", sharedWith: [] }), account({ service: "Razorpay", loginWhere: null }),
        account({ service: "Old domain", renewsOn: "2026-12-01" })] },
    verdicts: [{ component: verdictItem, manifestoRevision: digest("1"), goal: randomUUID(), at: iso(5000), overall: "not_yet" }],
  };
}
const ctx = { ...defaultContext(now), revisionOf: (id: string) => id === "module:purchase" ? digest("2") : undefined };

test("every kind of row has one action and a home: Today shows what waits on a founder, and Logistics counts its own", () => {
  const items = attentionItems(everything(), ctx);
  assert.deepEqual(items.map(item => item.kind), ["stopped", "tokens", "stalled", "plan", "mac", "question", "renewal", "renewal", "owner_only", "vault",
    "setting", "unfiled", "stale"]);
  // The kinds follow the documented order; within one, the more urgent first (the overdue renewal before the coming one).
  assert.deepEqual([...new Set(items.map(item => item.kind))], attentionOrder.filter(kind => items.some(item => item.kind === kind)));
  const renewals = items.filter(item => item.kind === "renewal");
  assert.match(renewals[0].eyebrow, /Renewal overdue/);
  assert.equal(renewals[1].title, "GoDaddy · threadflo.in renews on 6 Jan · ₹1,099");
  assert.equal(renewals[1].detail, "Mady pays");
  // One action each, and every one opens a place, except the two Slack ones, which open the note in place.
  const actions = Object.fromEntries(items.map(item => [item.kind, item.action]));
  assert.deepEqual(actions, { stopped: "Open job", tokens: "Open job", stalled: "Release", plan: "Approve plan", mac: "Open job", question: "Answer",
    renewal: "Renew", owner_only: "Share access", vault: "Add link", setting: "Open settings", unfiled: "Attach", stale: "Re-rate" });
  for (const item of items) assert.equal(item.href === null, item.kind === "question" || item.kind === "unfiled", item.kind);
  assert.ok(items.filter(item => item.href?.startsWith("/internal/control-room/map?area=work&job=")).length === 5);
  // A job that stopped for tokens is one "out of tokens" row, not also a stopped job.
  assert.equal(items.filter(item => item.kind === "stopped").length, 1);
  assert.equal(items.find(item => item.kind === "tokens")!.title, "Mady’s Mac is out of Claude Code tokens until " + ctx.clock(new Date(now + 3 * 3600_000).toISOString()));
  assert.match(items.find(item => item.kind === "tokens")!.detail, /^1 job stopped · Advik’s Mac is free$/);
  assert.equal(items.find(item => item.kind === "stalled")!.title, "Checking repeated stock lookups has not moved for 42 min");
  assert.equal(items.find(item => item.kind === "mac")!.detail, "Approved in HQ 12 min ago · confirm on Advik’s Mac to start");
  assert.equal(items.find(item => item.kind === "owner_only")!.title, "Only Advik can sign in to Supabase · merchant");
  assert.equal(items.find(item => item.kind === "setting")!.title, "THREADFLO_HQ_WORKER_TOKEN_SECRET is missing on this HQ");
  assert.equal(items.find(item => item.kind === "stale")!.action, "Re-rate");
  // Nothing about a secret's value: a setting is named, never shown.
  assert.doesNotMatch(JSON.stringify(items), /[0-9a-f]{32}/);
  // Only what waits on a founder is on top of Today and in the count beside it. Stopped jobs and spent subscriptions are on
  // Work, Logistics counts its own rows, and unfiled notes and out-of-date ratings are not on Today.
  const parts = todayParts(items);
  assert.deepEqual(parts.waiting.map(item => item.kind), ["stalled", "plan", "question"]);
  assert.deepEqual([parts.stopped.length, parts.tokens.length, parts.logistics.map(item => item.kind)], [1, 1, ["renewal", "renewal", "owner_only", "vault", "setting"]]);
  assert.equal(attentionCount(everything(), ctx.revisionOf, now), 3);
  assert.equal(logisticsCount(everything(), now), 5);
  assert.equal(logisticsCount(null, now), 0);
  assert.equal(attentionCount(null, ctx.revisionOf, now), 0);
});

test("WhatsApp chats that wait are shown and counted on Sales, never on Today", () => {
  const chat = (over: Partial<WhatsAppAttention>): WhatsAppAttention => ({ account: "Advik outreach", mine: false, contact: "Kavya", kind: "reply", waited: "2 days", since: iso(2 * 24 * 60), ...over });
  const data = { ...everything(), whatsapp: [chat({ kind: "follow_up", contact: "Rohan", waited: "4 days", since: iso(4 * 24 * 60) }), chat({}),
    chat({ contact: "Jaipur team", group: true, mine: true, waited: "3 days", since: iso(3 * 24 * 60) }), chat({ kind: "offline", contact: "Last heard from yesterday", waited: "", since: iso(24 * 60) })] };
  const parts = todayParts(attentionItems(data, ctx));
  // A connection that has stopped comes first, then replies with the oldest wait first, then follow-ups.
  assert.deepEqual(parts.sales.map(item => item.title), ["WhatsApp has stopped updating", "Reply in Jaipur team", "Reply to Kavya", "Follow up with Rohan"]);
  assert.match(parts.sales[2].detail, /not your number$/);
  assert.equal(salesCount(data, now), 4);
  // Today shows and counts exactly what it does without them, and so does Logistics.
  assert.deepEqual(parts.waiting.map(item => item.kind), ["stalled", "plan", "question"]);
  assert.equal(attentionCount(data, ctx.revisionOf, now), attentionCount(everything(), ctx.revisionOf, now));
  assert.equal(logisticsCount(data, now), 5);
  assert.equal(salesCount(everything(), now), 0);
  assert.equal(salesCount(null, now), 0);
});

test("attention clears itself: an old failure, a reset subscription, Logistics not set up and a current verdict show nothing", () => {
  const data = everything();
  data.jobs = data.jobs.map(item => item.state === "failed" ? { ...item, updatedAt: iso(4 * 24 * 60) } : item);
  data.activity!.exhausted = data.activity!.exhausted.map(event => ({ ...event, until: iso(5) }));
  data.logistics = { ...data.logistics!, state: "unstored", settings: [] };
  data.verdicts = data.verdicts!.map(verdict => ({ ...verdict, manifestoRevision: digest("2") }));
  data.notes = { state: "unstored", founders: [], notes: [] };
  assert.deepEqual(attentionItems(data, ctx).map(item => item.kind), ["stalled", "plan", "mac"]);
  // A paused job waits on a founder to resume or cancel it.
  const paused = job({ state: "paused", title: "Paused job" });
  assert.equal(attentionItems({ devices, jobs: [paused] }, ctx)[0].title, "Paused job is paused");
  // A job some founder cannot read never reaches the list: the server leaves it out, and its events with it.
  assert.deepEqual(attentionItems({ devices, jobs: [], activity: everything().activity }, ctx), []);
});

test("a stalled job is a Running now card until its Mac has been silent for 30 minutes, then Needs attention offers Release", () => {
  const recent = job({ state: "stalled", stalledAt: iso(10), worker: adviksMac, title: "Quiet for a bit" });
  const long = job({ state: "stalled", stalledAt: iso(31), worker: adviksMac, title: "Quiet for long" });
  assert.equal(isStalledLong(recent, now), false);
  assert.equal(isStalledLong(long, now), true);
  // The lease lasts 90 seconds after the last heartbeat: 29 minutes after the lease lapsed is 30.5 minutes of silence.
  assert.equal(isStalledLong(job({ state: "stalled", stalledAt: iso(29) }), now), true);
  assert.equal(isStalledLong(job({ state: "running", leaseExpiresAt: iso(-1) }), now), false);
  const data = { devices, jobs: [recent, long] };
  assert.deepEqual(runningCards(data, ctx).map(card => [card.title, card.tag]), [["Quiet for a bit", "Not heard from"]]);
  assert.deepEqual(attentionItems(data, ctx).map(item => [item.title, item.action]), [["Quiet for long has not moved for 33 min", "Release"]]);
});

test("Running now says the step in plain words: planning, waiting for a Mac, building task n of m, reviewing, judging, checking", () => {
  const step = (over: Partial<WorkerJobView>, progress: string | null = null, builders: string[] = []) =>
    runningStep(job({ worker: madysMac, ...over }), progress, builders, devices, now);
  assert.deepEqual(taskFromProgress("V5 · 1/1 · 1/3 done"), { task: 2, total: 3, fraction: 1 / 3 });
  assert.deepEqual(taskFromProgress("Compared 680 of 1,240 SKUs"), null);
  assert.deepEqual(taskFromProgress("Read 4 of 6 changes"), { task: 4, total: 6, fraction: 4 / 6 });
  assert.equal(taskFromProgress(null), null);

  const planning = step({ state: "discovery", updatedAt: iso(4) });
  assert.deepEqual([planning.tag, planning.phase, planning.line, planning.elapsed], ["Planning", 0, "Writing the plan", "4 min"]);
  const waiting = step({ state: "awaiting_plan_approval", parked: true, worker: null, proposedBy: madysMac, planSha256: digest("c"), approvedPlanSha256: digest("c"),
    approvedAt: iso(12) }, null, ["claude"]);
  assert.deepEqual([waiting.tag, waiting.tone, waiting.phase, waiting.elapsed, waiting.agent], ["Confirm on Mac", "warn", 1, "waiting 12 min", "Claude Code"]);
  assert.match(waiting.line, /Waiting for someone to confirm it on Mady’s Mac\./);
  const building = step({ state: "running", macApprovedAt: iso(26) }, "V5 · 1/1 · 1/3 done", ["claude", "codex", "claude"]);
  assert.deepEqual([building.tag, building.phase, building.line, building.elapsed, building.agent], ["Building", 1, "Task 2 of 3", "26 min", "Codex"]);
  const reviewing = step({ state: "running", macApprovedAt: iso(38) }, "Reviewing task 2 of 3", ["codex"]);
  assert.deepEqual([reviewing.tag, reviewing.phase], ["Reviewing", 2]);
  const judging = step({ state: "running", kind: "assess", macApprovedAt: iso(7) }, "Read 4 of 6 changes");
  assert.deepEqual([judging.tag, judging.tone, judging.phase, judging.fraction], ["Reading", "ok", null, 4 / 6]);
  assert.match(judging.line, /read-only, changes nothing$/);
  const checking = step({ state: "running", kind: "steward", macApprovedAt: iso(1) });
  assert.deepEqual([checking.tag, checking.agent, checking.fraction], ["Checking", "Check", null]);
  assert.equal(step({ state: "candidate_ready" }).tag, "Finishing");

  // Cards: leased jobs and approved plans that wait on a Mac. Queued, parked-for-approval and finished jobs are not running.
  const data: TodayData = { devices, jobs: [
    job({ state: "running", worker: madysMac, leaseExpiresAt: iso(-1), title: "Show the GST line", updatedAt: iso(3), macApprovedAt: iso(26) }),
    job({ state: "running", kind: "steward", worker: adviksMac, leaseExpiresAt: iso(-1), title: "Stock counts", updatedAt: iso(2) }),
    job({ state: "queued", title: "Not yet" }), job({ state: "awaiting_delivery", title: "Done" }),
    job({ state: "awaiting_plan_approval", parked: true, planSha256: digest("d"), title: "Needs approval" }),
  ], activity: { progress: [{ goal: "x", text: "ignored", at: iso(1) }], builders: [], exhausted: [] } };
  const cards = runningCards(data, ctx);
  assert.deepEqual(cards.map(card => [card.title, card.mac, card.readOnly]), [["Stock counts", "Advik’s Mac", true], ["Show the GST line", "Mady’s Mac", false]]);
  assert.equal(runningCount(cards), "1 job · 1 check");
  assert.equal(runningCount([]), "");
  // The Macs strip: busy with a job, free, or offline.
  const rows = macRows([...devices, { id: randomUUID(), name: "Office Mac mini", enrolledAt: iso(9000), lastSeenAt: iso(3 * 24 * 60), revokedAt: null }], data.jobs, now);
  assert.deepEqual(rows.map(row => [row.name, row.state]), [["Mady’s Mac", "busy"], ["Advik’s Mac", "busy"], ["Office Mac mini", "offline"]]);
  assert.equal(rows[0].detail, "Online · 1 job");
  assert.match(rows[2].detail, /^Last seen /);
  assert.equal(macRows(devices, [], now)[0].detail, "Online · seen 1 min ago");
});

const viewer = randomUUID(), cofounder = randomUUID();
function todo(over: Partial<TodoView>): TodoView {
  return { id: randomUUID(), owner: "mady", text: "A to-do", due: null, position: 1, status: "open", source: "hq", sourceRef: null, permalink: null,
    createdBy: viewer, createdLabel: "mady", createdAt: iso(500), updatedBy: null, updatedLabel: null, lastChange: null, updatedAt: iso(500), doneAt: null, how: null, ...over };
}

test("to-do lists: one per founder, the signed-in founder's first, overdue first, done this week folded, and who changed what", () => {
  const view: TodosView = { state: "ready", people: ["mady", "advik"], viewer: { id: viewer, label: "advik" }, today: "2026-12-21", steps: false, suggests: false, groups: false, todos: [
    todo({ text: "Second", position: 2 }), todo({ text: "First", position: 1 }), todo({ text: "Overdue", position: 3, due: "2026-12-17" }),
    todo({ text: "Done this week", status: "done", doneAt: iso(2 * 24 * 60) }), todo({ text: "Done long ago", status: "done", doneAt: iso(9 * 24 * 60) }),
    todo({ owner: "advik", text: "Advik's", due: "2026-12-21" }),
  ] };
  const lists = todoLists(view, now);
  assert.deepEqual(lists.map(list => list.owner), ["advik", "mady"]);
  assert.deepEqual(lists[1].open.map(item => item.text), ["Overdue", "First", "Second"]);
  assert.deepEqual(lists[1].done.map(item => item.text), ["Done this week"]);
  assert.equal(listCount(lists[1]), "3 open · 1 overdue");
  assert.equal(listCount({ open: [], overdue: 0 }), "Nothing open");
  // Without a known viewer the lists keep the setting's order.
  assert.deepEqual(todoLists({ ...view, viewer: { id: viewer, label: null } }, now).map(list => list.owner), ["mady", "advik"]);
  // Due dates in plain words.
  assert.equal(isOverdue(view.todos[2], view.today), true);
  assert.equal(dueText(view.todos[2], view.today), "Overdue · was due Thu 17 Dec");
  assert.equal(dueText(view.todos[5], view.today), "Due today");
  assert.equal(dueText(todo({ due: "2026-12-26" }), view.today), "Due Sat 26 Dec");
  assert.equal(dueText(todo({}), view.today), "No date");
  assert.equal(dueText(todo({ status: "done", doneAt: "2026-12-19T08:00:00.000Z" }), view.today), "Done Sat 19 Dec");
  assert.deepEqual(dueChoices("2026-12-21").map(choice => [choice.label, choice.value]), [["Today", "2026-12-21"], ["Tomorrow", "2026-12-22"],
    ["This Friday", "2026-12-25"], ["Next week", "2026-12-28"]]);
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  // Where it came from.
  assert.equal(sourceText(todo({})), "Added in HQ by Mady");
  assert.equal(sourceText(todo({ source: "slack", createdLabel: "advik" })), "From Slack · Advik");
  assert.equal(sourceText(todo({ source: "job" })), "From job");
  // "Edited by …" when the other founder changed it after the previous visit; never for the viewer's own change.
  const changed = todo({ updatedBy: cofounder, updatedLabel: "advik", lastChange: "due", updatedAt: iso(30) });
  assert.deepEqual(editedBy(changed, viewer, iso(60)), { who: "Advik", text: "Edited by Advik · changed the date" });
  assert.equal(editedBy(changed, viewer, iso(10)), null);
  assert.equal(editedBy(changed, cofounder, iso(60)), null);
  assert.deepEqual(editedBy({ ...changed, lastChange: "owner" }, viewer, null), { who: "Advik", text: "Moved here by Advik" });
  assert.equal(editedBy(todo({}), viewer, null), null);
  assert.equal(editedBy(todo({ owner: "advik", updatedBy: cofounder, updatedLabel: "advik", lastChange: "steps", updatedAt: iso(30) }), viewer, null), null);
  assert.equal(editedBy(todo({ owner: "mady", updatedBy: cofounder, updatedLabel: "advik", lastChange: "steps", updatedAt: iso(30) }), viewer, null)?.text, "Edited by Advik · changed the steps");
  const since = todoChangesSince([changed, todo({ updatedBy: cofounder, updatedLabel: "advik", lastChange: "text", updatedAt: iso(20), text: "Two" }),
    todo({ updatedBy: viewer, updatedLabel: "mady", lastChange: "text", updatedAt: iso(5) })], viewer, iso(60));
  assert.deepEqual(since.map(entry => [entry.who, entry.rows.length]), [["Advik", 2]]);
  assert.deepEqual(todoChangesSince([changed], viewer, null), []);
  // A dragged row lands between its neighbours.
  assert.equal(positionBetween(1, 2), 1.5);
  assert.equal(positionBetween(null, 1), 0);
  assert.equal(positionBetween(4, null), 5);
  assert.equal(positionBetween(null, null), 1);
});

test("to-do input is strict: one line, a known owner, a real date, and anything that looks like a password is refused with Logistics' words", () => {
  const people = ["mady", "advik"];
  const refused = (code: string) => (error: unknown) => error instanceof TodoError && error.code === code;
  assert.equal(todoText("  Ask Meena ji\nfor the GRN photos "), "Ask Meena ji for the GRN photos");
  for (const secret of ["Hunter2024!", "password: correcthorsebattery", "ghp_" + "a".repeat(36), "https://example.com/reset?token=abc123"]) {
    assert.throws(() => todoText(secret), refused("private_text"), secret);
    assert.equal(todoProblem(secret), todoSecretMessage);
  }
  assert.equal(todoSecretMessage, secretMessage);
  assert.equal(todoProblem("Call Meena ji about the Diwali returns"), null);
  assert.throws(() => todoText(""), refused("invalid_command"));
  assert.throws(() => todoText("x".repeat(201)), refused("invalid_command"));
  assert.deepEqual(readTodoEdit({ fields: { text: "New words", owner: "advik", due: "2026-12-23", position: 2.5, status: "done" } }, people),
    { text: "New words", owner: "advik", due: "2026-12-23", position: 2.5, status: "done" });
  assert.deepEqual(readTodoEdit({ fields: { due: null } }, people), { due: null });
  for (const fields of [{}, { owner: "stranger" }, { due: "2026-02-30" }, { position: Infinity }, { status: "deleted" }, { createdBy: "x" }, null]) {
    assert.throws(() => readTodoEdit({ fields }, people), refused("invalid_command"), JSON.stringify(fields));
  }
  assert.equal(mainChange({ status: "done", owner: "advik" }, { status: "open", owner: "mady" }), "done");
  assert.equal(mainChange({ status: "open" }, { status: "done", owner: "mady" }), "reopened");
  assert.equal(mainChange({ owner: "advik", position: 3 }, { status: "open", owner: "mady" }), "owner");
  assert.equal(mainChange({ owner: "mady", position: 3 }, { status: "open", owner: "mady" }), "position");
  assert.equal(mainChange({ due: null, text: "x" }, { status: "open", owner: "mady" }), "due");
  assert.equal(mainChange({ text: "x" }, { status: "open", owner: "mady" }), "text");
  // Which list is the signed-in founder's, from their e-mail address; nobody is guessed when two labels fit equally.
  assert.equal(founderLabelFor(people, { email: "advikharlalka@example.com" }), "advik");
  assert.equal(founderLabelFor(people, { email: "madhvan.k@example.com" }), "mady");
  assert.equal(founderLabelFor(people, { email: "mady@example.com" }), "mady");
  assert.equal(founderLabelFor(people, { email: "founders@example.com" }), null);
  assert.equal(founderLabelFor(["mady", "madhu"], { email: "mad@example.com" }), null);
  assert.equal(founderLabelFor(people, { email: null }), null);
  // What the page accepts from the API.
  assert.equal(readTodosView(null), null);
  assert.equal(readTodosView({ state: "nope" }), null);
  const good = todo({});
  const read = readTodosView({ state: "ready", people: ["mady", "Bad Label"], viewer: { id: viewer, label: "mady" }, today: "2026-12-21",
    todos: [good, { ...good, id: "x" }, { ...good, permalink: "https://evil.example" }, { ...good, owner: "UPPER" }] })!;
  assert.deepEqual([read.people, read.todos.length, read.viewer.label], [["mady"], 1, "mady"]);
});

test("recent decisions are the Slack decisions of the last fourteen days, newest first", () => {
  const notes = [note({ kind: "decision", summary: "Old", at: iso(15 * 24 * 60) }), note({ kind: "decision", summary: "New", at: iso(10) }),
    note({ kind: "decision", summary: "Middle", at: iso(3000) }), note({ kind: "todo", summary: "Not a decision", at: iso(1) })];
  assert.deepEqual(recentDecisions(notes, now).map(item => item.summary), ["New", "Middle"]);
});

test("the to-do actions answer founders only: anyone else gets not found, and nothing is read or written", async () => {
  const req = (method: string, body?: unknown) => new NextRequest("https://hq.example.test/api/internal/hq-worker/founder",
    { method, headers: { "content-type": "application/json", origin: "https://hq.example.test" }, body: body ? JSON.stringify(body) : undefined });
  const get = await GET(req("GET"));
  assert.equal(get.status, 404);
  assert.deepEqual(await get.json(), { error: "not_found" });
  for (const body of [{ action: "todo_add", text: "x", owner: "mady" }, { action: "todo_edit", id: randomUUID(), since: iso(1), fields: { status: "done" } },
    { action: "todo_delete", id: randomUUID(), since: iso(1) }]) {
    const post = await POST(req("POST", body));
    assert.equal(post.status, 404);
    assert.equal(post.headers.get("cache-control"), "private, no-store");
  }
});

test("a founder's list can be named by HQ user id, which wins over the email guess", async () => {
  const { founderLabelFor, configuredFounderLabel } = await import("../lib/living-map/hq-todos-view");
  const people = ["mady", "advik"];
  const setting = "7fbc33b1-f366-4a14-bd0b-9c21ad1122f7:mady, 85d45fdb-af91-4a8b-a0b3-2f3a5c3b1122:advik";
  assert.equal(configuredFounderLabel(people, "85d45fdb-af91-4a8b-a0b3-2f3a5c3b1122", setting), "advik");
  assert.equal(founderLabelFor(people, { id: "85d45fdb-af91-4a8b-a0b3-2f3a5c3b1122", email: "aharlalka28@example.edu" }, setting), "advik");
  assert.equal(founderLabelFor(people, { id: "7fbc33b1-f366-4a14-bd0b-9c21ad1122f7", email: "advik@example.com" }, setting), "mady");
  // A label HQ does not know, or an id not listed, falls back to the email guess.
  assert.equal(configuredFounderLabel(people, "85d45fdb-af91-4a8b-a0b3-2f3a5c3b1122", "85d45fdb-af91-4a8b-a0b3-2f3a5c3b1122:someone"), null);
  assert.equal(founderLabelFor(people, { id: "00000000-0000-4000-8000-000000000000", email: "mady@example.com" }, setting), "mady");
});

test("Work also lists finished jobs whose draft pull request waits for a founder, and says the Macs in one line", () => {
  const opened = (number: number, ship?: string) => ({ delivery: { state: "opened", number, attempt: 1, branch: "hq/job-" + number },
    ...(ship && { ship: { state: ship, attempt: 0 } }) });
  const ready = job({ state: "awaiting_delivery", worker: madysMac, title: "One wording change", candidate: opened(190), updatedAt: iso(30) });
  const data: TodayData = { devices, jobs: [ready,
    job({ state: "awaiting_delivery", worker: madysMac, title: "Merged already", candidate: opened(188, "merged") }),
    job({ state: "awaiting_delivery", worker: madysMac, title: "No pull request", candidate: {} }),
    job({ state: "awaiting_delivery", worker: madysMac, title: "Old", candidate: opened(120), updatedAt: iso(8 * 24 * 60) }),
    job({ state: "awaiting_delivery", worker: madysMac, title: "A verdict", kind: "assess", candidate: opened(191) })] };
  const cards = reviewCards(data, ctx);
  assert.deepEqual(cards.map(card => [card.title, card.tag, card.tone, card.line, card.goal]), [["One wording change", "Ready to review", "ok", "Draft pull request 190", ready.goal]]);
  assert.equal(macLine(macRows(devices, [job({ state: "running", worker: madysMac, leaseExpiresAt: new Date(now + 60_000).toISOString() })], now)), "Mady’s Mac is busy · Advik’s Mac is free");
  assert.equal(macLine([]), "");
});

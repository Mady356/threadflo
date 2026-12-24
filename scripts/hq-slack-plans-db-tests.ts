import assert from "node:assert/strict";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { Pool } from "pg";
import { answerSlackEvent, type SlackConfig } from "../lib/living-map/hq-slack";
import { answerSlackCommand, answerSlackInteraction, notePacket, queueNoteJob, type NotesOptions } from "../lib/living-map/hq-slack-notes";
import { actions, commandTask, heardMessage, pressed, refreshPlan, threadLimit, threadNotice, threadStarted, type PlansDeps } from "../lib/living-map/hq-slack-plans";
import { deliverNotice, noticeFrom, type WorkerNotice } from "../lib/living-map/hq-notify";
import { authenticateWorker, claimJob, createEnrolment, enrolDevice, founderControl, heartbeat, recordResult, report, workerOverview } from "../lib/living-map/hq-worker";

process.env.THREADFLO_HQ_WORKER_TOKEN_SECRET ??= randomBytes(32).toString("hex");
type Json = Record<string, any>;

test("a task in a Slack thread: plan, change, approve by button, run and pull request, with every wrong press refused", async t => {
  const host = process.env.THREADFLO_HQ_TEST_SOCKET;
  assert.match(host ?? "", /^\/(?:private\/)?tmp\/threadflo-hq-pg\.[a-zA-Z0-9]+$/);
  const options = { host, database: "postgres", port: 56771 };
  const admin = new Pool(options), app = new Pool({ ...options, user: "threadflo_hq_runtime", max: 6 });
  t.after(async () => { await app.end(); await admin.end(); });
  const sql = async (name: string) => admin.query(await readFile(new URL("../supabase/hq/" + name, import.meta.url), "utf8"));
  const exists = async (table: string) => Boolean((await admin.query("SELECT to_regclass($1) AS found", ["threadflo_hq." + table])).rows[0].found);
  if (!(await admin.query("SELECT to_regnamespace('threadflo_hq') AS found")).rows[0].found) {
    await admin.query("CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE ROLE threadflo_hq_runtime LOGIN");
    await sql("001_private_ledger.sql");
    await admin.query("GRANT threadflo_hq_writer TO threadflo_hq_runtime");
  }
  for (const [table, file] of [["worker_jobs", "003_worker.sql"], ["worker_notices", "004_notifications.sql"], ["slack_messages", "005_slack.sql"], ["slack_notes", "006_slack_notes.sql"], ["todos", "008_todos.sql"]]) if (!(await exists(table))) await sql(file);

  // ---------------------------------------------------------------- A Slack workspace, a Mac and two founders
  const config: SlackConfig = { token: "xoxb-" + randomBytes(12).toString("hex"), signingSecret: randomBytes(16).toString("hex"), channel: "C0HQFOUNDERS", team: "T0THREADFLO", origin: "https://hq.example.test" };
  const mady = randomUUID(), advik = randomUUID(), bot = "U0HQBOT";
  const accounts: Record<string, string> = { mady, advik };
  const repository = "https://example.com/slack-tasks.git", baseline = "d".repeat(40);
  const posts: { ts: string; thread: string | null; text: string; blocks: Json[]; edits: number }[] = [], whispers: Json[] = [];
  let clock = 1776311200, down = false, during: (() => Promise<unknown>) | null = null;
  const stamp = () => `${++clock}.000100`;
  const send: PlansDeps["send"] = async (method, body: Json) => {
    if (down) return null;
    if (method === "chat.postMessage") {
      assert.equal(body.channel, config.channel);
      const post = { ts: stamp(), thread: body.thread_ts ?? null, text: body.text, blocks: body.blocks ?? [], edits: 0 };
      posts.push(post);
      const then = during; during = null; await then?.();
      return { ok: true, ts: post.ts };
    }
    if (method === "chat.update") { const post = posts.find(item => item.ts === body.ts); if (!post) return null; Object.assign(post, { text: body.text, blocks: body.blocks, edits: post.edits + 1 }); return { ok: true, ts: post.ts }; }
    if (method === "chat.postEphemeral") { whispers.push(body); return { ok: true }; }
    return null;
  };
  const items = [{ id: "module:sales", name: "Sales" }, { id: "module:purchase", name: "Purchase" }, { id: "workflow:receive.stock", name: "Receive stock" }];
  let understood: Json | null = null, asked = 0;
  const later: Promise<unknown>[] = [];
  const settle = async () => { while (later.length) await later.shift(); };
  const run = (task: () => Promise<unknown>) => { later.push(task()); };
  const threads = { config, send, label: (id: string | null) => Object.keys(accounts).find(name => accounts[name] === id) ?? null };
  const deliver = (notice: WorkerNotice | null) => notice ? deliverNotice(app, notice, { config: null, readers: all => all, slack: { config, founders: [mady, advik], thread: one => threadNotice(app, one, threads, items),
    send: async (_method, body) => { channelPosts.push(body); return { ok: true, ts: stamp() }; } } }) : Promise.resolve(null);
  const channelPosts: Json[] = [];
  const deps: PlansDeps = { ...threads, founders: new Map([["U0MADY", "mady"], ["U0ADVIK", "advik"]]), items, match: items.map(item => ({ id: item.id, names: [item.name] })), pin: { repository, baseline },
    understand: async () => { asked++; return understood; }, account: label => accounts[label] ?? null, tell: notice => run(() => deliver(notice)) };
  const headers = (raw: string, secret = config.signingSecret) => { const timestamp = String(Math.floor(Date.now() / 1000)); return { timestamp, signature: "v0=" + createHmac("sha256", secret).update(`v0:${timestamp}:${raw}`).digest("hex") }; };
  let events = 0;
  const speak = async (user: string, text: string, thread: string | null = null, eventId = "EvTASK" + String(++events).padStart(6, "0"), ts = stamp()) => {
    const raw = JSON.stringify({ type: "event_callback", team_id: config.team, event_id: eventId, authorizations: [{ user_id: bot, is_bot: true }],
      event: { type: "message", channel: config.channel, channel_type: "channel", user, ts, text, ...(thread && { thread_ts: thread }) } });
    const answer = await answerSlackEvent(app, config, raw, headers(raw), { items: () => deps.match, later: run, send: async () => null, heard: event => heardMessage(app, event, deps) });
    assert.equal(answer.status, 200);
    await settle();
    return { ts, raw };
  };
  const inThread = (root: string) => posts.filter(post => post.thread === root);
  const last = (root: string) => inThread(root).at(-1)!;
  const buttonsOf = (post: { blocks: Json[] }) => post.blocks.filter(block => block.type === "actions").flatMap(block => block.elements) as Json[];
  const press = async (user: string, post: { ts: string; thread: string | null }, element: Json, over: Json = {}, secret?: string) => {
    const payload = { type: "block_actions", team: { id: config.team }, user: { id: user }, channel: { id: config.channel }, message: { ts: post.ts, thread_ts: post.thread }, actions: [element], ...over };
    const raw = new URLSearchParams({ payload: JSON.stringify(payload) }).toString();
    const wired: NotesOptions = { founders: deps.founders, send, understand: null, items: () => items, later: run, plans: { command: task => commandTask(app, task, deps), action: value => pressed(app, value, deps) } };
    const answer = await answerSlackInteraction(app, config, raw, headers(raw, secret), wired);
    await settle();
    return answer.status;
  };
  const jobs = async () => (await admin.query("SELECT count(*)::int AS n FROM threadflo_hq.worker_jobs WHERE repository=$1", [repository])).rows[0].n as number;
  const job = async (goal: string) => (await admin.query("SELECT * FROM threadflo_hq.worker_jobs WHERE goal=$1", [goal])).rows[0];
  const goalOf = async (root: string) => (await admin.query("SELECT n.queued_goal AS goal FROM threadflo_hq.slack_threads t JOIN threadflo_hq.slack_notes n ON n.id=t.note WHERE t.root_ts=$1", [root])).rows[0]?.goal as string;
  const plan = (over: Json = {}, task: Json = {}) => ({ format: "threadflo-hq-mac/v5-objective/1", base: baseline, key: "k", goal: "Show the counts", objective: "HQ V5: objective\nGoal: Show the counts", boundary: "No merge.",
    tasks: [{ component: "module:purchase", order: "ordered", files: ["components/map/Legend.tsx"], checks: "static", difficulty: "hard", builder: "claude", reviewer: "codex", instructions: "Show the received count.", ...task },
      { component: "module:purchase", order: "ordered", files: ["components/map/Key.tsx"], checks: "static", difficulty: "hard", builder: "codex", reviewer: "claude", instructions: "Rename the key." }],
    limits: { sessions: "1", tasks: "2", starts: "4", maxStarts: "12", corrections: "2", minutes: "45" }, ...over });
  const enrolled = await enrolDevice(app, { code: (await createEnrolment(app, mady)).code, name: "Slack Mac" });
  const mac = await authenticateWorker(app, `Bearer ${enrolled.accessToken}`);
  let seq = 0;
  const macReport = async (body: Json) => { const answer = await report(app, mac, body); await deliver(noticeFrom("report", body, answer)); if (body.state === "running") await threadStarted(app, body.goal, threads, items); return answer as Json; };
  const propose = async (goal: string, value: Json = plan()) => {
    const claimed = (await claimJob(app, mac, repository))!;
    assert.equal(claimed.goal, goal);
    return { fence: claimed.fence as number, sha: (await macReport({ goal, fence: claimed.fence, state: "awaiting_plan_approval", plan: value })).planSha256 as string };
  };

  // ---------------------------------------------------------------- Before 012: a draft, as before
  await speak("U0MADY", `<@${bot}> tidy the receive stock screen`);
  assert.equal(await jobs(), 0);
  assert.match(posts.at(-1)!.text, /Saved as a job draft/);
  assert.equal(await refreshPlan(app, randomUUID(), threads), false);
  await sql("012_slack_threads.sql");
  await sql("012_slack_threads.sql");
  for (const statement of ["DELETE FROM threadflo_hq.slack_threads", "UPDATE threadflo_hq.slack_threads SET note=note", "UPDATE threadflo_hq.slack_threads SET root_ts=root_ts"]) await assert.rejects(app.query(statement), { code: "42501" });
  for (const role of ["anon", "authenticated", "service_role"]) {
    const client = await admin.connect();
    try { await client.query("SET ROLE " + role); await assert.rejects(client.query("SELECT 1 FROM threadflo_hq.slack_threads"), { code: "42501" }); } finally { await client.query("RESET ROLE"); client.release(); }
  }

  // ---------------------------------------------------------------- Who may start one
  posts.length = 0;
  await speak("U0MADY", "just talking about the receive stock screen");
  assert.equal(posts.length, 0);
  await speak("U0GUEST", `<@${bot}> delete everything in receive stock`);
  assert.match(posts.at(-1)!.text, /only the founders can give HQ work/);
  await speak("U0MADY", `<@${bot}> use ghp_${"e".repeat(36)}`);
  assert.match(posts.at(-1)!.text, /did nothing with it/);
  await speak("U0MADY", `<@${bot}> ${"x".repeat(threadLimit.task + 1)}`);
  assert.match(posts.at(-1)!.text, /never cuts your words/);
  await speak("U0MADY", `<@${bot}>`);
  assert.match(posts.at(-1)!.text, /Press Approve, or reply/);
  assert.equal(await jobs(), 0);
  // An HQ account that the setting does not name: a draft and a plain reason, never a job as somebody else.
  delete accounts.advik;
  await speak("U0ADVIK", `<@${bot}> tidy receive stock`);
  assert.match(posts.at(-1)!.text, /doesn’t know which HQ account is yours/);
  assert.equal(await jobs(), 0);
  accounts.advik = advik;
  await speak("U0MADY", `<@${bot}> decision we pay the dyer on delivery`);
  assert.match(posts.at(-1)!.text, /Saved as a decision/);
  assert.equal(await jobs(), 0);

  // ---------------------------------------------------------------- An unclear part of the app is asked, never guessed
  understood = { kind: "job", summary: "Counts", detail: null, component: "module:purchase", owner: null, due: null, confidence: "low" };
  const { ts: root, raw } = await speak("U0MADY", `<@${bot}> show received counts. <@U0ADVIK> wants it`);
  assert.equal(await jobs(), 0);
  const menu = last(root);
  assert.match(menu.text, /Which part of the app/);
  // Slack retries the same event: nothing new.
  const before = posts.length, retried = headers(raw);
  assert.equal((await answerSlackEvent(app, config, raw, retried, { items: () => deps.match, later: run, send: async () => null, heard: event => heardMessage(app, event, deps) })).body.outcome, "duplicate");
  await settle();
  assert.equal(posts.length, before);
  const pick = (value: string) => ({ ...buttonsOf(menu)[0], selected_option: { value } });
  assert.equal(await press("U0MADY", menu, pick("module:sales"), {}, "0".repeat(32)), 401);
  await press("U0GUEST", menu, pick("module:sales"));
  assert.match(whispers.at(-1)!.text, /Only the founders/);
  await press("U0MADY", menu, pick("module:made-up"));
  await press("U0MADY", menu, pick("module:sales"), { channel: { id: "C0OTHER11" } });
  assert.equal(await jobs(), 0);
  await Promise.all([press("U0MADY", menu, pick("module:purchase")), press("U0ADVIK", menu, pick("module:sales"))]);
  assert.equal(await jobs(), 1);
  assert.ok(whispers.some(item => /already queued/.test(item.text)));
  const one = await goalOf(root);
  const first = await job(one);
  assert.equal(first.packet.spec.objective, "show received counts. @someone wants it");
  assert.match(inThread(root).find(post => post.text.startsWith("On it"))!.text, /Filed under \*.*A Mac (?:is writing|writes) the plan/);

  // ---------------------------------------------------------------- The plan, wrong presses, and changes
  const p1 = await propose(one);
  const v1 = last(root);
  assert.deepEqual(buttonsOf(v1).map(item => item.action_id), [actions.approve, actions.cancel]);
  assert.match(JSON.stringify(v1.blocks), /components\/map\/Legend\.tsx.*Show the received count.*at most 12 agent starts.*Looks small/);
  assert.equal(channelPosts.length, 0);
  // The Mac's report is repeated: one plan in the thread.
  await deliver({ kind: "plan_ready", goal: one, key: p1.sha });
  assert.equal(inThread(root).filter(post => buttonsOf(post).length).length, 1);
  const [approve, cancel] = buttonsOf(v1);
  assert.equal(await press("U0MADY", v1, approve, {}, "f".repeat(32)), 401);
  await press("U0GUEST", v1, approve);
  await press("U0MADY", v1, { ...approve, value: JSON.stringify({ g: one, p: "a".repeat(64) }) });
  assert.match(whispers.at(-1)!.text, /older version/);
  await press("U0MADY", v1, { ...approve, value: "{" });
  await press("U0MADY", { ts: menu.ts, thread: root }, approve);
  await press("U0MADY", v1, approve, { team: { id: "T0OTHER11" } });
  await speak("U0MADY", "Approve", root);
  assert.match(last(root).text, /press \*Approve\*/);
  await speak("U0MADY", "thanks!", root);
  await speak("U0MADY", "<@U0ADVIK> what do you think, skip the key?", root);
  await speak("U0GUEST", "make it pink", root);
  assert.deepEqual([(await job(one)).approved_plan_sha256, (await job(one)).state, await jobs()], [null, "awaiting_plan_approval", 1]);

  await speak("U0ADVIK", "skip the second part", root);
  const two = await goalOf(root);
  assert.notEqual(two, one);
  assert.equal((await job(one)).state, "cancelled");
  assert.deepEqual([v1.text, buttonsOf(v1).length], ["This plan was replaced by a newer version. Its buttons no longer do anything.", 0]);
  const words = (await job(two)).packet.spec.objective as string;
  assert.match(words, /^show received counts[\s\S]*Part 2 \(.*\): components\/map\/Key\.tsx[\s\S]*now asks to change in the plan above:\n- skip the second part$/);
  assert.equal((await job(two)).queued_by, advik);
  // The old button, pressed from a phone that still shows it, and the old plan in HQ: nothing.
  await press("U0MADY", v1, approve);
  assert.match(whispers.at(-1)!.text, /older version/);
  await assert.rejects(founderControl(app, mady, { action: "approve_plan", goal: one, planSha256: p1.sha }), { code: "invalid_transition" });
  // A late notice about the replaced version says nothing, in the thread or the channel.
  const quiet = posts.length;
  await deliver({ kind: "confirm", goal: one, key: p1.sha });
  assert.deepEqual([posts.length, channelPosts.length], [quiet, 0]);

  // A plan with something held back can be changed but not approved here.
  const p2 = await propose(two, plan({}, { instructions: "Mail meena@shop.example.com" }));
  const v2 = last(root);
  assert.deepEqual(buttonsOf(v2).map(item => item.action_id), [actions.cancel]);
  assert.match(JSON.stringify(v2.blocks), /only be approved in HQ/);
  await press("U0MADY", v2, { ...approve, value: JSON.stringify({ g: two, p: p2.sha }) });
  assert.match(whispers.at(-1)!.text, /only be approved in HQ/);
  assert.equal((await job(two)).approved_plan_sha256, null);

  // Approved, then changed before it ran: the approval dies with the old job, even while a Mac holds it.
  await founderControl(app, mady, { action: "approve_plan", goal: two, planSha256: p2.sha });
  await deliver({ kind: "confirm", goal: two, key: p2.sha, actor: mady });
  assert.match(last(root).text, /Approved by Mady/);
  const holding = (await claimJob(app, mac, repository))!;
  assert.deepEqual([holding.goal, holding.state], [two, "awaiting_plan_approval"]);
  await macReport({ goal: two, fence: holding.fence, events: [{ seq: ++seq, kind: "mac_approved", details: { planSha256: p2.sha, automatic: true } }] });
  await speak("U0MADY", "leave the legend alone", root);
  const three = await goalOf(root);
  assert.equal((await heartbeat(app, mac, { goal: two, fence: holding.fence })).control, "cancel");
  await assert.rejects(report(app, mac, { goal: two, fence: holding.fence, state: "running" }), { code: "control_pending" });
  await macReport({ goal: two, fence: holding.fence, state: "cancelled" });
  assert.match((await job(three)).packet.spec.objective, /asked for earlier\. Keep them:\n- skip the second part[\s\S]*- leave the legend alone$/);

  // Two founders change it at the same moment: one after the other, and both changes count.
  await propose(three);
  await Promise.all([speak("U0MADY", "use fewer words", root), speak("U0ADVIK", "keep the old colours", root)]);
  const five = await goalOf(root);
  const both = (await job(five)).packet.spec.objective as string;
  assert.ok(both.includes("use fewer words") && both.includes("keep the old colours"));
  assert.equal((await admin.query("SELECT count(*)::int AS n FROM threadflo_hq.worker_jobs WHERE state='queued' AND repository=$1", [repository])).rows[0].n, 1);

  // A change that arrives while Slack is still taking HQ's plan message: that message loses its buttons at once.
  during = () => speak("U0MADY", "one more thing: bigger numbers", root);
  const claimed5 = (await claimJob(app, mac, repository))!;
  await macReport({ goal: five, fence: claimed5.fence, state: "awaiting_plan_approval", plan: plan() });
  const six = await goalOf(root);
  assert.notEqual(six, five);
  assert.ok(inThread(root).every(post => !buttonsOf(post).length));
  // That was the fifth change. HQ takes no more, and changes nothing.
  const p6 = await propose(six);
  await speak("U0MADY", "and another", root);
  assert.match(last(root).text, /already changed 5 times/);
  assert.equal(await goalOf(root), six);

  // ---------------------------------------------------------------- Approve, start, finish
  const v6 = inThread(root).filter(post => buttonsOf(post).length).at(-1)!;
  assert.equal(JSON.stringify(v6.blocks).includes("*Version 6*"), true);
  await Promise.all([press("U0MADY", v6, buttonsOf(v6)[0]), press("U0ADVIK", v6, buttonsOf(v6)[0])]);
  const approved = await job(six);
  assert.equal(approved.approved_plan_sha256, p6.sha);
  assert.ok([mady, advik].includes(approved.approved_by));
  assert.deepEqual(buttonsOf(v6).map(item => item.action_id), [actions.cancel]);
  const statuses = () => inThread(root).filter(post => post.text.startsWith("Approved by"));
  assert.equal(statuses().length, 1);
  const go = (await claimJob(app, mac, repository))!;
  await assert.rejects(report(app, mac, { goal: six, fence: go.fence, state: "running" }), { code: "mac_approval_required" });
  for (const details of [{ planSha256: p6.sha, automatic: false }, { planSha256: p6.sha, automatic: "true" }, { planSha256: p6.sha, small: true }, { automatic: true }]) {
    await assert.rejects(report(app, mac, { goal: six, fence: go.fence, events: [{ seq: ++seq, kind: "mac_approved", details }] }), { code: "invalid_command" });
  }
  await macReport({ goal: six, fence: go.fence, events: [{ seq: ++seq, kind: "mac_approved", details: { planSha256: p6.sha, automatic: true } }] });
  await macReport({ goal: six, fence: go.fence, state: "running" });
  await threadStarted(app, six, threads);
  assert.equal(statuses().length, 1);
  assert.match(statuses()[0].text, /started it without a click/);
  const seen = (await workerOverview(app, null)).jobs.find(item => (item as Json).goal === six) as Json;
  assert.deepEqual([seen.macApproved, seen.macAutomatic, "waits" in seen], [true, true, false]);
  // Too late to change.
  await speak("U0MADY", "actually make it blue", root);
  assert.match(last(root).text, /already running/);
  const result = { goal: six, fence: go.fence, candidate: { artifactSha256: "a".repeat(64), verificationKey: "b".repeat(64), verdict: "ready", receipt: { tests: { summary: "4 example checks passed · 0 static only." } } } };
  await deliver(noticeFrom("result", result, await recordResult(app, mac, result)));
  assert.match(last(root).text, /^Finished\. No pull request was opened.*\n4 example checks passed/);
  assert.equal(buttonsOf(v6).length, 0);
  await press("U0MADY", v6, cancel);
  await press("U0MADY", v6, { ...cancel, value: JSON.stringify({ g: six, p: p6.sha }) });
  assert.equal((await job(six)).state, "awaiting_delivery");
  await admin.query(`UPDATE threadflo_hq.worker_jobs SET candidate=$2 WHERE goal=$1`, [six, JSON.stringify({ ...result.candidate, delivery: { state: "opened", number: 171, attempt: 1 } })]);
  await deliver({ kind: "result", goal: six, key: "99", delivery: "opened" });
  assert.match(last(root).text, /^Pull request 171/);
  // An app that cannot check it: no Merge, a way to ask, and what to do when nothing happens. No change is left after the fifth.
  assert.deepEqual(buttonsOf(last(root)).map(item => item.action_id), [actions.check]);
  assert.match(JSON.stringify(last(root).blocks), /Nothing is merged.*run install\.sh/);
  await speak("U0MADY", "now do the footer", root);
  assert.match(last(root).text, /This task is over/);
  assert.equal(channelPosts.length, 0);

  // ---------------------------------------------------------------- A failure, a new try, a cancel, and HQ's own page
  understood = { kind: "job", summary: "Rename", detail: null, component: "module:sales", owner: null, due: null, confidence: "high" };
  const { ts: next } = await speak("U0ADVIK", `<@${bot}> rename the tab`);
  const seven = await goalOf(next), held = (await claimJob(app, mac, repository))!;
  await macReport({ goal: seven, fence: held.fence, state: "failed", reason: "planning_failed" });
  assert.match(last(next).text, /could not make a plan.*Reply with different words/);
  await speak("U0ADVIK", "rename only the desktop tab", next);
  const eight = await goalOf(next), p8 = await propose(eight), v8 = last(next);
  await founderControl(app, mady, { action: "pause", goal: eight });
  await refreshPlan(app, eight, threads, items);
  assert.match(v8.text, /Paused/);
  assert.equal(buttonsOf(v8).length, 0);
  await founderControl(app, mady, { action: "resume", goal: eight });
  await refreshPlan(app, eight, threads, items);
  await press("U0ADVIK", v8, buttonsOf(v8)[1]);
  assert.equal((await job(eight)).state, "cancelled");
  await press("U0MADY", v8, { ...approve, value: JSON.stringify({ g: eight, p: p8.sha }) });
  assert.equal((await job(eight)).approved_plan_sha256, null);

  // `/hq job` makes its own thread. A draft queued from HQ with other words is changed from those words.
  const command = async (text: string, triggerId: string, user = "U0MADY") => {
    const form = new URLSearchParams({ team_id: config.team, command: "/hq", channel_id: config.channel, user_id: user, text, trigger_id: triggerId }).toString();
    const answer = await answerSlackCommand(app, config, form, headers(form), { founders: deps.founders, send, understand: deps.understand, items: () => items, later: run,
      plans: { command: task => commandTask(app, task, deps), action: value => pressed(app, value, deps) } });
    await settle();
    return answer.body as Json;
  };
  understood = null;
  assert.match((await command("job tidy the header", "111.222.aaaaaaaa")).text, /start a thread/);
  assert.match((await command("job tidy the header", "111.222.aaaaaaaa")).text, /Already saved/);
  const head = posts.find(post => post.text.startsWith("*Task from Mady*"))!;
  assert.match(last(head.ts).text, /Which part/);
  const { rows: [draft] } = await admin.query("SELECT note FROM threadflo_hq.slack_threads WHERE root_ts=$1", [head.ts]);
  await queueNoteJob(app, mady, { id: draft.note, objective: "Tidy only the phone header", component: "module:sales" }, { repository, baseline, components: new Set(items.map(item => item.id)) });
  await press("U0MADY", last(head.ts), { action_id: actions.item, selected_option: { value: "module:purchase" } });
  assert.match(whispers.at(-1)!.text, /already queued/);
  await speak("U0MADY", "and the tablet one", head.ts);
  assert.match((await job(await goalOf(head.ts))).packet.spec.objective, /^Tidy only the phone header\n\nThe founder added:\n- and the tablet one$/);
  // Slack down when the thread should start: the task stays a draft and no job appears.
  const count = await jobs();
  down = true;
  await command("job tidy the footer of receive stock", "111.222.bbbbbbbb");
  down = false;
  assert.equal(await jobs(), count);
  // A job that did not come from a thread still goes to the channel, once.
  const plainGoal = randomUUID();
  await admin.query("INSERT INTO threadflo_hq.worker_jobs(goal, packet, repository, queued_by) VALUES ($1, $2, $3, $4)", [plainGoal, JSON.stringify(notePacket(plainGoal, randomUUID(), "Elsewhere", "module:sales", { repository, baseline })), repository, mady]);
  await deliver({ kind: "failed", goal: plainGoal, key: "1", reason: "planning_failed" });
  assert.equal(channelPosts.length, 1);
  // A to-do list becomes to-dos on both lists, with no model, no job and no draft. Slack sending it twice adds nothing.
  const jobsThen = await jobs(), askedThen = asked, saved = async () => (await admin.query("SELECT owner, text, to_char(due, 'YYYY-MM-DD') AS due, source FROM threadflo_hq.todos WHERE text LIKE 'Zz %' ORDER BY text")).rows;
  const listText = `<@${bot}> To do:\nAdvik:\n1. Zz slides\nMady\n1. Zz pilot &amp; app\ndue 2030-01-04`;
  const listed = await speak("U0MADY", listText, null, "EvTODOLIST01");
  assert.deepEqual(await saved(), [{ owner: "mady", text: "Zz pilot & app", due: "2030-01-04", source: "slack" }, { owner: "advik", text: "Zz slides", due: "2030-01-04", source: "slack" }]);
  assert.match(last(listed.ts).text, /Added 2 to-dos.*\*Advik\*\n• Zz slides · due Fri 4 Jan/s);
  await speak("U0MADY", listText, null, "EvTODOLIST01", listed.ts);
  assert.equal((await saved()).length, 2);
  assert.equal(inThread(listed.ts).length, 1);
  await speak("U0STRANGER", listText.replaceAll("Zz", "Zz stranger"), null, "EvTODOLIST02");
  assert.equal((await saved()).length, 2);
  assert.deepEqual([await jobs(), asked], [jobsThen, askedThen]);
  assert.ok(asked >= 3);
  // ---------------------------------------------------------------- "cloud: …" (hq-cloud.ts)
  // Not set up here: HQ says so, and neither a job nor a draft is left behind.
  const drafts = async () => (await admin.query("SELECT count(*)::int AS n FROM threadflo_hq.slack_notes")).rows[0].n as number, untouched = [await jobs(), await drafts()];
  const early = await speak("U0MADY", `<@${bot}> cloud: tidy the purchase header`);
  assert.match(last(early.ts).text, /Cloud jobs aren’t set up/);
  assert.deepEqual([await jobs(), await drafts()], untouched);
  deps.cloud = true;
  const cloudy = await speak("U0MADY", `<@${bot}> cloud: tidy the header of module:purchase`);
  assert.match(last(cloudy.ts).text, /in the cloud and writes the plan, with no Mac/);
  const cloudGoal = await goalOf(cloudy.ts);
  assert.equal((await job(cloudGoal)).packet.runner, "cloud");
  // A change before the plan stays in the cloud, and the first job is over at once.
  await speak("U0MADY", "only on phones", cloudy.ts);
  const second = await goalOf(cloudy.ts);
  assert.deepEqual([(await job(cloudGoal)).state, (await job(second)).packet.runner], ["cancelled", "cloud"]);
  // And a founder can take it back.
  await speak("U0MADY", "run it on a Mac", cloudy.ts);
  assert.equal((await job(await goalOf(cloudy.ts))).packet.runner, undefined);
});

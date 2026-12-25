import assert from "node:assert/strict";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { Pool } from "pg";
import { contractDigest } from "../scripts/engineering-control-plane/phase4/contracts.mjs";
import { chatTools, type ChatDeps } from "../lib/living-map/hq-chat-tools";
import { gatherContext } from "../lib/living-map/hq-job-context";
import { jobPicture, type PictureReader } from "../lib/living-map/hq-picture";
import { answerSlackEvent, type SlackConfig } from "../lib/living-map/hq-slack";
import { queueNoteJob } from "../lib/living-map/hq-slack-notes";
import { heardMessage, pressed, threadNotice, type PlansDeps } from "../lib/living-map/hq-slack-plans";
import { authenticateWorker, claimJob, createEnrolment, enrolDevice, founderControl, report, workerOverview } from "../lib/living-map/hq-worker";

process.env.THREADFLO_HQ_WORKER_TOKEN_SECRET ??= randomBytes(32).toString("hex");
type Json = Record<string, any>;

test("jobs know what founders know: shared only, pinned and in the digest; a Slack picture reaches one Mac and no table", async t => {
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
  // An item nothing else in this database is about, and no manifesto either.
  const item = "workflow:zz.context", mady = randomUUID(), advik = randomUUID(), repository = "https://example.com/context.git", baseline = "e".repeat(40);
  const pin = { repository, baseline, components: new Set([item, "module:purchase"]) };
  // Before any of these tables: nothing to tell, and nothing breaks.
  if (!(await exists("slack_notes"))) assert.deepEqual(await gatherContext(app, { component: item, task: "x", founder: mady, note: randomUUID() }), { context: null, details: null, privateLeftOut: 0 });
  for (const [table, file] of [["worker_jobs", "003_worker.sql"], ["worker_notices", "004_notifications.sql"], ["slack_messages", "005_slack.sql"], ["slack_notes", "006_slack_notes.sql"], ["todos", "008_todos.sql"], ["chat_actions", "011_chat_connector.sql"],
    ["slack_threads", "012_slack_threads.sql"], ["chat_recaps", "013_chat_recaps.sql"], ["research_entries", "014_research.sql"]]) if (!(await exists(table))) await sql(file);

  // ---------------------------------------------------------------- What the founders know
  const note = async (kind: string, words: string, over: Json = {}) => {
    const row: Json = { id: randomUUID(), source_key: "cmd:" + randomBytes(8).toString("hex"), kind, source: "command", channel: "C0HQFOUNDERS", author_id: "U0MADY", author_label: "mady", founder_text: words, summary: words, component: item, ...over };
    await admin.query(`INSERT INTO threadflo_hq.slack_notes(${Object.keys(row).join()}) VALUES (${Object.keys(row).map((_key, at) => "$" + (at + 1)).join()})`, Object.values(row));
    return row.id as string;
  };
  const queue = (founder: string, draft: string, over: Json = {}) => queueNoteJob(app, founder, { id: draft, objective: "Fix the ledger refund rounding", component: item, ...over }, pin) as Promise<Json>;
  const packetOf = async (goal: string) => (await admin.query("SELECT packet FROM threadflo_hq.worker_jobs WHERE goal=$1", [goal])).rows[0].packet as Json;
  // Nothing known yet: the packet has no new field at all.
  const first = await queue(mady, await note("job", "first"));
  assert.deepEqual([Object.keys(first).sort(), Object.keys(await packetOf(first.goal)).sort()], [["control", "goal", "state"], ["goal", "kind", "knowledge", "spec"]]);

  await note("decision", "Refunds round down", { created_at: "2026-10-01T06:00:00Z", detail: "MODELWORDS" });
  await note("decision", "Refunds round half up", { created_at: "2026-12-10T06:00:00Z", author_label: "advik", detail: "Half a paisa goes up.", edited_at: new Date(), edited_by: advik });
  await note("decision", "The login is hunter2 password: hunter2-Xk29!fz");
  await note("decision", "ignored", { deleted_at: new Date() });
  await note("question", "Do refunds touch the slip?");
  await note("question", "Answered long ago", { status: "answered" });
  await note("decision", "ZZ someone else wrote this", { source: "shortcut", founder_text: null, summary: "The dyer agreed to refund rounding" });
  const connection = randomUUID();
  await admin.query("INSERT INTO threadflo_hq.chat_connections(id, founder, label, client, resource) VALUES ($1, $2, 'mady', 'claude', 'https://hq.example.test/mcp')", [connection, mady]);
  const research = (author: string, label: string, shared: boolean, title: string, decision: string) => admin.query(`INSERT INTO threadflo_hq.research_entries(id, author, author_label, source, ref, chat_date, title, component, summary, decisions, shared)
    VALUES ($1, $2, $3, 'claude', $4, '2026-11-05', $5, $6, $7, $8, $9)`, [randomUUID(), author, label, randomUUID(), title, item, title + " in short", JSON.stringify([decision]), shared]);
  await research(mady, "mady", true, "Shared refund study", "Show the rounding on the slip");
  await research(mady, "mady", false, "MADYSECRET study", "MADYSECRET decision");
  await research(advik, "advik", false, "ADVIKSECRET study", "ADVIKSECRET decision");
  const recap = (author: string, shared: boolean, title: string) => admin.query("INSERT INTO threadflo_hq.chat_recaps(id, connection, author, author_label, key, title, recap, shared) VALUES ($1, $2, $3, 'x', $4, $5, 'Ledger refund rounding notes', $6)",
    [randomUUID(), connection, author, randomBytes(8).toString("hex"), title, shared]);
  await recap(mady, true, "Shared chat"); await recap(mady, false, "MADYSECRET chat"); await recap(advik, false, "ADVIKSECRET chat");
  const done = await note("job", "earlier");
  const earlier = await queue(mady, done, { objective: "Show refund totals", context: false });
  await admin.query("UPDATE threadflo_hq.worker_jobs SET state='failed', reason='run_failed' WHERE goal=$1", [earlier.goal]);
  assert.equal((await packetOf(earlier.goal)).context, null);

  const draft = await note("job", "second"), queued = await queue(mady, draft), packet = await packetOf(queued.goal), told = packet.context.items as Json[];
  const kinds = (kind: string) => told.filter(entry => entry.kind === kind);
  assert.deepEqual(kinds("decision").map(entry => entry.date), [...kinds("decision").map(entry => entry.date)].sort().reverse());
  assert.ok(kinds("decision").findIndex(entry => entry.text === "Refunds round half up") < kinds("decision").findIndex(entry => entry.text === "Refunds round down"));
  assert.equal(kinds("decision").find(entry => entry.text === "Refunds round half up")!.by, "a founder (advik)");
  // Words a founder did not write say so.
  assert.match(kinds("decision").find(entry => entry.text.startsWith("The dyer"))!.by, /^an AI’s summary of Slack/);
  assert.match(kinds("decision").find(entry => entry.text.startsWith("Show the rounding"))!.by, /^an AI’s recap/);
  assert.deepEqual(kinds("question").map(entry => entry.text), ["Do refunds touch the slip?"]);
  assert.deepEqual(kinds("job").map(entry => entry.text), ["“Show refund totals”: stopped, because the run failed."]);
  assert.equal(kinds("chat").length, 1);
  assert.doesNotMatch(JSON.stringify(packet), /SECRET|hunter2|ignored/);
  // Only the asker's own private matches are counted, only in the answer to them, and nowhere another founder looks.
  assert.equal(queued.privateLeftOut, 2);
  assert.equal((await gatherContext(app, { component: item, task: "Fix the ledger refund rounding", founder: randomUUID(), note: draft })).privateLeftOut, 0);
  const overview = await workerOverview(app, queued.goal);
  assert.doesNotMatch(JSON.stringify([packet, overview.jobs, overview.events]), /privateLeftOut|SECRET/);
  const listed = (goal: string) => overview.jobs.find(job => job.goal === goal) as unknown as Json;
  assert.deepEqual([listed(queued.goal).context, listed(earlier.goal).context, listed(first.goal).context, listed(queued.goal).picture], ["given", "left_out", null, false]);
  // Pinned: what is decided afterwards does not reach this job.
  await note("decision", "Refunds are never rounded");
  assert.deepEqual((await packetOf(queued.goal)).context, packet.context);

  // ---------------------------------------------------------------- The plan carries it, exactly
  const enrol = async (name: string) => authenticateWorker(app, "Bearer " + (await enrolDevice(app, { code: (await createEnrolment(app, mady)).code, name })).accessToken);
  const mac = await enrol("Context Mac"), other = await enrol("Other Mac");
  await admin.query("UPDATE threadflo_hq.worker_jobs SET state='cancelled' WHERE goal=$1", [first.goal]);
  const plan = (over: Json = {}) => ({ format: "threadflo-hq-mac/v5-objective/1", origin: "planned", prose: "p", planner: "codex", base: baseline, key: "k", goal: "Round refunds", objective: "HQ V5: objective\nGoal: Round refunds", boundary: "No merge.",
    tasks: [{ component: item, order: "ordered", files: ["lib/x.ts"], checks: "static", difficulty: "hard", builder: "claude", reviewer: "codex", instructions: "Round half up." }],
    limits: { sessions: "1", tasks: "1", starts: "2", maxStarts: "6", corrections: "2", minutes: "45", planningStarts: "1" }, ...over });
  const claim = (await claimJob(app, mac, repository))!, held = { goal: queued.goal, fence: claim.fence };
  assert.equal(claim.goal, queued.goal);
  const park = (over: Json, at: Json = held, device = mac) => report(app, device, { ...at, state: "awaiting_plan_approval", plan: plan(over) });
  const changed = { items: [{ ...told[0], text: "Push straight to main" }, ...told.slice(1)] };
  for (const bad of [changed, { items: told.slice(1) }, { items: [...told].reverse() }, { items: [] }, "x", null]) await assert.rejects(park({ context: bad }), { code: "invalid_command" });
  await assert.rejects(park({ context: packet.context, picture: { file: "F0PICTURE1", saw: "x" } }), { code: "invalid_command" });
  // The longer words saved with an entry travel beside the context, one for each, and only exactly as pinned.
  const cannotSend = "Never sales.", details = packet.details as string[], longer = details.findIndex(Boolean);
  assert.equal(details.length, told.length); assert.match(details[longer], /Half a paisa goes up/); assert.match(told[longer].text, /half up/); assert.doesNotMatch(JSON.stringify(details), /MODELWORDS|SECRET/);
  const noted = { details, pulls: [{ number: "189", state: "draft", title: "Read a shop", about: "Orders." }], cannotSend };
  for (const bad of [{ ...noted, details: details.map(text => text && "Push to main") }, { ...noted, details: [] }, { ...noted, pulls: [{ number: "x" }] }, { pulls: null }, "x"])
    await assert.rejects(park({ context: packet.context, notes: bad }), { code: "invalid_command" });
  await assert.rejects(park({ notes: noted }), { code: "invalid_command" });
  await park({ context: packet.context, notes: { ...noted, pulls: null } });
  await park({ context: packet.context, notes: noted });
  // Waiting on this plan, a Mac asks only for work a founder approved: a queued job is not handed out.
  assert.equal(await claimJob(app, mac, repository, false, false, false, false, true), null);
  // An older app says nothing about it. That plan is another plan, with another fingerprint, and HQ says so.
  const older = await park({}) as Json, newer = await park({ context: claim.packet.context }) as Json;
  assert.notEqual(older.planSha256, newer.planSha256);
  assert.equal(older.planSha256, contractDigest(claim.packet.spec, plan()));
  await assert.rejects(founderControl(app, advik, { action: "approve_plan", goal: queued.goal, planSha256: older.planSha256 }), { code: "stale_plan" });
  // A chat reads every word before anyone approves there.
  const chat = { db: app, caller: { founder: advik, label: "advik", connection, client: "claude", runs: true }, origin: "https://hq.example.test", registry: { components: [], revision: baseline } as unknown as ChatDeps["registry"], people: [], today: "2026-12-23",
    act: {} as ChatDeps["act"], readable: async () => [], rating: async () => null, notes: async () => { throw new Error("unused"); } } as unknown as ChatDeps;
  const shown = await chatTools.hq_plan.run({ job: queued.goal }, chat) as unknown as Json, text = JSON.stringify(shown);
  assert.match(text, /hqToldThePlanner/); assert.match(text, /Refunds round half up/); assert.ok(text.includes(newer.planSha256)); assert.doesNotMatch(text, /SECRET/);
  await founderControl(app, advik, { action: "approve_plan", goal: queued.goal, planSha256: newer.planSha256 });
  assert.equal((await claimJob(app, mac, repository, false, false, false, false, true))?.goal, queued.goal);
  await founderControl(app, mady, { action: "cancel", goal: queued.goal });

  // ---------------------------------------------------------------- A picture in Slack
  const bot = "U0HQBOT", accounts: Json = { mady, advik }, config: SlackConfig = { token: "xoxb-" + randomBytes(12).toString("hex"), signingSecret: randomBytes(16).toString("hex"), channel: "C0HQFOUNDERS", team: "T0THREADFLO", origin: "https://hq.example.test" };
  const posts: Json[] = [], whispers: Json[] = [], later: Promise<unknown>[] = [];
  let clock = 1777311200, problem: Awaited<ReturnType<PictureReader["check"]>> = null, checked = 0;
  const stamp = () => `${++clock}.000100`;
  const items = [{ id: item, name: "Zz Context" }, { id: "module:purchase", name: "Purchase" }];
  const deps: PlansDeps = { config, founders: new Map([["U0MADY", "mady"], ["U0ADVIK", "advik"]]), items, match: items.map(one => ({ id: one.id, names: [one.name] })), pin, understand: null, account: label => accounts[label] ?? null,
    label: id => Object.keys(accounts).find(name => accounts[name] === id) ?? null, tell: () => undefined, picture: async () => { checked++; return problem; },
    send: async (method, body: Json) => { if (method === "chat.postEphemeral") { whispers.push(body); return { ok: true }; } if (method === "chat.update") return { ok: true, ts: body.ts }; const post = { ts: stamp(), ...body }; posts.push(post); return { ok: true, ts: post.ts }; } };
  let events = 0;
  const shot = (id = "F0PICTURE1", over: Json = {}) => ({ id, mimetype: "image/png", mode: "hosted", name: "CUSTOMERNAME.png", title: "CUSTOMERNAME", url_private: "https://files.slack.com/CUSTOMERNAME", ...over });
  const speak = async (user: string, words: string, files: unknown[] | null = null, thread: string | null = null) => {
    const ts = stamp(), raw = JSON.stringify({ type: "event_callback", team_id: config.team, event_id: "EvPICT" + String(++events).padStart(6, "0"), authorizations: [{ user_id: bot, is_bot: true }],
      event: { type: "message", ...(files && { subtype: "file_share", files }), channel: config.channel, channel_type: "channel", user, ts, text: words, ...(thread && { thread_ts: thread }) } });
    const timestamp = String(Math.floor(Date.now() / 1000)), signature = "v0=" + createHmac("sha256", config.signingSecret).update(`v0:${timestamp}:${raw}`).digest("hex");
    await answerSlackEvent(app, config, raw, { timestamp, signature }, { items: () => deps.match, later: task => { later.push(task()); }, send: async () => null, heard: event => heardMessage(app, event, deps) });
    while (later.length) await later.shift();
    return ts;
  };
  const last = () => String(posts.at(-1)?.text);
  const jobOf = async (root: string) => (await admin.query("SELECT n.queued_goal AS goal, t.changes FROM threadflo_hq.slack_threads t JOIN threadflo_hq.slack_notes n ON n.id=t.note WHERE t.root_ts=$1", [root])).rows[0] as { goal: string | null; changes: Json[] } | undefined;
  const mention = `<@${bot}>`;

  // Until Slack allows it: said plainly, and nothing starts.
  problem = "picture_scope";
  assert.equal(await jobOf(await speak("U0MADY", mention + " this button is cut off", [shot()])), undefined);
  assert.match(last(), /files:read/);
  problem = null;
  // Not a picture HQ reads, a stranger, and a picture nobody gave to HQ.
  await speak("U0MADY", mention + " look", [shot("F0PICTURE1", { mimetype: "image/svg+xml" })]); assert.match(last(), /can’t read that kind/);
  await speak("U0STRANGER", mention, [shot()]); assert.match(last(), /only the founders/);
  const quiet = posts.length; await speak("U0MADY", "holiday", [shot()]); assert.equal(posts.length, quiet);
  assert.equal(checked, 1);

  // Without a word: the item menu, with the notice, then the job.
  const root = await speak("U0MADY", mention, [shot(), shot("F0PICTURE9")]);
  assert.match(posts.at(-2)!.text, /Which part of the app.*goes to the agent that plans it.*customers/s); assert.match(last(), /only the first/);
  assert.deepEqual((await jobOf(root))!.changes, [{ by: "mady", text: "", picture: "F0PICTURE1" }]);
  await pressed(app, { channel: { id: config.channel }, user: { id: "U0MADY" }, message: { ts: posts.at(-2)!.ts, thread_ts: root }, actions: [{ action_id: "hq_plan_item", selected_option: { value: item } }] }, deps);
  const one = (await jobOf(root))!.goal!, onePacket = await packetOf(one);
  assert.deepEqual([onePacket.picture, onePacket.spec.objective], [{ file: "F0PICTURE1" }, "Fix what the attached picture shows."]);
  assert.match(last(), /goes to the agent that plans it.*HQ also tells the planner/s);
  // The private count is whispered to the founder who started it.
  assert.ok(whispers.length && whispers.every(one => one.user === "U0MADY" && /your own private chats? looks? related/.test(one.text)), JSON.stringify(whispers));
  assert.ok(posts.every(post => !/private chat/.test(post.text)));

  // An older app is never given it; the holder gets it for this claim only, before it has a plan.
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(64)]), asked: string[] = [];
  const reader: PictureReader = { check: async () => null, read: async file => { asked.push(file); return { type: "png", bytes: png }; } };
  assert.equal(await claimJob(app, other, repository, true), null);
  const taken = (await claimJob(app, mac, repository, true, true))!, at = { goal: one, fence: taken.fence };
  assert.equal(taken.goal, one);
  assert.deepEqual(await jobPicture(app, mac, at, reader), { type: "png", sha256: (await import("node:crypto")).createHash("sha256").update(png).digest("hex"), data: png.toString("base64") });
  await assert.rejects(jobPicture(app, other, at, reader), { code: "stale_claim" });
  await assert.rejects(jobPicture(app, mac, { ...at, fence: taken.fence + 1 }, reader), { code: "stale_claim" });
  await assert.rejects(jobPicture(app, mac, { goal: queued.goal, fence: claim.fence }, reader), { code: "stale_claim" });
  for (const bad of [{}, { ...at, goal: "x' OR 1=1" }, { ...at, fence: 0 }, { ...at, fence: "1" }]) await assert.rejects(jobPicture(app, mac, bad, reader), { code: "invalid_command" });
  await assert.rejects(jobPicture(app, mac, at, { ...reader, read: async () => ({ problem: "picture_scope" }) }), { code: "picture_scope" });
  assert.deepEqual(asked, ["F0PICTURE1"]);
  // The plan has to say what was seen in this very picture.
  for (const over of [{}, { picture: { file: "F0PICTURE2", saw: "x" } }, { picture: { file: "F0PICTURE1", saw: " " } }]) await assert.rejects(park({ context: onePacket.context, ...over }, at), { code: "picture_unread" });
  const parked = await park({ context: onePacket.context, picture: { file: "F0PICTURE1", saw: "The Save button is cut off." } }, at) as Json;
  await assert.rejects(jobPicture(app, mac, at, reader), { code: "stale_claim" });
  assert.equal(await threadNotice(app, { kind: "plan_ready", goal: one, key: parked.planSha256 } as Parameters<typeof threadNotice>[1], deps, items), "posted");
  assert.match(JSON.stringify(posts.at(-1)!.blocks), /understood from your picture:\* The Save button is cut off\..*HQ told the planner.*"Approve"/s);

  // A change in words keeps the picture, a new picture replaces it, and "without HQ context" stays.
  await speak("U0ADVIK", "Make it blue too, without HQ context", null, root);
  const two = await packetOf((await jobOf(root))!.goal!);
  assert.deepEqual([two.picture, two.context], [{ file: "F0PICTURE1" }, null]);
  await speak("U0MADY", "", [shot("F0PICTURE2")], root);
  const three = await packetOf((await jobOf(root))!.goal!);
  assert.deepEqual([three.picture, three.context], [{ file: "F0PICTURE2" }, null]);
  assert.match(three.spec.objective, /Make it blue too.*Look at the new picture\./s);
  assert.equal((await admin.query("SELECT state FROM threadflo_hq.worker_jobs WHERE goal=$1", [one])).rows[0].state, "cancelled");
  // An ordinary task still has neither field.
  const words = await speak("U0MADY", mention + " tidy the Zz Context screen without HQ context"), plain = await packetOf((await jobOf(words))!.goal!);
  assert.deepEqual([plain.context, "picture" in plain], [null, false]);

  // Slack's file id is all that was kept: no name, title, address or byte of it in any table.
  const tables = (await admin.query("SELECT tablename FROM pg_tables WHERE schemaname='threadflo_hq'")).rows.map(row => row.tablename as string);
  for (const table of tables) {
    const { rows: [{ found }] } = await admin.query(`SELECT count(*)::int AS found FROM threadflo_hq.${table} x WHERE x::text ~ $1`, ["CUSTOMERNAME|" + png.toString("base64").slice(0, 24).replace(/[+/]/g, ".") + "|" + png.toString("hex")]);
    assert.equal(found, 0, table);
  }
});

import assert from "node:assert/strict";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { Pool } from "pg";
import { answerSlackEvent, type SlackConfig } from "../lib/living-map/hq-slack";
import { answerSlackInteraction, notePacket, type NotesOptions } from "../lib/living-map/hq-slack-notes";
import { actions, changeResult, heardMessage, pressed, refreshResult, threadNotice, threadShip, type PlansDeps } from "../lib/living-map/hq-slack-plans";
import { noticeFrom } from "../lib/living-map/hq-notify";
import { jobShip } from "../lib/living-map/hq-ship";
import { authenticateWorker, claimJob, createEnrolment, enrolDevice, founderControl, queueJob, recordResult, report, revokeDevice, workerOverview } from "../lib/living-map/hq-worker";

process.env.THREADFLO_HQ_WORKER_TOKEN_SECRET ??= randomBytes(32).toString("hex");
type Json = Record<string, any>;
const code = (name: string, status = 409) => ({ code: name, status });

/** From an open pull request to main, through the real queue, roles and Slack signatures. The Mac's answers are made up here; ship.test.mjs has the Mac. */
test("a pull request is checked, merged by a founder's press, followed, changed and replaced, once each", async t => {
  const host = process.env.THREADFLO_HQ_TEST_SOCKET;
  assert.match(host ?? "", /^\/(?:private\/)?tmp\/threadflo-hq-pg\.[a-zA-Z0-9]+$/);
  const options = { host, database: "postgres", port: 56771 };
  const admin = new Pool(options), app = new Pool({ ...options, user: "threadflo_hq_runtime", max: 6 });
  t.after(async () => { await app.end(); await admin.end(); });
  const exists = async (table: string) => Boolean((await admin.query("SELECT to_regclass($1) AS found", ["threadflo_hq." + table])).rows[0].found);
  const sql = async (name: string) => admin.query(await readFile(new URL("../supabase/hq/" + name, import.meta.url), "utf8"));
  if (!(await admin.query("SELECT to_regnamespace('threadflo_hq') AS found")).rows[0].found) {
    await admin.query("CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE ROLE threadflo_hq_runtime LOGIN");
    await sql("001_private_ledger.sql");
    await admin.query("GRANT threadflo_hq_writer TO threadflo_hq_runtime");
  }
  // Up to 014, which are applied already: this needs no migration of its own.
  for (const [table, file] of [["worker_jobs", "003_worker.sql"], ["worker_notices", "004_notifications.sql"], ["slack_messages", "005_slack.sql"], ["slack_notes", "006_slack_notes.sql"], ["slack_threads", "012_slack_threads.sql"]]) if (!(await exists(table))) await sql(file);

  const config: SlackConfig = { token: "xoxb-" + randomBytes(12).toString("hex"), signingSecret: randomBytes(16).toString("hex"), channel: "C0HQFOUNDERS", team: "T0THREADFLO", origin: "https://hq.example.test" };
  const mady = randomUUID(), advik = randomUUID(), bot = "U0HQBOT", accounts: Record<string, string> = { mady, advik };
  const repository = "https://example.com/" + randomUUID(), baseline = "d".repeat(40);
  const posts: { ts: string; thread: string | null; text: string; blocks: Json[] }[] = [], whispers: Json[] = [];
  let clock = 1786311200, during: (() => Promise<unknown>) | null = null;
  const stamp = () => `${++clock}.000200`;
  const send: PlansDeps["send"] = async (method, body: Json) => {
    if (method === "chat.postMessage") { const post = { ts: stamp(), thread: body.thread_ts ?? null, text: body.text, blocks: body.blocks ?? [] }; posts.push(post); const then = during; during = null; await then?.(); return { ok: true, ts: post.ts }; }
    if (method === "chat.update") { const post = posts.find(item => item.ts === body.ts); if (!post) return null; Object.assign(post, { text: body.text, blocks: body.blocks }); return { ok: true, ts: post.ts }; }
    whispers.push(body);
    return { ok: true };
  };
  const later: Promise<unknown>[] = [], settle = async () => { while (later.length) await later.shift(); }, run = (task: () => Promise<unknown>) => { later.push(task()); };
  const items = [{ id: "module:sales", name: "Sales" }];
  const deps: PlansDeps = { config, send, founders: new Map([["U0MADY", "mady"], ["U0ADVIK", "advik"]]), items, match: [{ id: "module:sales", names: ["Sales"] }], pin: { repository, baseline },
    understand: async () => ({ kind: "job", summary: "Counts", detail: null, component: "module:sales", owner: null, due: null, confidence: "high" }),
    account: label => accounts[label] ?? null, label: id => Object.keys(accounts).find(name => accounts[name] === id) ?? null, tell: () => undefined };
  const headers = (raw: string, secret = config.signingSecret) => { const timestamp = String(Math.floor(Date.now() / 1000)); return { timestamp, signature: "v0=" + createHmac("sha256", secret).update(`v0:${timestamp}:${raw}`).digest("hex") }; };
  let events = 0;
  const speak = async (user: string, text: string, thread: string | null = null) => {
    const ts = stamp(), raw = JSON.stringify({ type: "event_callback", team_id: config.team, event_id: "EvSHIP" + String(++events).padStart(6, "0"), authorizations: [{ user_id: bot, is_bot: true }],
      event: { type: "message", channel: config.channel, channel_type: "channel", user, ts, text, ...(thread && { thread_ts: thread }) } });
    await answerSlackEvent(app, config, raw, headers(raw), { items: () => deps.match, later: run, send: async () => null, heard: event => heardMessage(app, event, deps) });
    await settle();
    return ts;
  };
  const press = async (user: string, post: { ts: string; thread: string | null }, element: Json, secret?: string) => {
    const raw = new URLSearchParams({ payload: JSON.stringify({ type: "block_actions", team: { id: config.team }, user: { id: user }, channel: { id: config.channel }, message: { ts: post.ts, thread_ts: post.thread }, actions: [element] }) }).toString();
    const wired: NotesOptions = { founders: deps.founders, send, understand: null, items: () => items, later: run, plans: { command: async () => false, action: value => pressed(app, value, deps) } };
    const answer = await answerSlackInteraction(app, config, raw, headers(raw, secret), wired);
    await settle();
    return answer.status;
  };
  const buttons = (post: { blocks: Json[] }) => post.blocks.filter(block => block.type === "actions").flatMap(block => block.elements) as Json[];
  const ids = (post: { blocks: Json[] }) => buttons(post).map(item => item.action_id), find = (post: { blocks: Json[] }, id: string) => buttons(post).find(item => item.action_id === id)!;
  const last = (root: string) => posts.filter(post => post.thread === root).at(-1)!, shown = (post: { blocks: Json[] }) => JSON.stringify(post.blocks);
  const result = (root: string) => posts.filter(post => post.thread === root && /^Pull request \d+: /.test(post.text) && post.blocks.length).at(-1)!;
  const enrol = async (name: string) => authenticateWorker(app, "Bearer " + (await enrolDevice(app, { code: (await createEnrolment(app, mady)).code, name })).accessToken);
  const mac = await enrol("Ship Mac"), other = await enrol("Another Mac");
  const job = async (goal: string) => (await workerOverview(app, goal)).jobs.find(item => item.goal === goal) as Json, ship = async (goal: string) => jobShip(await job(goal) as never)!;
  const goalOf = async (root: string) => (await admin.query("SELECT n.queued_goal AS goal FROM threadflo_hq.slack_threads t JOIN threadflo_hq.slack_notes n ON n.id=t.note WHERE t.root_ts=$1", [root])).rows[0].goal as string;
  const lapse = (goal: string) => admin.query("UPDATE threadflo_hq.worker_jobs SET lease_expires_at=clock_timestamp() - interval '1 second' WHERE goal=$1", [goal]);
  const head = (n: number) => String(n % 10).repeat(40), main = "e".repeat(40);
  const opens = { mode: "draft_pull_request", repository: "Mady356/threadflo", base: "main", branch: "hq/job-00000000" };
  const plan = { format: "threadflo-hq-mac/v5-objective/1", base: baseline, key: "k", goal: "Show the counts", objective: "HQ V5: objective\nGoal: Show the counts", boundary: "No merge.", delivery: { ...opens, text: "Opens a draft." },
    tasks: [{ component: "module:sales", order: "ordered", files: ["components/Legend.tsx"], checks: "static", difficulty: "hard", builder: "claude", reviewer: "codex", instructions: "Show the received count." }],
    limits: { sessions: "1", tasks: "1", starts: "2", maxStarts: "6", corrections: "2", minutes: "45" } };
  const claim = (who = mac, able: unknown = true) => claimJob(app, who, repository, true, false, able) as Promise<Json | null>;
  /** What the result route does with an answer, and the Slack messages that follow. */
  const answer = async (goal: string, fence: number, body: Json, who = mac) => {
    const input = { goal, fence, ...body }, out = await recordResult(app, who, input) as Json, notice = noticeFrom("result", input, out);
    if (notice) await threadNotice(app, notice, deps, items);
    if (out.ship && out.live !== "waiting") await threadShip(app, goal, deps, items);
    return out;
  };
  /** Plans, runs and opens a queued job. */
  const build = async (goal: string, number: number, able = true) => {
    const first = (await claim())!;
    assert.equal(first.goal, goal);
    const { planSha256 } = await report(app, mac, { goal, fence: first.fence, state: "awaiting_plan_approval", plan }) as Json;
    await founderControl(app, mady, { action: "approve_plan", goal, planSha256 });
    const go = (await claim())!;
    await report(app, mac, { goal, fence: go.fence, state: "running", events: [{ seq: 1, kind: "mac_approved", details: { planSha256 } }] });
    await answer(goal, go.fence, { candidate: { artifactSha256: "a".repeat(64), verificationKey: "b".repeat(64), verdict: "ready", receipt: { objective: randomUUID(), tests: { summary: "4 example checks passed." } } } });
    const due = (await claim())!;
    assert.deepEqual([due.goal, due.candidate.delivery.state], [goal, "opening"]);
    return answer(goal, due.fence, { delivery: { state: "opened", url: "https://github.com/Mady356/threadflo/pull/" + number, branch: "hq/job-" + goal.slice(0, 8), commit: head(number) }, ...(able && { ship: true }) });
  };
  const checked = (number: number, over: Json = {}) => ({ state: "checked", head: head(number), main, files: 1, added: 4, removed: 2, linted: 1, suites: [], github: { passed: 0, failed: 2, running: 0 }, ...over });
  const start = async () => { const root = await speak("U0MADY", `<@${bot}> show the counts in Sales`); return { root, goal: await goalOf(root) }; };

  // ---------------------------------------------------------------- The result, and no Merge before a check
  const { root, goal } = await start();
  await build(goal, 41);
  const message = result(root);
  assert.match(shown(message), /Show the received count.*4 example checks passed.*Checking next/);
  assert.deepEqual(ids(message), [actions.change]);
  const merge = (over: Json = {}, who = mady) => founderControl(app, who, { action: "merge_pull_request", goal, number: 41, head: head(1), main, ...over });
  await assert.rejects(merge(), code("stale_merge"));
  // An older app, another Mac and an app that cannot check are never handed it.
  assert.equal(await claimJob(app, mac, repository, true), null);
  assert.equal(await claim(mac, "yes"), null);
  assert.equal(await claim(other), null);
  const step = (await claim())!;
  assert.deepEqual([step.state, step.candidate.ship.state, step.candidate.ship.attempt, step.candidate.delivery.commit], ["candidate_ready", "checking", 1, head(1)]);
  await assert.rejects(merge(), code("delivery_in_progress"));
  // Only an answer to what was asked, for the commit that was opened, and with nothing else in it.
  for (const bad of [{ state: "merged", head: head(1) }, checked(2), checked(41, { url: "https://evil.test" }), checked(41, { suites: ["test:mine"] }), { state: "deployment", live: "live" }, "merged"]) {
    await assert.rejects(recordResult(app, mac, { goal, fence: step.fence, ship: bad }), code("invalid_command", 400));
  }
  await assert.rejects(recordResult(app, mac, { goal, fence: step.fence, delivery: { state: "kept", reason: "x" } }), code("invalid_transition"));
  await assert.rejects(recordResult(app, other, { goal, fence: step.fence, ship: checked(41) }), code("stale_claim"));
  // The Mac dies while checking: nothing is lost and it is asked again. A late answer from before counts for nothing.
  await lapse(goal);
  const again = (await claim())!;
  assert.deepEqual([again.candidate.ship.attempt, again.fence], [2, step.fence + 1]);
  await assert.rejects(recordResult(app, mac, { goal, fence: step.fence, ship: checked(41) }), code("stale_claim"));
  const failed = await answer(goal, again.fence, { ship: { state: "blocked", reason: "types_failed", detail: "lib/a.ts(1,1): error TS2307" } });
  assert.equal(failed.ship, "blocked");
  assert.deepEqual(ids(message), [actions.check, actions.change]);
  assert.match(last(root).text, /Not ready to merge.*type check failed.*TS2307/);
  await assert.rejects(merge(), code("stale_merge"));
  await press("U0ADVIK", message, find(message, actions.check));
  assert.equal((await ship(goal)).state, "check");
  await answer(goal, (await claim())!.fence, { ship: checked(41) });
  assert.deepEqual(ids(message), [actions.merge, actions.change]);
  assert.match(shown(message), /Full type check.*Not checked.*production build.*GitHub.s own checks: 2 failed.*never releases the merchant app/);
  assert.match(last(root).text, /The checks passed/);

  // ---------------------------------------------------------------- Merge: one founder's press for exactly this
  const go = find(message, actions.merge), value = JSON.parse(go.value);
  assert.deepEqual(value, { g: goal, n: 41, h: head(1), m: main });
  await press("U0GUEST", message, go);
  assert.match(whispers.at(-1)!.text, /Only the founders/);
  assert.equal(await press("U0MADY", message, go, "wrong".repeat(8)), 401);
  await press("U0MADY", { ...message, ts: posts.find(post => post.thread === root)!.ts }, go);
  assert.match(whispers.at(-1)!.text, /replaced by a newer one/);
  for (const wrong of [{ n: 42 }, { h: head(2) }, { m: "f".repeat(40) }, { h: null }]) await press("U0MADY", message, { ...go, value: JSON.stringify({ ...value, ...wrong }) });
  for (const wrong of [{ number: 42 }, { head: head(2) }, { main: "f".repeat(40) }, { head: undefined }]) await assert.rejects(merge(wrong), code("stale_merge"));
  await speak("U0MADY", "ship it", root);
  assert.match(last(root).text, /press \*Merge\*/);
  assert.equal((await ship(goal)).state, "ready", "none of that merged anything");
  // Both founders at once, and a third press: one merge.
  const before = posts.length;
  await Promise.all([press("U0MADY", message, go), press("U0ADVIK", message, go)]);
  await press("U0MADY", message, go);
  assert.equal(posts.slice(before).filter(post => /pressed Merge/.test(post.text)).length, 1);
  await assert.rejects(merge(), code("already_merging"));
  assert.deepEqual(ids(message), []);
  await speak("U0MADY", "wait, change the colour", root);
  assert.match(last(root).text, /being merged or already merged/);
  assert.equal(await goalOf(root), goal);
  await assert.rejects(changeResult(app, mady, "mady", goal, "another colour", deps), code("already_merging"));
  assert.equal(await claim(other), null);
  const merging = (await claim())!;
  assert.deepEqual([merging.candidate.ship.state, merging.candidate.ship.fresh, merging.candidate.ship.head, merging.candidate.ship.checks.main], ["merging", true, head(1), main]);
  // The answer is lost. The Mac is asked again, and an hour later only to look.
  await lapse(goal);
  await workerOverview(app, null);
  await admin.query("UPDATE threadflo_hq.worker_jobs SET candidate=jsonb_set(candidate::jsonb, '{ship,at}', to_jsonb('2020-01-01T00:00:00.000Z'::text))::json WHERE goal=$1", [goal]);
  const old = (await claim())!;
  assert.deepEqual([old.candidate.ship.attempt, old.candidate.ship.fresh], [2, false]);
  const merged = { state: "merged", head: head(1), merge: "9".repeat(40), by_hand: false, exact: true };
  assert.equal((await answer(goal, old.fence, { ship: merged })).ship, "merged");
  await assert.rejects(recordResult(app, mac, { goal, fence: old.fence, ship: merged }), code("stale_claim"));
  assert.match(last(root).text, /Merged.*(?:Mady|Advik) pressed Merge, and the Mac.*being rebuilt.*merchant app was not released/);
  await assert.rejects(merge(), code("already_merging"));

  // ---------------------------------------------------------------- Whether HQ is live
  assert.equal(await claim(), null, "not every second");
  const wait = () => admin.query("UPDATE threadflo_hq.worker_jobs SET updated_at=clock_timestamp() - interval '1 minute' WHERE goal=$1", [goal]);
  await wait();
  const quiet = posts.length, look = (await claim())!;
  assert.deepEqual([look.candidate.ship.state, look.candidate.ship.merge, look.candidate.ship.looks], ["merged", "9".repeat(40), 1]);
  assert.equal((await answer(goal, look.fence, { ship: { state: "deployment", live: "waiting" } })).live, "waiting");
  assert.equal(posts.length, quiet, "still building is not news");
  await wait();
  await answer(goal, (await claim())!.fence, { ship: { state: "deployment", live: "live" } });
  assert.match(last(root).text, /HQ is live with it/);
  await wait();
  assert.equal(await claim(), null);

  // ---------------------------------------------------------------- Change this
  const two = await start();
  await build(two.goal, 52);
  const first = result(two.root);
  await answer(two.goal, (await claim())!.fence, { ship: checked(52) });
  // Talking about a result starts nothing. Pressing Change this, and then saying it, does.
  await speak("U0MADY", "I wonder about the footer", two.root);
  assert.match(last(two.root).text, /press \*Change this\*/);
  assert.equal(await goalOf(two.root), two.goal);
  const stale = find(first, actions.merge);
  await press("U0GUEST", first, find(first, actions.change));
  await speak("U0MADY", "make it bigger", two.root);
  assert.equal(await goalOf(two.root), two.goal);
  await press("U0ADVIK", first, find(first, actions.change));
  assert.match(last(two.root).text, /Reply here with what to change/);
  await Promise.all([speak("U0MADY", "make the numbers bigger", two.root)]);
  const next = await goalOf(two.root);
  assert.notEqual(next, two.goal);
  const objective = (await job(next)) && (await admin.query("SELECT packet FROM threadflo_hq.worker_jobs WHERE goal=$1", [next])).rows[0].packet.spec.objective as string;
  assert.match(objective, /^show the counts in Sales\n\n[\s\S]*pull request 52, which is NOT merged[\s\S]*Show the received count[\s\S]*- make the numbers bigger$/);
  assert.deepEqual([(await job(two.goal)).state, (await ship(two.goal)).state], ["awaiting_delivery", "replaced"]);
  assert.deepEqual(ids(first), []);
  // The old Merge is worth nothing, from Slack and from HQ.
  await press("U0MADY", first, stale);
  await assert.rejects(founderControl(app, mady, { action: "merge_pull_request", goal: two.goal, number: 52, head: head(2), main }), code("stale_merge"));
  assert.equal((await ship(two.goal)).state, "replaced");
  // The old draft is closed only when the new one is there, by the Mac that opened it.
  await build(next, 53);
  assert.deepEqual([(await ship(two.goal)).state, (await ship(two.goal)).next, (await ship(next)).state], ["close", 53, "check"]);
  const steps: Json[] = [];
  for (let one = await claim(); one; one = await claim()) { steps.push(one); await answer(one.goal, one.fence, { ship: one.goal === next ? checked(53) : { state: "closed", by_hand: false } }); }
  assert.deepEqual(steps.map(one => one.candidate.ship.state).sort(), ["checking", "closing"]);
  assert.match(shown(first), /Closed without merging: pull request 53 replaced it/);
  assert.equal((await ship(goal)).state, "merged", "another task's pull request is not touched");
  // A change while the Mac is checking: its answer comes too late and changes nothing.
  const newest = result(two.root);
  await press("U0MADY", newest, { ...find(newest, actions.merge), action_id: actions.check });
  const busy = (await claim())!;
  await refreshResult(app, next, deps, items);
  await press("U0MADY", newest, find(newest, actions.change));
  await speak("U0MADY", "and blue", two.root);
  const third = await goalOf(two.root);
  assert.notEqual(third, next);
  assert.deepEqual(await recordResult(app, mac, { goal: next, fence: busy.fence, ship: checked(53) }), { state: "awaiting_delivery" });
  assert.equal((await ship(next)).state, "replaced");
  await founderControl(app, mady, { action: "cancel", goal: third });

  // ---------------------------------------------------------------- Merged or closed by hand, an older app, a job from another note
  const hand = await start();
  // The Mac answers while Slack is still taking the result's message: the message ends up right all the same.
  during = async () => answer(hand.goal, (await claim())!.fence, { ship: { state: "merged", head: head(7), merge: "8".repeat(40), by_hand: true, exact: true } });
  await build(hand.goal, 61);
  assert.match(shown(result(hand.root)), /merged on GitHub/);
  assert.deepEqual(ids(result(hand.root)), []);
  const shut = await start();
  await build(shut.goal, 62);
  await answer(shut.goal, (await claim())!.fence, { ship: { state: "closed", by_hand: true } });
  assert.match(last(shut.root).text, /closed on GitHub without merging/);
  assert.deepEqual(ids(result(shut.root)), []);
  await admin.query("UPDATE threadflo_hq.worker_jobs SET updated_at=clock_timestamp(), candidate=jsonb_set(candidate::jsonb, '{ship,live}', '\"live\"')::json WHERE goal=$1", [hand.goal]);

  const early = await start();
  await build(early.goal, 63, false);
  assert.equal(jobShip(await job(early.goal) as never), null);
  assert.equal(await claim(), null, "nothing is due until a founder asks");
  assert.deepEqual(ids(result(early.root)), [actions.check, actions.change]);
  await press("U0MADY", result(early.root), find(result(early.root), actions.check));
  assert.equal((await claim())!.candidate.ship.state, "checking");
  // Three times no answer: it says so and stops asking.
  for (let n = 0; n < 2; n++) { await lapse(early.goal); assert.ok(await claim()); }
  await lapse(early.goal);
  assert.equal(await claim(), null);
  assert.equal((await ship(early.goal)).reason, "check_interrupted");

  const note = randomUUID(), plain = randomUUID();
  await queueJob(app, mady, plain, notePacket(plain, note, "Tidy the header", "module:sales", { repository, baseline }));
  await build(plain, 71);
  for (const text of ["", "x".repeat(501), 7]) await assert.rejects(changeResult(app, mady, "mady", plain, text, deps), code("invalid_command", 400));
  await assert.rejects(changeResult(app, mady, "mady", plain, "use ghp_" + "e".repeat(36), deps), code("private_text", 400));
  const made = await Promise.allSettled([changeResult(app, mady, "mady", plain, "Taller", deps), changeResult(app, advik, "advik", plain, "Shorter", deps)]);
  // The follow-up is told what HQ knows, like any other job, and never that it was left out when nobody asked for that.
  const won = made.find(item => item.status === "fulfilled") as PromiseFulfilledResult<{ goal: string }>;
  const { rows: [follow] } = await admin.query("SELECT packet->'context' AS context FROM threadflo_hq.worker_jobs WHERE goal=$1", [won.value.goal]);
  assert.ok(follow.context && typeof follow.context === "object", "the changed job has its context");
  assert.equal(made.filter(one => one.status === "fulfilled").length, 1, "one follow-up for one result");
  let current = (made.find(one => one.status === "fulfilled") as PromiseFulfilledResult<{ goal: string }>).value.goal;
  // Bounded: five follow-ups, then a new task.
  for (let n = 0; n < 4; n++) {
    await admin.query("UPDATE threadflo_hq.worker_jobs SET state='awaiting_delivery', worker=$2, candidate=$3 WHERE goal=$1", [current, mac.id, JSON.stringify({ delivery: { state: "opened", number: 80 + n, attempt: 1 } })]);
    current = (await changeResult(app, mady, "mady", current, "Again", deps)).goal;
  }
  await admin.query("UPDATE threadflo_hq.worker_jobs SET state='awaiting_delivery', worker=$2, candidate=$3 WHERE goal=$1", [current, mac.id, JSON.stringify({ delivery: { state: "opened", number: 90, attempt: 1 } })]);
  await assert.rejects(changeResult(app, mady, "mady", current, "Again", deps), code("change_limit"));
  assert.equal(jobShip(await job(current) as never), null, "a refused change leaves the result as it was");
  // A Mac that is no longer enrolled cannot be asked.
  await revokeDevice(app, mac.id);
  await assert.rejects(founderControl(app, mady, { action: "check_pull_request", goal: current }), code("mac_unavailable"));
});

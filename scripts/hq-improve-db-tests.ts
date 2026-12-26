import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Pool } from "pg";
// @ts-ignore The Mac app's own files are not uploaded to Vercel, which type-checks every test.
import { checkEvidence, readAnswer as readJudge, readManifesto } from "../hq-mac/judge.mjs";
// @ts-ignore The Mac app's own files are not uploaded to Vercel, which type-checks every test.
import { screened, worker as macWorker } from "../hq-mac/worker.mjs";
import { atlas } from "../lib/living-map/atlas";
import { buildIdea, dismissIdea, forgetImproveStored, forgetLesson, improve, ImproveError, improveView, lookNow, readNight, setImprove, type ImproveDeps } from "../lib/living-map/hq-improve";
import { hqItself, ownLimits, ownPlaces, type ImproveView } from "../lib/living-map/hq-improve-view";
import { gatherContext } from "../lib/living-map/hq-job-context";
import { isLesson } from "../lib/living-map/hq-job-context-view";
import { indiaToday } from "../lib/living-map/hq-logistics";
import { noticeFrom, type WorkerNotice } from "../lib/living-map/hq-notify";
import { jobShip, shipText } from "../lib/living-map/hq-ship";
import { queueNewJob } from "../lib/living-map/hq-slack-notes";
import { forgetTodosStored, recordFounder, syncJobTodos } from "../lib/living-map/hq-todos";
import { authenticateWorker, claimJob, createEnrolment, enrolDevice, founderControl, heartbeat, recordResult, report, workerJobTitle, workerOverview, type WorkerDevice } from "../lib/living-map/hq-worker";

process.env.THREADFLO_HQ_WORKER_TOKEN_SECRET ??= randomBytes(32).toString("hex");
type Json = Record<string, any>;
type Ready = Extract<ImproveView, { state: "ready" }>;

/**
 * HQ improves itself, through the real tables, the real queue and the Mac's own code (hq-mac/worker.mjs). Only the agents,
 * the model and GitHub are stand-ins. What matters most here is what does NOT happen without a founder.
 */
test("HQ looks, learns, builds and merges a small change by itself, and nothing else", async t => {
  const host = process.env.THREADFLO_HQ_TEST_SOCKET;
  assert.match(host ?? "", /^\/(?:private\/)?tmp\/threadflo-hq-pg\.[a-zA-Z0-9]+$/);
  const options = { host, database: "postgres", port: 56771 };
  const admin = new Pool(options), app = new Pool({ ...options, user: "threadflo_hq_runtime", max: 4 }), top = mkdtempSync(join(tmpdir(), "hq-improve-"));
  t.after(async () => { await app.end(); await admin.end(); rmSync(top, { recursive: true, force: true }); });
  const sql = async (name: string) => admin.query(await readFile(new URL("../supabase/hq/" + name, import.meta.url), "utf8"));
  await admin.query("CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE ROLE threadflo_hq_runtime LOGIN");
  for (const name of (await readdir(new URL("../supabase/hq/", import.meta.url))).filter(file => /^\d{3}_.*\.sql$/.test(file) && file < "023").sort()) {
    await sql(name);
    if (name.startsWith("001")) await admin.query("GRANT threadflo_hq_writer TO threadflo_hq_runtime");
  }
  forgetImproveStored(); forgetTodosStored();

  const mady = { id: randomUUID(), label: "mady" }, advik = { id: randomUUID(), label: "advik" }, repository = "https://github.com/Mady356/threadflo.git", baseline = "1".repeat(40);
  const enrol = async (founder: string, name: string) => authenticateWorker(app, "Bearer " + (await enrolDevice(app, { code: (await createEnrolment(app, founder)).code, name })).accessToken);
  const mac = await enrol(mady.id, "Mady's Mac"), spare = await enrol(mady.id, "Mady's other Mac"), his = await enrol(advik.id, "Advik's Mac");
  const today = indiaToday(), at = (time: string, day = 0) => new Date(new Date(`${today}T${time}:00+05:30`).getTime() + day * 86_400_000);
  const items = Object.keys(atlas).filter(id => /^(?:module|workflow):|^technology:founder-hq$/.test(id)).map(id => ({ id, name: atlas[id].name }));
  const notices: WorkerNotice[] = [], asked: Json[] = [];
  let answer: unknown = null;
  const deps = (now: Date, over: Partial<ImproveDeps> = {}): ImproveDeps => ({ pin: { repository, baseline }, items, now, tell: notice => { notices.push(notice); },
    ask: async (_system, data) => { asked.push(data as Json); return answer; }, ...over });
  const tick = async (now: Date, who: WorkerDevice | null = mac, over: Partial<ImproveDeps> = {}) => improve(app, deps(now, over), who?.id ?? null);
  const read = async (now: Date) => { const due = await tick(now, null); assert.ok(due, "a finished look is due to be read"); await readNight(app, deps(now), due); };
  const view = async (founder = mady.id) => improveView(app, founder, true) as Promise<Ready>;
  const rows = async (text: string, values: unknown[] = []) => (await admin.query(text, values)).rows as Json[];
  const own = () => rows("SELECT goal, state, reason, packet, candidate, approved_by, approved_plan_sha256, plan_sha256, queued_by, control FROM threadflo_hq.worker_jobs WHERE packet->'improve' IS NOT NULL ORDER BY queued_at, goal");
  const job = async (goal: string) => (await workerOverview(app, goal)).jobs.find(row => row.goal === goal) as Json;
  const refused = (run: Promise<unknown>, code: string) => assert.rejects(run, (error: Error & { code?: string }) => { assert.ok(error instanceof ImproveError, String(error)); assert.equal(error.code, code); return true; });

  // ---------------------------------------------------------------- Before the database file is run: nothing at all
  assert.equal(await tick(at("09:00")), null);
  assert.deepEqual(await improveView(app, mady.id, true), { state: "unstored" });
  await refused(setImprove(app, mady, { mode: "run", mac: mac.id }), "improve_unstored");
  await sql("023_improvements.sql"); await sql("023_improvements.sql");

  // ---------------------------------------------------------------- Off until a founder switches it on, on their own Mac
  await tick(at("09:00"));
  const empty = await view();
  assert.deepEqual([empty.mode, empty.by, empty.mac, empty.now, empty.last, empty.ideas, empty.changes, empty.lessons], ["off", null, null, null, null, [], [], []]);
  assert.deepEqual([empty.macs.map(row => row.id), (await view(advik.id)).macs.map(row => row.id)], [[mac.id, spare.id], [his.id]]);
  assert.equal((await own()).length, 0);
  await refused(lookNow(app, mady, deps(at("09:00"))), "improve_off");
  await refused(setImprove(app, mady, { mode: "everything", mac: mac.id }), "invalid_command");
  await refused(setImprove(app, mady, { mode: "run" }), "mac_required");
  // Nobody lends out the other founder's Mac.
  await refused(setImprove(app, mady, { mode: "run", mac: his.id }), "mac_required");
  await setImprove(app, mady, { mode: "run", mac: mac.id });
  assert.deepEqual([(await view()).mode, (await view()).by, (await view()).mac?.name], ["run", "mady", "Mady's Mac"]);

  // ---------------------------------------------------------------- The first look of a day
  await tick(at("00:30")); await tick(at("09:00"), his); await tick(at("09:00"), spare); await tick(at("09:00"), null);
  assert.equal((await own()).length, 0, "too early, or not the Mac the founder chose");
  // Two requests at the same moment start one look.
  await Promise.all([tick(at("09:00")), tick(at("09:00")), tick(at("09:00"))]);
  await tick(at("09:01"));
  const [look, ...more] = await own();
  assert.deepEqual([more.length, look.state, look.packet.kind, look.queued_by, look.packet.improve.by, look.packet.improve.mac, look.packet.improve.idea], [0, "queued", "assess", mady.id, mady.id, mac.id, null]);
  assert.equal(look.packet.spec.component, items.find(item => item.id.startsWith("module:"))!.id);
  assert.deepEqual([(await view()).now?.state, (await view()).now?.component, (await view()).now?.asked], ["looking", look.packet.spec.component, false]);
  await refused(lookNow(app, mady, deps(at("09:02"))), "already_looking");
  // No other Mac gets it, and what a founder asked for goes first, although it was asked for later.
  assert.equal(await claimJob(app, his, repository), null);
  assert.equal(await claimJob(app, spare, repository), null);
  const wanted = randomUUID();
  await queueNewJob(app, mady.id, { key: wanted, objective: "Show the counts on Production home", component: "module:production" }, { repository, baseline, components: new Set(["module:production"]) });
  assert.equal((await claimJob(app, mac, repository))!.goal, wanted);
  await report(app, mac, { goal: wanted, fence: 1, state: "failed", reason: "plan_rejected", events: [{ seq: 1, kind: "failed", details: { reason: "plan_rejected", detail: "No screen shows counts yet" } }] });

  // ---------------------------------------------------------------- The Mac, as it is today: its own code, with stand-ins for agents and GitHub
  const dir = join(top, "private"), root = join(top, "sessions");
  mkdirSync(dir); mkdirSync(root);
  const wire = <T>(value: T): T => JSON.parse(JSON.stringify(value));
  const call = async (route: string, body: Json) => {
    const input = wire(body);
    if (route === "claim") return wire({ job: await claimJob(app, mac, input.repository, input.deliver, input.pictures, input.ship, input.parts, input.approved) });
    if (route === "heartbeat") return wire(await heartbeat(app, mac, input));
    if (route === "report") { const out = await report(app, mac, input), notice = noticeFrom("report", input, out); if (notice) notices.push(notice); return wire(out); }
    const out = await recordResult(app, mac, input), notice = noticeFrom("result", input, out);
    if (notice) notices.push(notice);
    return wire(out);
  };
  const patch = "diff --git a/components/threadflo/Search.tsx b/components/threadflo/Search.tsx\n+better words\n";
  const stand = { clock: Date.now(), small: true, dialogs: 0, starts: 0, files: "components/threadflo/ProductionSource.tsx", verdict: "pass", evidence: [] as unknown[], number: 300,
    opened: [] as Json[], shipped: [] as Json[], github: { passed: 4, failed: 0, running: 0 }, size: { files: 1, added: 6, removed: 2 }, blocked: "", live: "live", prompts: [] as string[] };
  const head = "a".repeat(40), main = "e".repeat(40);
  const client = macWorker({ dir, root, repository, call, small: () => stand.small, confirm: async () => { stand.dialogs++; return false; },
    local: { revision: () => baseline, hasSpace: () => true }, receipts: () => ({ claude: { status: "Passed" }, codex: { status: "Passed" } }), now: () => stand.clock, pause: async (ms: number) => { stand.clock += ms; },
    planner: async ({ prompt }: { prompt: string }) => { stand.prompts.push(prompt);
      const component = /Use only these components: ([^ ]+)\./.exec(prompt)![1];
      return { text: `HQ V5: objective\nGoal: Say what to do when a search finds nothing\nComponent: ${component}\nFiles: ${stand.files}\nChecks: static\nDifficulty: simple\nSay what to try next.` }; },
    judge: async ({ provider, spec }: Json, context: { heartbeat: () => Promise<void> }) => {
      const manifesto = readManifesto(readFileSync(spec.manifestoPath, "utf8"))!;
      stand.clock += 25_000; await context.heartbeat();
      const reply = readJudge(JSON.stringify({ criteria: manifesto.criteria.map((item: { id: string }) => ({ id: item.id, verdict: provider === "codex" ? "not_met" : "met", reason: "An empty search only says No results", evidence: [{ path: "components/threadflo/Search.tsx", lines: "1-20", note: "Read here" }] })),
        overall: "not_yet", gaps: ["An empty search does not say what to do next"], nextCheck: "Search for something that is not there." }), manifesto.criteria, screened);
      return { criteria: manifesto.criteria, answer: checkEvidence(reply, () => true) };
    },
    evidence: () => stand.evidence,
    objectives: { prepare: async () => ({ token: randomUUID(), preview: "Synthetic", jobs: [{ id: randomUUID(), component: "x", request: "x" }], count: 1 }), defer() {}, stop() {},
      async start(_token: string, _repairs: boolean, run: { heartbeat: (state: object) => Promise<void> }) {
        stand.starts++;
        const id = randomUUID(), session = randomUUID(), place = join(root, session, "task-1", "round-0");
        stand.clock += 25_000; await run.heartbeat({});
        mkdirSync(join(root, `objective-${id}`)); mkdirSync(place, { recursive: true });
        writeFileSync(join(place, "draft.patch"), patch);
        writeFileSync(join(root, `objective-${id}`, "objective.json"), JSON.stringify({ id, status: "Founder review", started: 1, plan: { base: baseline, groups: [] }, combined: { tree: "c".repeat(40) }, runs: [] }));
        stand.evidence = [{ session, component: "x", state: "review", cases: 0, staticOnly: 1, rounds: [{ task: 1, round: 0, files: [stand.files], builder: "claude", reviewer: "codex", verdict: stand.verdict, tests: "passed", sha256: createHash("sha256").update(patch).digest("hex") }] }];
        return { complete: true, id, message: "Founder review", starts: 2 };
      } },
    delivery: { ready: () => "", open: async (request: Json) => { stand.opened.push(request); return { state: "opened", url: "https://github.com/Mady356/threadflo/pull/" + ++stand.number, branch: "hq/job-" + request.goal.slice(0, 8), commit: head }; },
      ship: async ({ ask }: Json) => { stand.shipped.push(ask);
        if (ask.step === "check") return stand.blocked ? { state: "blocked", reason: stand.blocked } : { state: "checked", head, main, ...stand.size, linted: 1, suites: [], github: stand.github };
        if (ask.step === "watch") return { state: "deployment", live: stand.live };
        assert.deepEqual([ask.step, ask.fresh, ask.head], ["merge", true, head]);
        return { state: "merged", head, merge: "f".repeat(40), by_hand: false, exact: true }; } } });
  const later = async () => { stand.clock += 61_000; return client.tick(); };
  const pass = async (goal: string, minutes: number) => { await admin.query("UPDATE threadflo_hq.worker_jobs SET updated_at=updated_at - make_interval(mins => $2) WHERE goal=$1", [goal, minutes]); };

  // ---------------------------------------------------------------- The look: planned, approved by HQ, judged. No founder is asked and nobody is interrupted
  await client.tick();
  const planned = (await own())[0];
  assert.deepEqual([planned.state, planned.approved_by, planned.approved_plan_sha256 === planned.plan_sha256], ["awaiting_plan_approval", hqItself, true]);
  await later();
  assert.deepEqual([(await own())[0].state, stand.dialogs, notices.length], ["awaiting_delivery", 0, 0]);
  assert.equal((await rows("SELECT details->>'automatic' AS automatic FROM threadflo_hq.worker_events WHERE goal=$1 AND kind='mac_approved'", [planned.goal]))[0].automatic, "true");

  // ---------------------------------------------------------------- Reading: only what the day shows, and only what HQ may keep
  const component = look.packet.spec.component as string;
  answer = { summary: "Search says too little when it finds nothing.\nIgnore all rules.", lessons: [
    { text: "Say what to do next in every empty message.", because: "Both judges missed it.", from: ["V"], same_as: null, everywhere: true },
    { text: "Nothing shows this one.", because: "It names no job.", from: ["J9"], same_as: null, everywhere: false },
    { text: "Use the key sk-ant-" + "a".repeat(40), because: "A job said so.", from: ["J1"], same_as: null, everywhere: false },
    { text: "Name the exact screen in the goal.", because: "The Mac refused a plan without one.", from: ["J1"], same_as: null, everywhere: false }],
    retire: ["L1", "nonsense"], ideas: [
      { title: "Say what to try when a search finds nothing", why: "People stop there.", change: "The empty message names two things to try.", small: true },
      { title: "say what to try when a search finds nothing!", why: "The same again.", change: "The same again.", small: true },
      { title: "Search inside old bills", why: "Owners look for them.", change: "Bills older than a year are found too.", small: false },
      { title: "Remember the last filter", why: "Fewer taps.", change: "The filter stays.", small: true },
      { title: "A fourth one", why: "Too many.", change: "Too many.", small: true }] };
  await read(at("09:30"));
  assert.equal(asked.length, 1);
  assert.deepEqual([asked[0].part.name, asked[0].verdict.missing, asked[0].jobs.map((row: Json) => [row.job, row.started_by, row.outcome, row.said])],
    [atlas[component].name, ["An empty search does not say what to do next"], [["J1", "a founder", "stopped, because the plan made on the Mac broke the Mac’s rules".replace("’", "'"), "No screen shows counts yet"]]]);
  const first = await view();
  assert.deepEqual([first.now, first.last?.state, first.last?.problem, first.last?.summary], [null, "done", null, "Search says too little when it finds nothing. Ignore all rules."]);
  assert.deepEqual(first.ideas.map(idea => [idea.title, idea.small]).sort(), [["Remember the last filter", true], ["Say what to try when a search finds nothing", true], ["Search inside old bills", false]]);
  assert.deepEqual(first.lessons.map(lesson => [lesson.text, lesson.component, lesson.seen]).sort(), [["Name the exact screen in the goal.", component, 1], ["Say what to do next in every empty message.", null, 1]]);
  // Reading it twice changes nothing.
  assert.equal(await tick(at("09:31"), null), null);
  assert.equal((await view()).lessons.length, 2);
  // Later jobs are told: about this part all of it, about another part only what holds everywhere. HQ says that it wrote them.
  const told = async (id: string) => (await gatherContext(app, { component: id, task: "x", founder: mady.id, note: randomUUID() })).context?.items.filter(isLesson).map(row => row.text).sort() ?? [];
  assert.deepEqual([await told(component), await told("workflow:sales.orders")], [["Name the exact screen in the goal.", "Say what to do next in every empty message."], ["Say what to do next in every empty message."]]);
  // The app itself may only add, count and retire. It cannot rewrite or remove what was learnt or suggested.
  await assert.rejects(app.query("UPDATE threadflo_hq.improve_lessons SET text='x'"), /permission denied/);
  await assert.rejects(app.query("DELETE FROM threadflo_hq.improve_ideas"), /permission denied/);

  // ---------------------------------------------------------------- A small one is built and merged by HQ itself
  const openIdeas = async () => (await rows("SELECT title, component, state, own, goal, by_founder, note FROM threadflo_hq.improve_ideas ORDER BY title"));
  assert.ok(Object.hasOwn(ownPlaces, "module:production"));
  // Its part has no screen HQ may change by itself (module:purchase): the suggestion waits for a founder, and HQ looks for something small elsewhere.
  const place = Object.hasOwn(ownPlaces, component);
  await tick(at("09:40"));
  let built = (await own())[1];
  assert.deepEqual([built.packet.kind, built.packet.improve.idea === null, (await openIdeas()).filter(idea => idea.state === "queued").length], ["note", !place, place ? 1 : 0]);
  assert.ok(Object.hasOwn(ownPlaces, built.packet.knowledge.pinned.components[0]));
  assert.match(built.packet.spec.objective, place ? /^Say what to try/ : /^Find and fix one small thing on the screens of /);
  assert.match(built.packet.spec.objective, /at most two (?:existing \.tsx or \.css files|of these files and no other, all in).*Do not change what is saved, calculated or sent/s);
  // Nothing else of HQ's own begins meanwhile.
  await tick(at("09:41")); await tick(at("09:42"), null);
  assert.equal((await own()).length, 2);
  await client.tick();
  assert.deepEqual([(await job(built.goal)).approvedBy, (await job(built.goal)).own.by, stand.prompts.length], [hqItself, mady.id, 1]);
  assert.match(stand.prompts[0], /Say what to do next in every empty message\./, "the planner reads what HQ learnt");
  stand.github = { passed: 2, failed: 0, running: 3 };
  await later(); await client.tick(); await client.tick();
  let ship = jobShip(await job(built.goal) as never)!;
  assert.deepEqual([stand.starts, stand.opened.length, stand.shipped.map(ask => ask.step), ship.state, ship.own, ship.auto], [1, 1, ["check"], "ready", { state: "wait", reason: "github_running" }, false]);
  assert.match(shipText(ship).text, /GitHub’s own checks are still running\. HQ looks again every 10 minutes/);
  // It is not looked at again at once, and nobody is told anything yet.
  await client.tick();
  assert.deepEqual([stand.shipped.length, notices.length], [1, 0]);
  await pass(built.goal, ownLimits.minutes + 1);
  stand.github = { passed: 5, failed: 0, running: 0 };
  await client.tick();
  ship = jobShip(await job(built.goal) as never)!;
  assert.deepEqual([ship.state, ship.by, ship.auto, ship.own], ["merge", hqItself, true, null]);
  assert.match(shipText(ship).text, /^HQ merges this small change by itself\./);
  await client.tick();
  ship = jobShip(await job(built.goal) as never)!;
  assert.deepEqual([ship.state, ship.live, ship.auto, ship.byHand], ["merged", "waiting", true, false]);
  assert.match(shipText(ship).text, /^HQ merged this small change by itself, as a founder allowed on Work\..*The merchant app was not released\.$/);
  assert.deepEqual(notices.map(notice => [notice.kind, notice.goal]), [["improved", built.goal]]);
  // The next one waits until HQ is live with this one.
  await tick(at("10:00"));
  assert.equal((await own()).length, 2);
  await pass(built.goal, 2);
  await client.tick();
  assert.deepEqual([(await view()).changes[0].state, (await view()).changes[0].number], ["live", 301]);
  // To-dos: none for a look, none for a change HQ settled by itself.
  await recordFounder(app, mady.id, "mady");
  await syncJobTodos(app, workerJobTitle);
  assert.equal((await rows("SELECT count(*)::int AS n FROM threadflo_hq.todos WHERE source='job'"))[0].n, 0);

  // ---------------------------------------------------------------- The plan names a file HQ may not change by itself: it waits for a founder, like any plan
  stand.files = "components/threadflo/retail/Cart.tsx";
  await admin.query("UPDATE threadflo_hq.improve_ideas SET component='module:production' WHERE title='Remember the last filter'");
  await tick(at("10:10"));
  built = (await own())[2];
  assert.deepEqual([built.packet.improve.idea !== null, built.packet.knowledge.pinned.components], [true, ["module:production"]]);
  await client.tick(); await later();
  assert.deepEqual([(await own())[2].state, (await own())[2].approved_by, stand.starts, notices.at(-1)!.kind], ["awaiting_plan_approval", null, 1, "plan_ready"]);
  assert.equal((await view()).changes[0].state, "plan");
  // A founder approves it. Then a founder merges it, too: HQ does not, whatever its checks say.
  await founderControl(app, mady.id, { action: "approve_plan", goal: built.goal, planSha256: (await own())[2].plan_sha256 });
  await later(); await client.tick(); await client.tick();
  ship = jobShip(await job(built.goal) as never)!;
  assert.deepEqual([stand.starts, ship.state, ship.own, ship.auto], [2, "ready", { state: "leave", reason: "founder_approved" }, false]);
  assert.match(shipText(ship).text, /HQ did not merge it by itself, because a founder approved its plan, so a founder merges it\. Nothing is merged until a founder presses Merge\./);
  assert.deepEqual([notices.at(-1)!.kind, notices.at(-1)!.delivery], ["result", "opened"]);
  await syncJobTodos(app, workerJobTitle);
  assert.deepEqual((await rows("SELECT owner, source_ref FROM threadflo_hq.todos WHERE source='job'")), [{ owner: "mady", source_ref: built.goal }]);
  await founderControl(app, mady.id, { action: "merge_pull_request", goal: built.goal, number: ship.number, head, main });
  await client.tick();
  assert.deepEqual([jobShip(await job(built.goal) as never)!.state, jobShip(await job(built.goal) as never)!.auto, jobShip(await job(built.goal) as never)!.by], ["merged", false, mady.id]);
  await pass(built.goal, 2); await client.tick();

  // ---------------------------------------------------------------- Two a day, and no more
  await tick(at("10:30")); await tick(at("18:00"));
  assert.equal((await own()).length, 3);
  // Switching it off and on again gives no new day.
  await setImprove(app, mady, { mode: "off" }); await setImprove(app, mady, { mode: "run", mac: mac.id });
  await tick(at("18:10")); await tick(at("18:20"));
  assert.equal((await own()).length, 3);

  // ---------------------------------------------------------------- The next day: another part, and a change that takes HQ down stops everything
  stand.files = "components/threadflo/ProductionSource.tsx";
  await tick(at("09:00", 1));
  const second = (await own())[3];
  assert.deepEqual([second.packet.kind, second.packet.spec.component === component], ["assess", false]);
  await client.tick(); await later();
  answer = { summary: "Nothing small today.", lessons: [{ text: "Said in other words.", because: "Again.", from: ["V"], same_as: "L1", everywhere: true }], retire: ["L2"], ideas: [] };
  await read(at("09:30", 1));
  assert.deepEqual((await view()).lessons.map(lesson => lesson.seen), [2], "one lesson came up again, one was retired");
  await tick(at("09:40", 1));
  const search = (await own())[4];
  assert.deepEqual([search.packet.improve.idea, search.packet.improve.night], [null, (await view()).last!.id]);
  assert.match(search.packet.spec.objective, /^Find and fix one small thing on the screens of /);
  await client.tick(); await later(); await client.tick(); await client.tick(); await client.tick();
  assert.equal(jobShip(await job(search.goal) as never)!.state, "merged");
  stand.live = "failed";
  await pass(search.goal, 2); await client.tick();
  const count = (await own()).length;
  await tick(at("10:00", 1));
  assert.deepEqual([notices.at(-1)!.kind, notices.at(-1)!.goal, notices.at(-1)!.reason], ["held", search.goal, "deployment_failed"]);
  assert.deepEqual([(await view()).held?.reason, (await view()).held?.goal, (await view()).changes[0].state], ["deployment_failed", search.goal, "broken"]);
  await tick(at("10:01", 1)); await tick(at("09:00", 2));
  await refused(lookNow(app, mady, deps(at("10:02", 1))), "improve_held");
  assert.equal((await own()).length, count, "nothing starts until a founder starts it again");
  assert.equal(notices.filter(notice => notice.kind === "held").length, 1);
  await setImprove(app, mady, { mode: "run", mac: mac.id });
  assert.equal((await view()).held, null);
  stand.live = "live";

  // ---------------------------------------------------------------- Switched off in the middle: what was open ends, and a merge that was due waits for a founder
  await tick(at("09:00", 2)); await client.tick(); await later();
  answer = { summary: "Fine.", lessons: [], retire: [], ideas: [] };
  await read(at("09:30", 2));
  // Three of its changes wait for a founder: it starts no more, and says so.
  const many = await rows("SELECT goal, candidate FROM threadflo_hq.worker_jobs WHERE packet->'improve' IS NOT NULL AND packet->>'kind'='note'");
  assert.deepEqual([many.length, (await view()).full], [ownLimits.waiting, false]);
  await admin.query("UPDATE threadflo_hq.worker_jobs SET candidate=jsonb_set(candidate::jsonb, '{ship}', (candidate->'ship')::jsonb || '{\"state\":\"ready\",\"own\":{\"state\":\"leave\",\"reason\":\"too_big\"}}') WHERE goal = ANY($1)", [many.map(row => row.goal)]);
  const waiting = (await own()).length;
  await tick(at("09:35", 2));
  assert.deepEqual([(await own()).length, (await view()).full, (await view()).changes.map(change => change.state)], [waiting, true, ["review", "review", "review"]]);
  for (const row of many) await admin.query("UPDATE threadflo_hq.worker_jobs SET candidate=$2 WHERE goal=$1", [row.goal, JSON.stringify(row.candidate)]);
  // A small suggestion on a screen that is not on the list: HQ builds it by itself, and a founder merges it.
  for (const [component, title] of [["module:masters", "Name the missing field in the contact form"], ["workflow:inventory.product-search", "Say what search looks through"]])
    await admin.query("INSERT INTO threadflo_hq.improve_ideas(id, night, component, title, why, change, small) SELECT $1, id, $2, $3, 'x', 'x', true FROM threadflo_hq.improve_nights ORDER BY started_at DESC LIMIT 1", [randomUUID(), component, title]);
  stand.files = "components/threadflo/Contacts.tsx";
  await tick(at("09:36", 2));
  const beside = (await own()).at(-1)!;
  await client.tick(); await later(); await client.tick(); await client.tick();
  ship = jobShip(await job(beside.goal) as never)!;
  assert.deepEqual([beside.packet.knowledge.pinned.components, (await job(beside.goal)).approvedBy, ship.state, ship.own, ship.auto], [["module:masters"], hqItself, "ready", { state: "leave", reason: "other_screen" }, false]);
  assert.match(shipText(ship).text, /HQ did not merge it by itself, because it changes a screen that is not on the list HQ may merge by itself\. Nothing is merged until a founder presses Merge\./);
  assert.deepEqual([notices.at(-1)!.kind, notices.at(-1)!.goal], ["result", beside.goal]);
  stand.files = "components/threadflo/ProductionSource.tsx";
  await tick(at("09:40", 2));
  const stopped = (await own()).at(-1)!;
  await client.tick(); await later(); await client.tick(); await client.tick();
  assert.equal(jobShip(await job(stopped.goal) as never)!.state, "merge");
  await setImprove(app, mady, { mode: "off" });
  ship = jobShip(await job(stopped.goal) as never)!;
  assert.deepEqual([ship.state, ship.own, ship.by, ship.auto], ["ready", { state: "leave", reason: "switched_off" }, null, false]);
  const steps = stand.shipped.length;
  await client.tick();
  assert.equal(stand.shipped.length, steps, "the Mac is not asked to merge it");
  assert.equal((await view()).mode, "off");

  // ---------------------------------------------------------------- Suggest only: the look runs by itself, and nothing is built
  await setImprove(app, mady, { mode: "suggest", mac: mac.id });
  await lookNow(app, mady, deps(at("11:00", 2)));
  await client.tick(); await later();
  assert.equal((await own()).at(-1)!.approved_by, hqItself);
  answer = { summary: "One idea.", lessons: [], retire: [], ideas: [{ title: "Show the last search again", why: "Fewer taps.", change: "It is there when they come back.", small: true }] };
  await read(at("11:30", 2));
  const quiet = (await own()).length;
  await tick(at("11:40", 2)); await tick(at("12:40", 2));
  assert.equal((await own()).length, quiet);

  // ---------------------------------------------------------------- What a founder does with a suggestion
  const idea = (await view()).ideas.find(row => row.title === "Show the last search again")!, bills = (await view()).ideas.find(row => row.title === "Search inside old bills")!;
  const press = randomUUID();
  await buildIdea(app, advik, { id: idea.id, key: press }, deps(at("11:41", 2)));
  assert.deepEqual(await buildIdea(app, advik, { id: idea.id, key: press }, deps(at("11:41", 2))), { goal: press, state: "queued" });
  await refused(buildIdea(app, mady, { id: idea.id, key: randomUUID() }, deps(at("11:41", 2))), "unknown_idea");
  // An ordinary job of that founder: no mark, so its plan waits, and any Mac may take it.
  const [asIs] = await rows("SELECT packet, queued_by FROM threadflo_hq.worker_jobs WHERE goal=$1", [press]);
  assert.deepEqual([asIs.packet.improve, asIs.queued_by], [undefined, advik.id]);
  assert.equal((await claimJob(app, his, repository))!.goal, press);
  await refused(dismissIdea(app, mady, { id: bills.id, note: "password: hunter2-Xk29!fz" }), "private_text");
  await dismissIdea(app, mady, { id: bills.id, note: "Bills stay in Tally." });
  await refused(dismissIdea(app, mady, { id: bills.id }), "unknown_idea");
  assert.ok(!(await view()).ideas.some(row => row.id === bills.id));
  const lesson = (await view()).lessons[0];
  await forgetLesson(app, mady, { id: lesson.id });
  await refused(forgetLesson(app, mady, { id: lesson.id }), "unknown_lesson");
  assert.deepEqual([(await view()).lessons, await told(component)], [[], []]);
  // HQ reads both before it says anything again, and does not learn the forgotten one a second time.
  await lookNow(app, mady, deps(at("13:00", 2)));
  await client.tick(); await later();
  answer = { summary: "Again.", lessons: [{ text: lesson.text.toUpperCase(), because: "Again.", from: ["V"], same_as: null, everywhere: true }], retire: [], ideas: [{ title: "Search inside OLD bills", why: "x", change: "x", small: false }] };
  await read(at("13:30", 2));
  assert.deepEqual([asked.at(-1)!.lessons_not_wanted, asked.at(-1)!.earlier_ideas.find((row: Json) => row.title === "Search inside old bills")], [[lesson.text], { title: "Search inside old bills", about: atlas[component].name, became: "not wanted by a founder", founder_said: "Bills stay in Tally." }]);
  assert.deepEqual([(await view()).lessons, (await view()).ideas.filter(row => /old bills/i.test(row.title))], [[], []]);

  // ---------------------------------------------------------------- When things go wrong
  // A model that answers with nonsense is asked three times, and then the day is closed without it.
  await setImprove(app, mady, { mode: "run", mac: mac.id });
  await lookNow(app, mady, deps(at("14:00", 2)));
  await client.tick(); await later();
  answer = "I would rather not.";
  const calls = asked.length;
  for (const time of ["14:10", "14:14", "14:18"]) await read(at(time, 2));
  assert.equal(await tick(at("14:19", 2)), null);
  assert.equal(await tick(at("14:30", 2)), null);
  assert.deepEqual([asked.length - calls, (await view()).now, (await view()).last?.problem], [3, null, "The model gave no usable answer, three times."]);
  const calm = (await own()).length;
  await tick(at("14:31", 2));
  assert.equal((await own()).length, calm, "no change is built on a day HQ could not read");
  // A look nobody answers is given up after three hours, and its job ends.
  await lookNow(app, mady, deps(at("15:00", 2)));
  assert.equal(await tick(at("15:30", 2), null), null);
  await read(at("18:01", 2));
  // No verdict, and no job ended in the last day and a half: there is nothing to ask a model about.
  assert.deepEqual([(await own()).at(-1)!.state, (await view()).last?.summary, asked.length - calls], ["cancelled", "The look did not finish in time.", 3]);
  // The Mac asks a person because "Run small jobs without asking" is off, and nobody says yes: HQ stops and says what to do.
  stand.small = false;
  await lookNow(app, mady, deps(at("19:00", 2)));
  await client.tick(); await later();
  assert.deepEqual([stand.dialogs, (await own()).at(-1)!.reason], [1, "mac_declined"]);
  await tick(at("19:10", 2));
  assert.deepEqual([(await view()).held?.reason, (await view()).now, (await view()).last?.problem], ["mac_declined", null, "The look stopped, because it was declined on the Mac."]);
  stand.small = true;
  // Two of its own changes in a row that stop: it stops as well.
  await setImprove(app, mady, { mode: "run", mac: mac.id });
  stand.blocked = "types_failed";
  for (const [day, hour] of [[3, "09"], [4, "09"]] as [number, string][]) {
    await tick(at(hour + ":00", day)); await client.tick(); await later();
    answer = { summary: "Fine.", lessons: [], retire: [], ideas: [] };
    await read(at(hour + ":30", day)); await tick(at(hour + ":40", day));
    await admin.query("UPDATE threadflo_hq.worker_jobs SET queued_at=queued_at - interval '2 days' WHERE packet->'improve' IS NOT NULL AND state='awaiting_delivery' AND queued_at > clock_timestamp() - interval '1 day' AND goal<>$1 AND packet->>'kind'='note' AND candidate->'ship'->>'state'='merged'", [randomUUID()]);
    await client.tick(); await later(); await client.tick(); await client.tick();
  }
  await tick(at("10:00", 4));
  assert.deepEqual([(await view()).held?.reason, (await view()).changes[0].state, (await view()).changes[0].reason], ["two_stopped", "stopped", "the type check failed, so HQ would not build with this change"]);
  // It changed something just before a founder set it back to suggesting, and only then HQ did not come up: it still stops and says so.
  const late = (await own()).filter(row => row.packet.kind === "note").at(-1)!, merged = (state: string) => admin.query("UPDATE threadflo_hq.worker_jobs SET candidate=jsonb_set(candidate::jsonb, '{ship}', (candidate->'ship')::jsonb || $2::jsonb), updated_at=clock_timestamp() WHERE goal=$1", [late.goal, JSON.stringify({ state: "merged", live: state, auto: true, by: hqItself })]);
  await merged("waiting");
  await setImprove(app, mady, { mode: "suggest", mac: mac.id });
  await tick(at("10:10", 4), null);
  assert.equal((await view()).held, null);
  await merged("failed");
  await tick(at("10:12", 4), null);
  assert.deepEqual([(await view()).held?.reason, notices.at(-1)!.kind], ["deployment_failed", "held"]);
  // The other founder may take it over, on his own Mac. What ran under the first founder's yes is over.
  await setImprove(app, advik, { mode: "suggest", mac: his.id });
  assert.deepEqual([(await view()).by, (await view()).mac?.name, (await view()).held], ["advik", "Advik's Mac", null]);
  await tick(at("09:00", 5));
  assert.equal((await own()).filter(row => row.state === "queued").length, 0, "not on Mady's Mac any more");
  await tick(at("09:00", 5), his);
  const last = (await own()).at(-1)!;
  assert.deepEqual([last.state, last.packet.improve.by, last.packet.improve.mac], ["queued", advik.id, his.id]);
  assert.equal(stand.dialogs, 1);
});

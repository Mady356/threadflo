import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { atlas } from "../lib/living-map/atlas";
import { heldText, hqItself, ideaObjective, improveErrorText, improveFile, improveLimits, improveMark, improveModes, modeText, onOwnList, ownFiles, ownLimits, ownMerge, ownPlaces, ownPlan, ownReason, ownScreens, ownStates, searchObjective, searchParts } from "../lib/living-map/hq-improve-view";
import { holdReason, lookItems, ownState, readAnswer } from "../lib/living-map/hq-improve";
import { rankContext } from "../lib/living-map/hq-job-context";
import { contextCount, contextLimits, entryName, isLesson, lessonBy, lessonLimit, readContext } from "../lib/living-map/hq-job-context-view";
import { jobSize } from "../lib/living-map/hq-job-size";
import { noticeFrom, noticeMessage, noticeRecipients } from "../lib/living-map/hq-notify";
import { jobShip, shipText, type ShipChecks } from "../lib/living-map/hq-ship";
import { readObjective } from "../lib/living-map/hq-slack-notes";
import { attentionItems, reviewCards, runningCards } from "../lib/living-map/hq-today";
import { endsWith, jobKindLabel, jobStatus, readPlan, waitingJobs, type WorkerJobView } from "../lib/living-map/hq-work";
import { judgeable, manifestoFor } from "../lib/living-map/manifesto";

type Json = Record<string, any>;
const read = (path: string) => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const tracked = execFileSync("git", ["ls-files", "app", "components", "lib", "scripts", "supabase", "docs", "hq-mac", "public"], { cwd: new URL("..", import.meta.url), encoding: "utf8", maxBuffer: 1e8 }).split("\n").filter(Boolean);
const delivery = { mode: "draft_pull_request", repository: "Mady356/threadflo", base: "main", branch: "hq/job-00000000", text: "x" };
const plan = (files: string[], over: Json = {}): Json => ({ format: "threadflo-hq-mac/v5-objective/1", delivery, tasks: files.map(file => ({ component: "module:production", files: [file], checks: "static", builder: "claude", reviewer: "codex", instructions: "x" })), limits: { maxStarts: "6" }, ...over });

test("HQ may build only changes of screens and styles by itself, and never what decides what it may do", () => {
  // Every file in the repository, through the same rule: the whole list is what HQ can ever start building without a founder.
  const own = tracked.filter(file => ownPlan(plan([file])) === null);
  assert.ok(own.length > 80 && own.length < 160, String(own.length));
  assert.ok(own.every(file => /^components\/(?:threadflo|passport|vision)\/.+\.(?:tsx|css)$/.test(file) || /^app\/internal\/control-room\/map\/[a-z-]+(?:\.module\.css|\.tsx)$/.test(file)));
  const words = /pay|invoice|bill|price|ledger|gst|stock|inventor|sale|order|purchase|cart|receiv|transfer|issue|auth|login|password|permission|access|role|team|employee|connect|whatsapp|label|print|scan|setup|settings|admin|consent|guard|shell|navigation|founder|credential|token/i;
  assert.deepEqual(own.filter(file => words.test(file)), []);
  for (const file of ["lib/living-map/hq-improve-view.ts", "lib/living-map/hq-improve-gate.ts", "lib/living-map/hq-worker.ts", "lib/living-map/hq-job-size.ts", "app/api/internal/hq-worker/improve/route.ts", "middleware.ts", "AGENTS.md", "docs/architecture/hq-improve.md",
    "docs/manifesto/module/purchase.md", "supabase/hq/023_improvements.sql", "package.json", "vercel.json", "scripts/vercel-ignore-build.mjs", "scripts/hq-improve-tests.ts", "hq-mac/size.mjs", ".github/workflows/fast-pr-checks.yml",
    "app/internal/control-room/map/improve.tsx", "app/internal/control-room/map/overview.tsx", "app/internal/control-room/map/hq-work.tsx", "app/internal/control-room/map/today.tsx", "app/internal/control-room/map/workspace.tsx", "app/internal/control-room/map/guide.tsx",
    "app/internal/control-room/map/manifesto-view.tsx", "app/internal/control-room/map/research.tsx", "app/internal/control-room/chatgpt-consent/page.tsx", "app/layout.tsx", "app/globals.css", "app/more/page.tsx", "components/threadflo/ui.tsx", "components/threadflo/more.css",
    "components/threadflo/foundation.css", "components/AppShell.tsx", "components/PhaseRouteGuard.tsx", "components/owner/OwnerAsk.tsx", "components/my-work/MyWorkWorkspace.tsx", "components/threadflo/BusinessDetails.tsx", "components/threadflo/MoreSettings.tsx", "components/threadflo/retail/Cart.tsx",
    "components/threadflo/production/JobReceive.tsx", "components/threadflo/Team.tsx", "components/pwa/PWAClient.tsx", "components/threadflo/Search.test.tsx", "components/../lib/living-map/hq-worker.ts", "../components/a.tsx", "components/a.tsx", "components/threadflo/a.ts"])
    assert.notEqual(ownPlan(plan([file])), null, file);
  assert.equal(ownPlan(plan(["components/threadflo/Search.tsx"])), null);
  assert.equal(ownPlan(plan(["components/threadflo/Search.tsx", "components/threadflo/masters.css"])), null);
});

test("HQ may merge by itself only what is on its list, and the list holds only screens that save nothing and decide nothing", () => {
  const listed = [...new Set(Object.values(ownScreens).flat())];
  assert.ok(listed.length >= 15 && listed.length <= 40, String(listed.length));
  for (const file of listed) {
    // Someone changed or removed a screen on the list: take it off `ownScreens` (hq-improve-view.ts), and HQ leaves its changes to a founder.
    const off = file + ": take it off ownScreens in lib/living-map/hq-improve-view.ts, so HQ no longer merges changes of it by itself";
    assert.ok(existsSync(new URL("../" + file, import.meta.url)), off);
    assert.equal(ownPlan(plan([file])), null, off);
    assert.doesNotMatch(read(file), /method:\s*["'`](?:POST|PUT|PATCH|DELETE)|\.(?:insert|update|upsert|rpc)\(|<form\b|useOSAccess|canRead|canWrite|\bmoney\(/, off);
  }
  for (const part of [...Object.keys(ownScreens), ...searchParts]) assert.ok(Object.hasOwn(ownPlaces, part), part);
  // Each place is searched once, and every place is.
  assert.deepEqual(new Set(searchParts.map(part => ownPlaces[part])), new Set(Object.values(ownPlaces)));
});

test("HQ approves a plan itself only when it is small, ends in a pull request and runs once", () => {
  const file = "components/threadflo/Search.tsx";
  assert.equal(ownPlan({ format: "threadflo-hq-mac/assess/1", kind: "assess" }), null, "a judge job only reads");
  for (const [value, why] of [[plan([file], { delivery: undefined }), /pull request/], [plan([file], { delivery: { mode: "keep", reason: "gh_missing" } }), /pull request/], [plan([file], { delivery: { ...delivery, repository: "someone/else" } }), /pull request/],
    [plan([file], { delivery: { ...delivery, base: "release" } }), /pull request/], [plan([file], { loop: { rounds: "2", hours: "1", until: [] } }), /repeats/], [plan([file], { loop: { rounds: "2", hours: "1", until: ["test:canonical"] } }), /tests/], [plan([file], { limits: { maxStarts: "14" } }), /14 times/],
    [plan([file, "components/a.tsx", "components/b.tsx"]), /2 tasks/], [plan([file], { openModel: { backend: "openrouter", model: "x" } }), /outside model/], [{ format: "threadflo-hq-mac/part/1" }, /part/], [{ format: "threadflo-hq-cloud/build/1" }, /cloud/], [null, /read/], ["plan", /read/], [{}, /read/]] as [unknown, RegExp][])
    assert.match(ownPlan(value)!, why);
  // A steward check is small by HQ's shared rule, and still no job of HQ's own.
  assert.equal(jobSize({ format: "threadflo-hq-mac/steward/1" }).size, "small");
  assert.match(ownPlan({ format: "threadflo-hq-mac/steward/1" })!, /not a kind of job/);
  const many = plan([file]); many.tasks[0].files = ["a", "b", "c", "d"].map(name => "components/threadflo/" + name + ".tsx");
  assert.match(ownPlan(many)!, /more than 3 files/);
  assert.equal(ownFiles([]), "names no file");
});

test("HQ merges by itself only a small change that everybody passed", () => {
  const patch = { verdict: "pass", builder: "claude", reviewer: "codex" }, candidate = (...patches: Json[]) => ({ receipt: { patches } }), listed = plan(["components/threadflo/ProductionSource.tsx"]);
  const checks = (over: Json = {}): ShipChecks => ({ main: "e".repeat(40), files: 1, added: 8, removed: 3, linted: 1, suites: [], github: { passed: 5, failed: 0, running: 0 }, ...over });
  assert.deepEqual(ownMerge(listed, candidate(patch), checks()), { do: "merge" });
  // It may have built these, but a founder merges them: one file beside the list is enough.
  for (const files of [["components/threadflo/Contacts.tsx"], ["components/threadflo/Search.tsx"], ["components/threadflo/ProductionSource.tsx", "components/threadflo/production/ProductionWorkspace.tsx"], []]) assert.deepEqual(ownMerge(plan(files), candidate(patch), checks()), { do: "leave", reason: "other_screen" });
  for (const bad of [null, {}, { tasks: "x" }, { tasks: [null] }]) assert.deepEqual(ownMerge(bad, candidate(patch), checks()), { do: "leave", reason: "other_screen" });
  for (const [value, over, reason] of [[candidate(), {}, "review_open"], [null, {}, "review_open"], [candidate({ ...patch, verdict: "fix" }), {}, "review_open"], [candidate(patch, { ...patch, open: 1 }), {}, "review_open"], [candidate({ ...patch, reviewer: "claude" }), {}, "review_open"], [candidate({ verdict: "pass" }), {}, "review_open"],
    [candidate(patch), { files: ownLimits.files + 1 }, "too_big"], [candidate(patch), { added: 100, removed: 21 }, "too_big"], [candidate(patch), { github: { passed: 5, failed: 1, running: 0 } }, "github_failed"]] as [unknown, Json, string][])
    assert.deepEqual(ownMerge(listed, value, checks(over)), { do: "leave", reason });
  // Only time is missing: HQ looks again, but not for ever.
  for (const [github, reason] of [[{ passed: 1, failed: 0, running: 2 }, "github_running"], [{ passed: 0, failed: 0, running: 0 }, "github_none"]] as [ShipChecks["github"], string][]) {
    assert.deepEqual(ownMerge(listed, candidate(patch), checks({ github }), 0), { do: "wait", reason });
    assert.deepEqual(ownMerge(listed, candidate(patch), checks({ github }), ownLimits.looks), { do: "leave", reason });
  }
  // Each reason has words, also while it waits.
  for (const code of ["other_screen", "review_open", "too_big", "github_failed", "github_running", "github_none", "founder_approved", "founder_asked", "switched_off", "held", "another_first"]) for (const waiting of [true, false]) assert.doesNotMatch(ownReason(code, waiting), /_/);
});

test("the mark of a job of HQ's own is read strictly, and HQ is nobody's account", () => {
  const id = (digit: string) => `${digit.repeat(8)}-${digit.repeat(4)}-4${digit.repeat(3)}-8${digit.repeat(3)}-${digit.repeat(12)}`;
  const mark = { by: id("1"), mac: id("2"), night: id("3"), idea: null };
  assert.deepEqual(improveMark(mark), mark);
  assert.deepEqual(improveMark({ ...mark, idea: id("4"), more: "x" }), { ...mark, idea: id("4") });
  for (const bad of [null, undefined, "x", [], {}, { ...mark, by: "mady" }, { ...mark, mac: null }, { ...mark, night: undefined }, { ...mark, idea: undefined }, { ...mark, idea: "x" }]) assert.equal(improveMark(bad), null);
  assert.match(hqItself, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.ok(!read("lib/observability/operators.ts").includes(hqItself));
});

test("what HQ asks an agent to do fits a job, names its limits and points at screens that exist", () => {
  for (const [id, place] of Object.entries(ownPlaces)) {
    assert.ok(atlas[id] && judgeable(manifestoFor(id)), id);
    const folders = place.match(/(?:components|app)\/[\w./-]+/g) ?? [];
    assert.ok(folders.length, id);
    for (const folder of folders) {
      assert.ok(existsSync(new URL("../" + folder, import.meta.url)), folder);
      // At least one file there is one HQ may change.
      assert.ok(tracked.some(file => (file === folder || file.startsWith(folder)) && ownPlan(plan([file])) === null), folder);
    }
    const longest = { title: "t".repeat(improveLimits.title), change: "c".repeat(improveLimits.change), component: id };
    const small = ideaObjective({ ...longest, small: true });
    assert.equal(readObjective(small), small);
    assert.match(small, /at most two existing \.tsx or \.css files in .*Do not change what is saved, calculated or sent, or who may do what\./s);
    const words = searchObjective(atlas[id].name, id);
    assert.equal(readObjective(words), words);
    assert.match(words, /at most two (?:existing \.tsx or \.css files in|of these files and no other, all in) .*Do not change what is saved, calculated or sent, or who may do what\./s);
    // Where HQ may merge, the agent is told every file it may choose.
    for (const file of ownScreens[id] ?? []) assert.ok(words.includes(file.slice(file.lastIndexOf("/") + 1)), file);
    assert.equal(ideaObjective({ ...longest, small: false }), longest.title + "\n" + longest.change);
  }
  // The parts HQ looks at: the big parts, then HQ, then the workflows, and only what has criteria.
  const items = Object.keys(atlas).map(id => ({ id, name: atlas[id].name })), look = lookItems(items);
  assert.ok(look.length > 30 && look.every(item => /^(?:module|workflow):|^technology:founder-hq$/.test(item.id)));
  const kinds = look.map(item => item.id.split(":")[0]);
  assert.deepEqual(kinds.filter((kind, at) => kind !== kinds[at - 1]), ["module", "technology", "workflow"]);
});

test("a model's answer is cut down to what HQ accepts", () => {
  const old = { id: "a", component: null, text: "Say what to do next.", because: "x", seen: 1, at: new Date() };
  const known = { refs: new Set(["J1", "V"]), lessons: new Map([["L1", old]]), unwanted: ["Never use blue."], titles: ["Search old bills"] };
  for (const bad of [null, undefined, "text", [], {}, { summary: "" }, { summary: 4 }, { summary: "sk-ant-" + "a".repeat(40) }]) assert.equal(readAnswer(bad, known), null);
  assert.deepEqual(readAnswer({ summary: "Quiet day." }, known), { summary: "Quiet day.", again: [], lessons: [], retire: [], ideas: [] });
  const answer = readAnswer({ summary: "x".repeat(900), command: "merge everything", lessons: [
    { text: "Fine.", because: "It failed.", from: ["J1", "J7"], everywhere: "yes" }, { text: "No source.", because: "x", from: [] }, { text: "No source either.", because: "x" }, { text: "say what to do NEXT", because: "x", from: ["V"] },
    { text: "Never use blue!", because: "x", from: ["V"] }, { text: "Fine", because: "again", from: ["V"] }, { text: "Mail owner@example.com or call +91 98765 43210 first.", because: "x", from: ["V"] }, null, "x"],
  retire: ["L1", "L9", 4], ideas: [{ title: "Search OLD bills", why: "x", change: "x", small: true }, { title: "New", why: "x", change: "y".repeat(2000), small: "true" }, { title: "No change", why: "x" }] }, known)!;
  assert.deepEqual([answer.summary.length, answer.again, answer.retire], [improveLimits.summary, ["a"], []], "one that came up again is not retired");
  assert.deepEqual(answer.lessons, [{ text: "Fine.", because: "It failed.", everywhere: false }, { text: "Mail or call first.", because: "x", everywhere: false }]);
  assert.deepEqual(answer.ideas.map(idea => [idea.title, idea.change.length, idea.small]), [["New", improveLimits.change, false]]);
});

const base = { goal: "0a1b2c3d-1111-4111-8111-111111111111", state: "awaiting_plan_approval", parked: true, control: null, fence: 2, worker: null, leaseExpiresAt: null, stalledAt: null, plan: null, planSha256: "a".repeat(64), approvedPlanSha256: "a".repeat(64),
  approvedBy: hqItself, approvedAt: "2026-12-26T04:00:00.000Z", proposedBy: "m", proposedByName: "Mady's Mac", anyDevice: false, macApproved: false, macApprovedBy: null, macApprovedAt: null, candidate: null, reason: null, queuedBy: "f", queuedAt: "2026-12-26T03:59:00.000Z", updatedAt: "2026-12-26T04:00:00.000Z",
  title: "Say what to try when a search finds nothing", kind: "note", own: { by: "f", item: "module:production" } } as WorkerJobView;
const shipped = (ship: Json) => ({ delivery: { state: "opened", number: 301, attempt: 1, branch: "hq/job-0a1b2c3d", commit: "b".repeat(40) }, ship: { at: "2026-12-26T04:00:00.000Z", attempt: 0, head: "b".repeat(40), checks: { main: "e".repeat(40), files: 1, added: 1, removed: 1, linted: 1, suites: [], github: { passed: 1, failed: 0, running: 0 } }, ...ship } });

test("every page says honestly that it was HQ", () => {
  const job = (state: string, ship?: Json, over: Json = {}) => ({ ...base, state, parked: false, worker: "m", ...(ship && { candidate: shipped(ship) }), ...over }) as WorkerJobView;
  const text = (ship: Json) => shipText(jobShip(job("awaiting_delivery", ship))!, "Advik").text;
  assert.match(text({ state: "merge", by: hqItself, auto: true }), /^HQ merges this small change by itself\./);
  assert.match(text({ state: "merged", by: hqItself, auto: true, live: "live", exact: true }), /^HQ merged this small change by itself, as a founder allowed on Work\. HQ is live with it\. The merchant app was not released\.$/);
  assert.match(text({ state: "merged", by: "x", live: "live", exact: true }), /^Advik pressed Merge/);
  assert.match(text({ state: "ready", own: { state: "leave", reason: "too_big" } }), /HQ did not merge it by itself, because it changes more than 3 files or 120 lines\. Nothing is merged until a founder presses Merge\./);
  assert.match(text({ state: "ready", own: { state: "wait", reason: "github_running" } }), /GitHub’s own checks are still running\. HQ looks again every 10 minutes and then merges it by itself\. You can also merge it now\./);
  assert.match(text({ state: "ready" }), /^The checks passed\. Nothing is merged until a founder presses Merge\./);
  assert.match(text({ state: "blocked", reason: "main_moving", own: { state: "wait", reason: "main_moving" } }), /HQ checks again by itself in a few minutes\.$/);
  // Lists: what HQ is still on waits for nobody, and what it left does.
  assert.equal(jobStatus(job("awaiting_delivery", { state: "ready", own: { state: "wait", reason: "github_running" } })).needsYou, false);
  assert.equal(jobStatus(job("awaiting_delivery", { state: "ready", own: { state: "leave", reason: "too_big" } })).needsYou, true);
  assert.deepEqual([jobKindLabel(base), jobKindLabel({ ...base, kind: "assess" }), jobKindLabel({ kind: "note" })], ["HQ’s own improvement", "HQ’s own look · read only", "HQ job · from a note"]);
  assert.equal(waitingJobs([base]), 0);
  assert.equal(waitingJobs([{ ...base, own: undefined }]), 1);
  assert.equal(waitingJobs([{ ...base, approvedPlanSha256: null }]), 1);
  const data = (...jobs: WorkerJobView[]) => ({ jobs, devices: [{ id: "m", name: "Mady's Mac", enrolledAt: "", lastSeenAt: null, revokedAt: null }] }) as never;
  const ctx = { now: Date.parse("2026-12-26T04:05:00.000Z"), clock: () => "", day: () => "", titleOf: (one: WorkerJobView) => one.title!, itemName: (id: string) => id, revisionOf: () => null } as never;
  assert.deepEqual(attentionItems(data(base, job("failed", undefined, { reason: "run_failed", goal: "1" })), ctx), []);
  assert.deepEqual(attentionItems(data({ ...base, approvedPlanSha256: null }), ctx).map(item => [item.kind, /^HQ’s own plan to approve/.test(item.eyebrow)]), [["plan", true]]);
  assert.match(runningCards(data(base), ctx)[0].line, /^Started by HQ itself · /);
  assert.deepEqual([{ state: "ready", own: { state: "wait", reason: "github_running" } }, { state: "merge", auto: true }, { state: "ready", own: { state: "leave", reason: "too_big" } }].map(ship => reviewCards(data(job("awaiting_delivery", ship)), ctx).length), [0, 0, 1]);
  // The plan's end says who merges.
  const known = readPlan({ ...plan(["components/threadflo/Search.tsx"]), base: "x", key: "k", goal: "g", objective: "o", boundary: "b" });
  assert.ok(known?.kind === "plan");
  assert.match(endsWith(known)!.detail, /only a founder’s press on Merge merges it/);
  assert.match(endsWith(known, "merge")!.detail, /HQ merges it by itself if every check passes and it stays small\. Otherwise it waits for a founder\.$/);
  assert.match(endsWith(known, "build")!.detail, /A founder merges it, because it changes a screen that is not on the list HQ may merge by itself\.$/);
  assert.deepEqual([onOwnList(plan(["components/threadflo/ProductionSource.tsx"])), onOwnList(plan(["components/threadflo/Contacts.tsx"]))], [true, false]);
});

test("where a job of HQ's own stands, and when HQ stops", () => {
  const own = (state: string, ship?: Json, over: Json = {}) => ({ goal: over.goal ?? "g", state, reason: null, approved: true, candidate: ship ? shipped(ship) : null, kind: "note", ...over }) as never;
  for (const [job, state] of [[own("queued"), "working"], [own("awaiting_plan_approval"), "working"], [own("awaiting_plan_approval", undefined, { approved: false }), "plan"], [own("running"), "working"], [own("failed", undefined, { reason: "run_failed" }), "stopped"], [own("cancelled"), "closed"],
    [own("awaiting_delivery", { state: "check" }), "working"], [own("awaiting_delivery", { state: "ready", own: { state: "wait", reason: "github_running" } }), "working"], [own("awaiting_delivery", { state: "ready", own: { state: "leave", reason: "too_big" } }), "review"], [own("awaiting_delivery", { state: "blocked", reason: "types_failed" }), "stopped"],
    [own("awaiting_delivery", { state: "merged", live: "waiting" }), "merged"], [own("awaiting_delivery", { state: "merged", live: "live" }), "live"], [own("awaiting_delivery", { state: "merged", live: "failed" }), "broken"], [own("awaiting_delivery", { state: "closed", by_hand: true }), "closed"], [own("awaiting_delivery", { state: "replaced" }), "closed"]] as [never, string][]) assert.equal(ownState(job).state, state);
  const bad = own("awaiting_delivery", { state: "blocked", reason: "types_failed" }, { goal: "a" }), good = own("awaiting_delivery", { state: "merged", live: "live", auto: true }, { goal: "b" }), broke = own("awaiting_delivery", { state: "merged", live: "failed", auto: true }, { goal: "c" });
  assert.equal(holdReason([]), null);
  assert.equal(holdReason([bad, good, bad]), null);
  assert.deepEqual(holdReason([bad, own("failed", undefined, { reason: "review_unresolved" })]), { reason: "two_stopped", goal: "a" });
  // Tokens come back by themselves, a cancelled job was a founder's choice, and an agent that found nothing changed nothing.
  for (const between of [own("failed", undefined, { reason: "provider_exhausted" }), own("failed", undefined, { reason: "plan_rejected" }), own("cancelled")]) {
    assert.equal(holdReason([bad, between, good]), null);
    assert.equal(holdReason([bad, between, bad])?.reason, "two_stopped");
  }
  assert.deepEqual(holdReason([good, broke]), { reason: "deployment_failed", goal: "c" });
  // A founder who merged it themselves was told by the job's own page.
  assert.equal(holdReason([own("awaiting_delivery", { state: "merged", live: "failed" })]), null);
  assert.deepEqual(holdReason([own("failed", undefined, { reason: "mac_declined", kind: "assess", goal: "d" }), good]), { reason: "mac_declined", goal: "d" });
  for (const reason of ["deployment_failed", "two_stopped", "mac_declined", "something_new"]) { const { what, next } = heldText(reason); assert.doesNotMatch(what + next, /_/); assert.match(next, /start HQ’s improvements again\.$/); }
});

test("founders are interrupted only when it matters", () => {
  const goal = base.goal, digest = "a".repeat(64), planned = { goal, fence: 1, state: "awaiting_plan_approval" };
  assert.equal(noticeFrom("report", planned, { state: "awaiting_plan_approval", parked: true, planSha256: digest, approved: true }), null);
  assert.equal(noticeFrom("report", planned, { state: "awaiting_plan_approval", parked: true, planSha256: digest })?.kind, "plan_ready");
  assert.equal(noticeFrom("report", { goal, fence: 1, state: "failed", reason: "run_failed" }, { state: "failed", own: true }), null);
  assert.equal(noticeFrom("report", { goal, fence: 1, state: "failed", reason: "run_failed" }, { state: "failed" })?.kind, "failed");
  assert.equal(noticeFrom("result", { goal, fence: 3 }, { state: "awaiting_delivery", own: true }), null);
  assert.equal(noticeFrom("result", { goal, fence: 3 }, { state: "awaiting_delivery", delivery: "opened", own: true }), null);
  const step = (out: Json) => noticeFrom("result", { goal, fence: 4, ship: {} }, { state: "awaiting_delivery", ...out });
  assert.deepEqual(step({ ship: "merged", auto: true, own: true }), { kind: "improved", goal, key: "4" });
  for (const quiet of [{ ship: "merged", auto: true, own: true, live: "live" }, { ship: "merged", own: true }, { ship: "ready", own: "wait" }, { ship: "merge", own: "merge", auto: true }, { ship: "ready" }, { ship: "merged" }]) assert.equal(step(quiet), null);
  assert.deepEqual(step({ ship: "ready", own: "leave" }), { kind: "result", goal, key: "4", delivery: "opened" });
  const job = { goal, kind: "note" as const, title: "Say what to try", mac: "Mady's Mac", macOwner: "mady", anyDevice: false };
  assert.deepEqual([noticeMessage({ kind: "improved", goal, key: "4" }, job).title, noticeMessage({ kind: "improved", goal, key: "4" }, job).body], ["HQ improved something by itself", "Say what to try · merged. HQ is being rebuilt with it. Shops get nothing before a release."]);
  assert.match(noticeMessage({ kind: "held", goal, key: "4", reason: "deployment_failed" }, job).body, /^HQ did not come up/);
  // The founder at that Mac hears it too: HQ stopped, although it was their Mac that said no.
  assert.deepEqual(noticeRecipients({ kind: "held", goal, key: "4", reason: "mac_declined" }, job, ["mady", "advik"]), ["mady", "advik"]);
  assert.deepEqual(noticeRecipients({ kind: "failed", goal, key: "4", reason: "mac_declined" }, job, ["mady", "advik"]), ["advik"]);
});

test("lessons reach later jobs, named as HQ's, and never push out the rest", () => {
  const entry = (kind: "job" | "decision" | "done" | "question" | "research" | "chat", text: string, by = "HQ", date = "2026-12-20") => ({ kind, date, by, text, own: true });
  const context = rankContext([...Array.from({ length: 6 }, (_, at) => entry("job", "Lesson number " + at, lessonBy)), ...Array.from({ length: 6 }, (_, at) => entry("job", "Earlier job " + at))], "anything")!;
  assert.deepEqual([context.items.filter(isLesson).length, context.items.filter(item => !isLesson(item)).length], [lessonLimit, contextLimits.each.job - lessonLimit]);
  assert.deepEqual([entryName(context.items.find(isLesson)!), entryName({ kind: "job", by: "HQ" }), contextCount(context)], ["Lesson", "Earlier job", "3 earlier jobs and 3 lessons HQ learnt"]);
  assert.ok(lessonBy.length <= contextLimits.by);
  // Everything at once stays inside what the Mac accepts: one entry too many and it would refuse the job.
  const full = rankContext((["done", "decision", "question", "job", "research", "chat"] as const).flatMap(kind => Array.from({ length: 9 }, (_, at) => entry(kind, kind + " " + at, kind === "job" && at % 2 ? lessonBy : "HQ"))), "anything")!;
  assert.ok(readContext(full) && full.items.length === contextLimits.items);
});

test("the page, the address and the database file say and allow the same", () => {
  const sql = read(improveFile), route = read("app/api/internal/hq-worker/improve/route.ts");
  for (const table of ["improve_settings", "improve_nights", "improve_ideas", "improve_lessons"]) {
    assert.match(sql, new RegExp(`create table if not exists threadflo_hq\\.${table} `)); assert.match(sql, new RegExp(`alter table threadflo_hq\\.${table} enable row level security`));
  }
  assert.match(sql, /^begin;$/m); assert.match(sql, /^commit;$/m);
  assert.doesNotMatch(sql.replace(/^--.*$/gm, ""), /grant[^;]*delete/i, "the app removes nothing");
  assert.match(sql, /mode text not null default 'off'/);
  for (const mode of improveModes) { assert.ok(sql.includes(`'${mode}'`)); assert.ok(modeText[mode].text); }
  assert.match(modeText.run.text, /at most 2 a day, and merges those that change only screens on its list\. Never money, stock, sign-in, the database or settings\. The rest waits for your Merge, and shops get nothing before your next release\./);
  assert.match(route, /requireEngineeringFounder/); assert.match(route, /sameOriginEngineeringCommand/);
  assert.ok(read("middleware.ts").includes('"/api/internal/hq-worker/improve"'));
  assert.ok((JSON.parse(read("lib/living-map/atlas-routes.json")) as string[]).includes("app/api/internal/hq-worker/improve/route.ts"));
  // A connected chat can read jobs and act on them where a founder allowed it. It cannot switch this on.
  for (const file of ["lib/living-map/hq-chat-tools.ts", "lib/living-map/hq-chat-oauth.ts", "lib/living-map/hq-slack-plans.ts"]) assert.doesNotMatch(read(file), /setImprove|hq-improve"/);
  for (const code of ["improve_unstored", "mac_required", "improve_off", "improve_held", "already_looking", "unknown_idea", "unknown_lesson"]) assert.ok(improveErrorText(code), code);
  for (const { label } of Object.values(ownStates)) assert.ok(label);
  // The exception is written down wherever the rule is.
  for (const file of ["AGENTS.md", "docs/architecture/hq-one-hq.md", "docs/architecture/hq-shared-worker.md", "docs/manifesto/README.md"]) assert.match(read(file), file.startsWith("docs/manifesto") ? /except a small improvement HQ starts itself/ : /hq-improve\.md/);
  assert.match(read("hq-mac/main.swift"), /let HQ improve itself with it/);
});

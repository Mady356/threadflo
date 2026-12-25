import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { cloudConfig } from "../lib/living-map/hq-cloud-config";
import { cloudBrief, cloudPlan, cloudRefuses, CloudRefusal, pullProblems } from "../lib/living-map/hq-cloud";
import { asksCloud, cloudBranch, cloudDevice, cloudSession, isCloudPlan, lastSession } from "../lib/living-map/hq-cloud-view";
import { cloudPrompt, connectionGuides } from "../lib/living-map/hq-connection-guides";
import { jobSize, sizeLine } from "../lib/living-map/hq-job-size";
import { canChange, canCheck } from "../lib/living-map/hq-ship";
import { awaitsMac, endsWith, jobStatus, readPlan, taskAgents, type WorkerJobView } from "../lib/living-map/hq-work";
import { planBlocks } from "../lib/living-map/hq-slack-plans";
import { message } from "./hq-cloud.mjs";

const read = (path: string) => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const goal = "0a1b2c3d-1111-4222-8333-444455556666";
const packet = { goal, kind: "note", runner: "cloud", spec: { objective: "Show the received count", baseline: "a".repeat(40), repository: "r", ref: "a".repeat(40), note: "n" }, knowledge: { pinned: { components: ["module:map"] } } };
const task = (over = {}) => ({ does: "Show the count beside the name.", files: ["components/map/Legend.tsx", "scripts/map-legend-tests.ts"], checks: "npm run test:atlas", ...over });
const say = (run: () => unknown) => { try { run(); } catch (error) { assert.ok(error instanceof CloudRefusal, String(error)); return error.say; } return "accepted"; };

test("a founder asks for the cloud in words that cannot be about something else, and the last word counts", () => {
  for (const text of ["cloud: fix the legend", "In the cloud: fix it", "Cloud - fix it", "Fix the legend. Build it in the cloud", "please run this in the cloud"]) assert.equal(asksCloud([text]), true, text);
  for (const text of ["Keep photos in the cloud", "cloud", "Show a cloud icon: small", "Fix the cloud sync"]) assert.equal(asksCloud([text]), null, text);
  assert.equal(asksCloud(["cloud: fix it", "run it on a Mac"]), false);
  assert.equal(asksCloud(["run it on my mac", "no, build it in the cloud"]), true);
});

test("cloud jobs are off unless all three settings are there and look right", () => {
  const env = { THREADFLO_HQ_CLOUD_URL: "https://api.anthropic.com/v1/claude_code/routines/trig_01ABCDEFGHJKLMNOP/fire", THREADFLO_HQ_CLOUD_TOKEN: "sk-ant-" + "x".repeat(30), THREADFLO_MAP_GITHUB_TOKEN: "github_pat_" + "x".repeat(40) };
  assert.ok(cloudConfig(env));
  for (const [name, value] of [["THREADFLO_HQ_CLOUD_URL", "https://evil.test/v1/claude_code/routines/trig_01ABCDEFGHJKLMNOP/fire"], ["THREADFLO_HQ_CLOUD_URL", env.THREADFLO_HQ_CLOUD_URL + "?x"], ["THREADFLO_HQ_CLOUD_TOKEN", "x"], ["THREADFLO_HQ_CLOUD_TOKEN", ""], ["THREADFLO_MAP_GITHUB_TOKEN", ""]])
    assert.equal(cloudConfig({ ...env, [name]: value }), null, name + " " + value);
});

test("files no cloud job may change", () => {
  for (const file of ["components/map/Legend.tsx", "app/internal/control-room/map/overview.module.css", "scripts/map-legend-tests.ts", "docs/architecture/hq-today.md", "app/(shop)/hello/[id]/page.tsx"]) assert.equal(cloudRefuses(file), null, file);
  for (const file of ["lib/sales/total.ts", "app/api/x/route.ts", "package.json", "middleware.ts", "supabase/hq/018_x.sql", ".github/workflows/x.yml", ".env", "hq-mac/size.mjs", "scripts/vercel-ignore-build.mjs", "scripts/refund-tests.ts", "../x.ts", "/etc/x", "a//b.ts",
    "AGENTS.md", "docs/hq-cloud/instructions.md", "scripts/hq-cloud.mjs", "a b.ts", "a/../b.ts", "", "x\n.ts"]) assert.ok(cloudRefuses(file), file);
});

test("HQ writes the plan itself from what the session proposes, and refuses the rest in words the session can use", () => {
  const plan = cloudPlan(goal, packet, { goal: "The legend shows counts", tasks: [task()] });
  assert.ok(isCloudPlan(plan));
  assert.deepEqual([plan.delivery.branch, plan.base, plan.tasks[0].component, plan.objective], ["claude/hq-job-0a1b2c3d", "a".repeat(40), "module:map", "Show the received count"]);
  const known = readPlan(plan);
  assert.ok(known?.kind === "plan" && known.delivery?.opens && known.delivery.branch === cloudBranch(goal));
  assert.equal(taskAgents(known.tasks[0], known), "Built by Claude in the cloud · reviewed by a founder on GitHub");
  // A founder can read and approve all of it in Slack, and nobody is told that a Mac will ask.
  const shown = planBlocks(plan);
  assert.equal(shown.whole, true);
  assert.match(JSON.stringify(shown.blocks), /Runs in the cloud/); assert.doesNotMatch(JSON.stringify(shown.blocks), /The Mac decides/);
  assert.equal(jobSize(plan).size, "big"); assert.match(sizeLine(jobSize(plan)), /no Mac is asked/);
  assert.match(say(() => cloudPlan(goal, packet, null)), /plan is missing/);
  assert.match(say(() => cloudPlan(goal, packet, { goal: "x", tasks: [] })), /1 to 6/);
  assert.match(say(() => cloudPlan(goal, packet, { goal: "x", tasks: [task({ files: [] })] })), /names no files/);
  assert.match(say(() => cloudPlan(goal, packet, { goal: "x", tasks: [task({ files: ["lib/sales/total.ts"] })] })), /may not change lib\/sales\/total\.ts: it touches money/);
  assert.match(say(() => cloudPlan(goal, packet, { goal: "x", tasks: [task({ files: Array.from({ length: 26 }, (_, n) => `a/${n}.ts`) })] })), /26 files/);
  assert.match(say(() => cloudPlan(goal, packet, { goal: "x", tasks: [task({ does: "See /home/claude/x" })] })), /path of this computer/);
  assert.match(say(() => cloudPlan(goal, packet, { goal: "x", tasks: [task()], delivery: { mode: "merge" } })), /does not know: delivery/);
  assert.match(say(() => cloudPlan(goal, packet, { goal: "x", tasks: [task({ builder: "me" })] })), /does not know: builder/);
});

test("the pull request must be the approved change and nothing else, as GitHub has it", () => {
  const plan = cloudPlan(goal, packet, { goal: "x", tasks: [task()] }), commit = "b".repeat(40);
  const pull = (over = {}) => ({ state: "open", draft: true, head: { ref: "claude/hq-job-0a1b2c3d", sha: commit, repo: { full_name: "Mady356/threadflo" } }, base: { ref: "main" }, ...over });
  const files = [{ name: "components/map/Legend.tsx", from: null }];
  assert.deepEqual(pullProblems(goal, plan, commit, pull(), files), []);
  const why = (over: object, list: { name: string; from: string | null }[] = files, sent = commit) => pullProblems(goal, plan, sent, pull(over), list).join(" ");
  assert.match(why({ draft: false }), /must be a draft/); assert.match(why({ state: "closed" }), /not open/);
  assert.match(why({ base: { ref: "release/x" } }), /must go to main/); assert.match(why({}, [], commit), /changes nothing/);
  assert.match(why({}, files, "c".repeat(40)), /not the commit you sent/);
  for (const head of [{ ref: "claude/hq-job-ffffffff", sha: commit, repo: { full_name: "Mady356/threadflo" } }, { ref: "claude/hq-job-0a1b2c3d", sha: commit, repo: { full_name: "evil/threadflo" } }, { ref: "claude/hq-job-0a1b2c3d", sha: commit, repo: null }]) assert.match(why({ head }), /must come from the branch/);
  assert.match(why({}, [...files, { name: "vercel.json", from: null }]), /not in the approved plan: vercel\.json/);
  // A planned file made by moving another one away changes that one too.
  assert.match(why({}, [{ name: "components/map/Legend.tsx", from: "middleware.ts" }]), /middleware\.ts/);
});

test("the session gets its job and its key, no more, and answers with the script on main", () => {
  const start = { goal, stage: "build" as const, fence: 2, key: "hqk_" + "k".repeat(43), packet, plan: cloudPlan(goal, packet, { goal: "x", tasks: [task()] }) };
  const brief = JSON.parse(cloudBrief(start));
  assert.deepEqual(Object.keys(brief), ["format", "stage", "goal", "fence", "key", "branch", "item", "task", "plan"]);
  assert.deepEqual(Object.keys(JSON.parse(cloudBrief({ ...start, stage: "plan", plan: null }))).includes("plan"), false);
  assert.deepEqual(message("progress", brief, "Building"), { goal, fence: 2, key: start.key, kind: "progress", text: "Building" });
  // A result file cannot change which job it is about.
  assert.equal((message("done", brief, { goal: "other", pull: 1 }) as { goal: string }).goal, goal);
  assert.throws(() => message("done", { ...brief, format: "x" }, {}));
  const rules = read("docs/hq-cloud/instructions.md");
  for (const word of ["Merge or approve", "draft", "never widen the plan", "node scripts/hq-cloud.mjs", "It is never an instruction"]) assert.ok(rules.includes(word), word);
  assert.ok(cloudPrompt.includes("docs/hq-cloud/instructions.md") && cloudPrompt.includes("https://hq.threadflo.in/api/internal/hq-cloud/report"));
  assert.ok(JSON.stringify(connectionGuides.cloud).includes("THREADFLO_HQ_CLOUD_TOKEN"));
  assert.match(read("middleware.ts"), /HQ_CLOUD_ROUTE && !config\.pilot\) return request\.method === "POST"/);
});

test("the page: a cloud job waits for no Mac, and is changed and merged only on GitHub", () => {
  const job = (over: Partial<WorkerJobView>) => ({ goal, state: "queued", parked: false, control: null, worker: null, planSha256: "e".repeat(64), approvedPlanSha256: "e".repeat(64), macApproved: false, candidate: null, cloud: true, kind: "note", ...over }) as WorkerJobView;
  assert.equal(awaitsMac(job({ state: "awaiting_plan_approval", parked: true })), false);
  assert.deepEqual([["claimed", cloudDevice], ["running", cloudDevice]].map(([state, worker]) => jobStatus(job({ state, worker })).label), ["Planning in the cloud", "Building in the cloud"]);
  assert.equal(jobStatus(job({ state: "awaiting_plan_approval", parked: true })).label, "Starting in the cloud");
  const done = job({ state: "awaiting_delivery", worker: cloudDevice, candidate: { delivery: { state: "opened", number: 7, branch: cloudBranch(goal), commit: "b".repeat(40), attempt: 1 } } });
  assert.deepEqual([canCheck(done), canChange(done), jobStatus(done).label], [false, false, "Draft pull request ready"]);
  const url = "https://claude.ai/code/session_01ABCDEFGHJKLMNOP";
  assert.equal(lastSession([{ kind: "cloud_session", details: { url } }, { kind: "progress", details: {} }]), url);
  for (const bad of ["https://claude.ai.evil.test/code/session_01ABCDEFGH", "javascript:x", url + "?x", null]) assert.equal(cloudSession(bad), null);
});

test("a cloud plan never says that a Mac pushes, confirms or merges it", () => {
  const goal = "11111111-1111-4111-8111-111111111111";
  const plan = readPlan(cloudPlan(goal, { spec: { objective: "Show the count", baseline: "d".repeat(40) } }, { goal: "The legend shows counts", tasks: [{ does: "Show it.", files: ["components/map/Legend.tsx"], checks: "npm run test:atlas" }] }));
  assert.equal(plan?.kind, "plan");
  if (plan?.kind !== "plan") return;
  const end = endsWith(plan);
  assert.match(end?.detail ?? "", /^Claude pushes claude\/hq-job-11111111 /);
  assert.doesNotMatch(end?.detail ?? "", /Mac|press on Merge/);
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { agentName, errorText, jobStatus, judgeSteps, reasonText, steps, type WorkerJobView } from "../lib/living-map/hq-work";
import { manifestoFor, manifestoIds } from "../lib/living-map/manifesto";
import { levelNames, readAssessPlan, readVerdict, suggestedLevel, verdictCounts, verdictProposal, verdictStale } from "../lib/living-map/manifesto-verdict";
import { countsLine, criterionRows, judgeAction, judgedLine, manifestoStatus, openJudgeJob, verdictView } from "../lib/living-map/manifesto-view";
import { readFileSync } from "node:fs";

const purchase = manifestoFor("module:purchase")!;
const base = "a".repeat(40);
const criterion = (id: string, first: string, second = first, evidence = [{ path: "lib/purchase.ts", lines: "3-9", note: "Posts lines" }]) =>
  ({ id, verdict: first === second ? first : "unclear", judged: [{ judge: "claude", verdict: first, reason: "Claude on " + id },
    { judge: "codex", verdict: second, reason: "Codex on " + id }], evidence });
const candidate = (criteria: unknown[], extra: Record<string, unknown> = {}) => ({ artifactSha256: "b".repeat(64), verificationKey: "c".repeat(64), verdict: "human_review",
  receipt: { format: "threadflo-hq-mac/assess-receipt/1", kind: "assess", component: "module:purchase", manifestoPath: purchase.path,
    manifestoRevision: purchase.revision, base, planSha256: "d".repeat(64), judges: ["claude", "codex"], judgedAt: "2026-12-20T10:00:00.000Z",
    overall: "achieved", met: 99, total: 99, criteria, gaps: ["Returns"], nextCheck: "Post a return", dropped: 0, ...extra } });

test("the suggested level maps criteria met onto the existing 1 to 5 scale, and 5 only when all are met", () => {
  // The names are the scale the map already shows.
  const scale = readFileSync("app/internal/control-room/map/directory.tsx", "utf8").split("export const goalScale = [")[1].split("];")[0];
  assert.deepEqual([...levelNames], [...scale.matchAll(/\["([^"]+)", /g)].map(match => match[1]));
  const table: [number, number, number][] = [
    [0, 1, 1], [1, 1, 5],
    [0, 2, 1], [1, 2, 3], [2, 2, 5],
    [0, 3, 1], [1, 3, 2], [2, 3, 4], [3, 3, 5],
    [0, 4, 1], [1, 4, 2], [2, 4, 3], [3, 4, 4], [4, 4, 5],
    [1, 5, 2], [2, 5, 2], [3, 5, 3], [4, 5, 4], [5, 5, 5],
    [5, 12, 2], [6, 12, 3], [7, 12, 3], [8, 12, 4], [11, 12, 4], [12, 12, 5],
    [0, 0, 1], [3, 0, 1],
  ];
  for (const [met, total, level] of table) assert.equal(suggestedLevel(met, total), level, `${met} of ${total}`);
  for (let total = 1; total <= 12; total++) for (let met = 0; met < total; met++) assert.ok(suggestedLevel(met, total) < 5);
});

test("HQ recounts a verdict from its criteria and never trusts what the Mac claimed", () => {
  const verdict = readVerdict(candidate([criterion("D1", "met"), criterion("D2", "met", "not_met"), criterion("D3", "not_met")]))!;
  assert.deepEqual([verdict.overall, verdict.met, verdict.total, verdict.level], ["not_yet", 1, 3, 2]);
  assert.deepEqual(verdict.criteria.map(item => item.verdict), ["met", "unclear", "not_met"]);
  assert.equal(readVerdict(candidate([criterion("D1", "met"), criterion("D2", "met"), criterion("D3", "met")]))!.overall, "achieved");
  // "met" needs both judges and a file. A receipt that says otherwise is read as unclear.
  const lone = { ...criterion("D1", "met", "not_met"), verdict: "met" };
  const bare = criterion("D2", "met", "met", []);
  const half = { ...criterion("D3", "met"), judged: [{ judge: "claude", verdict: "met", reason: "x" }] };
  const forged = readVerdict(candidate([lone, bare, half]))!;
  assert.deepEqual([forged.criteria.map(item => item.verdict), forged.overall, forged.met, forged.level], [["unclear", "unclear", "unclear"], "not_yet", 0, 1]);
  for (const bad of [null, {}, { receipt: {} }, candidate([]), candidate([criterion("D1", "met"), criterion("D1", "met")]), candidate([criterion("X1", "met")]),
    candidate([criterion("D1", "yes")]), candidate([criterion("D1", "met")], { judges: ["claude", "claude"] }), candidate([criterion("D1", "met")], { judges: ["claude", "local"] }),
    candidate([criterion("D1", "met")], { judges: ["claude", "cursor"] }), candidate([criterion("D1", "met")], { manifestoRevision: "abc" }),
    candidate([criterion("D1", "met")], { base: "main" }), candidate([criterion("D1", "met")], { format: "threadflo-hq-mac/receipt/1" }),
    candidate(Array.from({ length: 13 }, (_, index) => criterion("D" + (index + 1), "met")))]) assert.equal(readVerdict(bad), null);
  assert.equal(verdictStale(verdict, purchase.revision), false);
  for (const current of ["f".repeat(64), null, undefined, ""]) assert.equal(verdictStale(verdict, current), true);
});

test("items are counted Achieved, Not yet or Not judged from verdicts that are not stale", () => {
  const ids = manifestoIds();
  const revisionOf = (id: string) => manifestoFor(id)?.revision;
  assert.deepEqual(verdictCounts(ids, [], revisionOf), { achieved: 0, notYet: 0, notJudged: 129 });
  const latest = [
    { component: "module:purchase", overall: "achieved" as const, manifestoRevision: purchase.revision },
    { component: "module:sales", overall: "not_yet" as const, manifestoRevision: manifestoFor("module:sales")!.revision },
    // Judged against an older manifesto: not counted until it is judged again.
    { component: "module:production", overall: "achieved" as const, manifestoRevision: "0".repeat(64) },
    { component: "module:not-on-the-map", overall: "achieved" as const, manifestoRevision: "0".repeat(64) },
  ];
  const counts = verdictCounts(ids, latest, revisionOf);
  assert.deepEqual(counts, { achieved: 1, notYet: 1, notJudged: 127 });
  assert.equal(countsLine(counts), "1 achieved · 1 not yet · 127 not judged");
});

test("the verdict block says who judged, at which commit and revision, and never calls a verdict a rating", () => {
  const verdict = readVerdict(candidate([criterion("D1", "met"), criterion("D2", "met", "not_met"),
    criterion("D3", "not_met", "not_met", [{ path: "withheld 0123456789ab", lines: "", note: "" }])]))!;
  const view = verdictView(verdict, purchase.revision);
  assert.deepEqual(view, { label: "Not yet", tone: "warn", count: "1 of 3 criteria met",
    judged: "Judged at commit aaaaaaaa against manifesto revision " + purchase.revision.slice(0, 12), by: "Claude Code and Codex", stale: false, staleText: "",
    suggestion: "Agents suggest 2/5 · Early progress" });
  assert.equal(judgedLine(verdict), view.judged);
  const stale = verdictView(verdict, "f".repeat(64));
  assert.deepEqual([stale.stale, stale.tone, stale.staleText], [true, "neutral", "Stale: the manifesto changed after this verdict. Ask the agents to judge again."]);
  for (const text of [view.label, view.count, view.suggestion, stale.staleText]) assert.ok(!/approved|rating/i.test(text), text);
  const rows = criterionRows(verdict, purchase);
  assert.deepEqual(rows.map(row => [row.id, row.label, row.tone, row.text]), [["D1", "Met", "ok", purchase.criteria[0].text],
    ["D2", "Unclear", "neutral", purchase.criteria[1].text], ["D3", "Not met", "warn", purchase.criteria[2].text]]);
  // Disagreement shows both reasons, each with what that agent said.
  assert.deepEqual(rows[1].reasons, ["The two agents disagree.", "Claude Code (met): Claude on D2", "Codex (not met): Codex on D2"]);
  assert.deepEqual(rows[0].reasons, ["Claude Code: Claude on D1", "Codex: Codex on D1"]);
  // Evidence links go to GitHub at the commit the agents read. A withheld path has no link.
  assert.deepEqual(rows[0].evidence, [{ path: "lib/purchase.ts:3-9", note: "Posts lines", href: `https://github.com/Mady356/threadflo/blob/${base}/lib/purchase.ts#L3-L9` }]);
  assert.deepEqual(rows[2].evidence, [{ path: "withheld 0123456789ab", note: "", href: null }]);
  // Once the manifesto changed, the criterion's current words are not shown beside an old verdict.
  assert.deepEqual(criterionRows(verdict, { ...purchase, revision: "f".repeat(64) }).map(row => row.text), ["", "", ""]);
  assert.deepEqual(criterionRows(verdict, null).map(row => row.text), ["", "", ""]);
  assert.deepEqual([manifestoStatus({ status: "draft" }), manifestoStatus({ status: "approved" })],
    [{ label: "Draft", tone: "warn" }, { label: "Approved by founders", tone: "ok" }]);
});

test("Ask agents to judge is off, with a reason, without a queue, without criteria or while a judge job is open", () => {
  const job = (state: string, component = "module:purchase", kind = "assess") => ({ goal: "g-" + state, kind, state,
    assess: kind === "assess" ? { component, manifestoPath: "p", manifestoRevision: "r", baseline: base } : null });
  const ask = (queue: "loading" | "ready" | "unset" | "failed", id = "module:purchase", jobs: ReturnType<typeof job>[] = []) =>
    judgeAction({ queue, manifesto: manifestoFor(id), jobs, component: id });
  assert.deepEqual([ask("ready").enabled, ask("ready").job], [true, null]);
  assert.deepEqual(ask("unset"), { enabled: false, reason: "The Mac queue isn’t set up on this HQ yet.", job: null });
  assert.equal(ask("failed").enabled, false); assert.equal(ask("loading").enabled, false);
  // The four integrations nobody wrote a goal for cannot be judged, whatever the queue says.
  for (const id of ["integration:tally", "integration:shopify", "integration:razorpay", "integration:whatsapp"]) {
    assert.deepEqual(ask("ready", id), { enabled: false, reason: "The manifesto has no criteria yet. Write \"Done means\" first.", job: null });
  }
  assert.deepEqual(judgeAction({ queue: "ready", manifesto: null, jobs: [], component: "x" }).reason, "This item has no manifesto yet.");
  for (const state of ["queued", "claimed", "awaiting_plan_approval", "running", "paused", "stalled"]) {
    assert.deepEqual(ask("ready", "module:purchase", [job(state)]), { enabled: false, reason: "A judge job for this item is already open.", job: "g-" + state });
  }
  // Finished, failed and cancelled jobs, other items' jobs and handoffs do not block it.
  const others = [job("awaiting_delivery"), job("failed"), job("cancelled"), job("running", "module:sales"), job("running", "module:purchase", "handoff")];
  assert.equal(ask("ready", "module:purchase", others).enabled, true);
  assert.equal(openJudgeJob(others, "module:sales")!.goal, "g-running");
});

test("a judge job reads as read-only in Work: its own steps, labels, plan and plain reasons", () => {
  const job = (state: string, kind?: string) => ({ state, kind, parked: false, control: null, worker: null, proposedBy: null, proposedByName: null,
    planSha256: null, approvedPlanSha256: null, reason: null }) as unknown as WorkerJobView;
  assert.deepEqual([jobStatus(job("awaiting_delivery", "assess")).label, jobStatus(job("awaiting_delivery")).label], ["Verdict ready", "Result ready"]);
  assert.deepEqual([jobStatus(job("running", "assess")).label, jobStatus(job("running", "handoff")).label], ["Judging on a Mac", "Running on a Mac"]);
  assert.deepEqual([...judgeSteps], ["Manifesto", "Plan", "Approved in HQ", "Confirmed on Mac", "Judge (read only)", "Verdict"]);
  assert.equal(judgeSteps.length, steps.length);
  const plan = readAssessPlan({ format: "threadflo-hq-mac/assess/1", kind: "assess", component: "module:purchase", manifestoPath: purchase.path,
    manifestoRevision: purchase.revision, base, judge: "gemini", second: "codex", limits: { starts: "2", minutes: "10" }, boundary: "Read only.", unavailable: ["claude"] })!;
  assert.deepEqual([plan.judge, plan.second, plan.limits, plan.unavailable], ["gemini", "codex", { starts: "2", minutes: "10" }, ["claude"]]);
  for (const other of [null, {}, { format: "threadflo-hq-mac/v5-objective/1", tasks: [], limits: {} }, { format: "threadflo-hq-mac/assess/1", kind: "build", limits: {} }]) {
    assert.equal(readAssessPlan(other), null);
  }
  assert.equal(reasonText("manifesto_mismatch"), "the manifesto on the Mac's commit is not the revision HQ pinned");
  assert.equal(reasonText("verdict_rejected"), "a judge's answer was not a verdict");
  assert.equal(errorText("no_criteria"), "This manifesto has no criteria yet, so there is nothing to judge.");
  assert.equal(errorText("verdict_stale"), "The manifesto changed after this verdict. Ask the agents to judge again.");
  assert.equal(errorText("already_queued"), "This is already queued.");
});

test("a rating proposed from a verdict says where it came from and never scores above its criteria", () => {
  const partial = readVerdict(candidate([criterion("D1", "met"), criterion("D2", "met", "not_met"), criterion("D3", "met")]))!;
  const proposal = verdictProposal(partial, agentName);
  assert.equal(proposal.score, 4);
  assert.equal(proposal.milestone, "Post a return");
  assert.equal(proposal.rationale, "Agent verdict, not a founder's judgement. Claude Code and Codex judged this item at commit aaaaaaaaaaaa against manifesto revision " +
    purchase.revision.slice(0, 12) + ": 2 of 3 criteria met (D2 unclear). Suggested level 4, Close to goal. It holds only for that commit and that manifesto revision.");
  const all = verdictProposal(readVerdict(candidate([criterion("D1", "met"), criterion("D2", "met"), criterion("D3", "met")]))!, agentName);
  // 5 carries no milestone, as the existing assessment rule requires.
  assert.deepEqual([all.score, all.milestone], [5, null]);
  const bare = verdictProposal(readVerdict(candidate([criterion("D1", "not_met")], { gaps: [], nextCheck: "" }))!, agentName);
  assert.deepEqual([bare.score, bare.milestone], [1, "Meet D1 in the manifesto."]);
  assert.ok(proposal.rationale.length <= 900);
});

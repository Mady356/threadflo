import assert from "node:assert/strict";
import test from "node:test";
import {
  agentName, countdown, difficultyLabel, errorText, exhaustedDetail, exhaustionNote, flatten, formatCode, isLeased, jobStatus, jobStep, jobTitle,
  needsApproval, plannedLine, readPlan, reasonText, taskAgents, titleFor, type WorkerJobView,
} from "../lib/living-map/hq-work";

const a = "a".repeat(64), b = "b".repeat(64);
const mac = "11111111-1111-4111-8111-111111111111", other = "22222222-2222-4222-8222-222222222222";
const devices = [{ id: mac, name: "Mady's Mac" }, { id: other, name: "Advik's Mac" }];
const job = (patch: Partial<WorkerJobView>): WorkerJobView => ({
  goal: "33333333-3333-4333-8333-333333333333", state: "queued", parked: false, control: null, fence: 0, worker: null,
  leaseExpiresAt: null, stalledAt: null, plan: null, planSha256: null, approvedPlanSha256: null, approvedBy: null, approvedAt: null,
  proposedBy: null, proposedByName: null, anyDevice: false, macApproved: false, macApprovedBy: null, macApprovedAt: null,
  candidate: null, reason: null, queuedBy: null, queuedAt: "2026-12-19T10:00:00.000Z", updatedAt: "2026-12-19T10:00:00.000Z", ...patch,
});
const label = (patch: Partial<WorkerJobView>) => jobStatus(job(patch), devices).label;

test("every queue state maps to the plain words HQ shows", () => {
  assert.equal(label({ state: "queued" }), "Queued");
  assert.equal(label({ state: "claimed", worker: mac }), "Planning on Mady's Mac");
  assert.equal(label({ state: "discovery", worker: other }), "Planning on Advik's Mac");
  assert.equal(label({ state: "awaiting_plan_approval", parked: true, planSha256: a, proposedBy: mac }), "Needs your approval");
  assert.equal(label({ state: "awaiting_plan_approval", parked: true, planSha256: a, approvedPlanSha256: a }), "Waiting for the Mac");
  // Held by the Mac that is showing its dialog: still waiting for the Mac.
  assert.equal(label({ state: "awaiting_plan_approval", parked: false, worker: mac, planSha256: a, approvedPlanSha256: a }), "Waiting for the Mac");
  // An approval of an older digest does not count.
  assert.equal(label({ state: "awaiting_plan_approval", parked: true, planSha256: b, approvedPlanSha256: a }), "Needs your approval");
  assert.equal(label({ state: "running", worker: mac }), "Running on Mady's Mac");
  assert.equal(label({ state: "candidate_ready", worker: mac }), "Result ready");
  assert.equal(label({ state: "awaiting_delivery" }), "Result ready");
  assert.equal(label({ state: "paused" }), "Paused");
  assert.equal(label({ state: "stalled", worker: mac }), "Stalled");
  assert.equal(label({ state: "failed", reason: "baseline_mismatch" }), "Failed · the Mac is on a different commit");
  assert.equal(label({ state: "failed", reason: "some_new_code" }), "Failed · some new code");
  assert.equal(label({ state: "failed" }), "Failed · no reason given");
  assert.equal(label({ state: "cancelled" }), "Cancelled");
  assert.equal(label({ state: "running", worker: "44444444-4444-4444-8444-444444444444" }), "Running on a Mac");
  assert.equal(jobStatus(job({ state: "awaiting_plan_approval", parked: true, planSha256: b, proposedBy: other, proposedByName: "Old" }), []).label,
    "Needs your approval");
  assert.equal(jobStatus(job({ state: "running", worker: other, proposedBy: other, proposedByName: "Revoked Mac" }), []).label, "Running on Revoked Mac");
});

test("only a plan waiting for a founder needs you", () => {
  assert.equal(needsApproval(job({ state: "awaiting_plan_approval", parked: true, planSha256: a })), true);
  assert.equal(jobStatus(job({ state: "awaiting_plan_approval", parked: true, planSha256: a }), devices).needsYou, true);
  assert.equal(needsApproval(job({ state: "awaiting_plan_approval", parked: true, planSha256: a, approvedPlanSha256: a })), false);
  // A pending pause or cancel cannot be approved over.
  assert.equal(needsApproval(job({ state: "awaiting_plan_approval", parked: false, worker: mac, planSha256: a, control: "pause" })), false);
  assert.equal(needsApproval(job({ state: "awaiting_plan_approval", parked: true, planSha256: "not a digest" })), false);
  assert.equal(needsApproval(job({ state: "queued" })), false);
  for (const state of ["running", "paused", "failed", "cancelled", "stalled"]) assert.equal(jobStatus(job({ state, worker: mac }), devices).needsYou, false);
});

test("steps follow both approvals", () => {
  assert.equal(jobStep(job({ state: "queued" })), 1);
  assert.equal(jobStep(job({ state: "awaiting_plan_approval", parked: true, planSha256: a })), 1);
  assert.equal(jobStep(job({ state: "awaiting_plan_approval", parked: true, planSha256: a, approvedPlanSha256: a })), 3);
  assert.equal(jobStep(job({ state: "awaiting_plan_approval", worker: mac, planSha256: a, approvedPlanSha256: a, macApproved: true })), 4);
  assert.equal(jobStep(job({ state: "running", planSha256: a, approvedPlanSha256: a })), 4);
  assert.equal(jobStep(job({ state: "awaiting_delivery", candidate: {} })), 5);
  assert.equal(jobStep(job({ state: "failed", planSha256: a, approvedPlanSha256: a })), 3);
  assert.equal(isLeased(job({ state: "running" })), true);
  assert.equal(isLeased(job({ state: "awaiting_plan_approval", parked: true })), false);
});

test("titles come from the Goal line of a V5 objective", () => {
  assert.equal(jobTitle("HQ V5: objective\nGoal: Receive 28 of 30 pieces\nComponent: x", "33333333"), "Receive 28 of 30 pieces");
  assert.equal(jobTitle("Make search faster\nmore", "33333333"), "Make search faster");
  assert.equal(jobTitle(null, "33333333-3333"), "Job 33333333");
  assert.equal(jobTitle("x".repeat(300), "g").length, 140);
});

test("the server's title comes first, then the existing fallbacks", () => {
  assert.equal(titleFor(job({ title: "Receive 28 of 30 pieces" }), "Something else"), "Receive 28 of 30 pieces");
  assert.equal(titleFor(job({ title: "  " }), "Goal: From the plan"), "From the plan");
  assert.equal(titleFor(job({ title: null }), null), "Job 33333333");
  assert.equal(titleFor(job({}), "Make search faster"), "Make search faster");
});

const known = {
  format: "threadflo-hq-mac/v5-objective/1", base: "435ead7f".padEnd(40, "0"), key: "k", goal: "Receive stock", objective: "HQ V5: objective\nGoal: Receive stock",
  tasks: [{ component: "step:purchase.receive", order: "ordered", files: ["lib/a.ts", "lib/b.ts"], checks: "cases", builder: "codex",
    reviewer: "claude", instructions: "Do it" }],
  limits: { sessions: "1", tasks: "1", starts: "2", maxStarts: "6", corrections: "2", minutes: "45" }, boundary: "No push.",
};

test("the plan renderer reads packetPlan() output", () => {
  const plan = readPlan(known);
  assert.equal(plan?.kind, "plan");
  if (plan?.kind !== "plan") return;
  assert.deepEqual(plan.tasks[0].files, ["lib/a.ts", "lib/b.ts"]);
  assert.equal(plan.limits.minutes, "45");
  assert.equal(plan.goal, "Receive stock");
  assert.equal(plan.planned, null);
  assert.equal(readPlan(null), null);
});

test("a plan made on the Mac from prose shows where it came from, the prose and the exact objective", () => {
  const prose = "Make the cap inventory counts correct.";
  const plan = readPlan({ format: known.format, origin: "planned", prose, planner: "gemini", base: known.base, key: "k", goal: known.goal,
    objective: known.objective, tasks: known.tasks, limits: { ...known.limits, planningStarts: "1" }, boundary: known.boundary });
  assert.equal(plan?.kind, "plan");
  if (plan?.kind !== "plan") return;
  assert.deepEqual(plan.planned, { prose, planner: "gemini", planningStarts: "1" });
  assert.equal(plan.objective, known.objective);
  assert.equal(plannedLine("Advik's Mac", "gemini"), "Planned on Advik's Mac by Gemini from the prose goal");
  assert.equal(plannedLine("a Mac", "codex"), "Planned on a Mac by Codex from the prose goal");
  assert.equal(agentName("toString"), "toString");
  // Any other origin is an ordinary plan.
  const other = readPlan({ ...known, origin: "elsewhere", prose });
  assert.equal(other?.kind === "plan" ? other.planned : "x", null);
  assert.equal(reasonText("plan_rejected"), "the plan made on the Mac broke the Mac's rules");
  assert.equal(reasonText("plan_unavailable"), "the Mac no longer has the plan it made");
});

test("an unknown plan shape falls back to readable key/value text", () => {
  const html = "<img src=x onerror=alert(1)>";
  const plan = readPlan({ steps: [{ do: html, n: 3, ok: true, nothing: null }], note: "plain", empty: [], deep: {} });
  assert.equal(plan?.kind, "fallback");
  if (plan?.kind !== "fallback") return;
  assert.deepEqual(plan.pairs, [
    { key: "steps[0].do", value: html }, { key: "steps[0].n", value: "3" }, { key: "steps[0].ok", value: "true" },
    { key: "steps[0].nothing", value: "null" }, { key: "note", value: "plain" }, { key: "empty", value: "(empty list)" },
    { key: "deep", value: "(empty)" },
  ]);
  // Values stay strings for text nodes: no markup is produced or interpreted here.
  assert.ok(plan.pairs.every(pair => typeof pair.key === "string" && typeof pair.value === "string"));
  // A known format with a malformed task is not trusted as a plan.
  assert.equal(readPlan({ ...known, tasks: [{ files: "lib/a.ts" }] })?.kind, "fallback");
  assert.equal(readPlan({ ...known, format: "other" })?.kind, "fallback");
  assert.deepEqual((readPlan("just text") as { pairs: unknown }).pairs, [{ key: "(value)", value: "just text" }]);
  assert.deepEqual((readPlan([]) as { pairs: unknown }).pairs, [{ key: "(value)", value: "(empty list)" }]);
});

test("the fallback is bounded", () => {
  const many = flatten(Object.fromEntries(Array.from({ length: 500 }, (_, i) => ["k" + i, i])));
  assert.equal(many.length, 201);
  assert.equal(many.at(-1)?.key, "…");
  let deep: unknown = "end";
  for (let i = 0; i < 20; i++) deep = { x: deep };
  assert.ok(flatten(deep).some(pair => pair.value === "(nested too deeply to show)"));
  assert.equal(flatten({ long: "y".repeat(5000) })[0].value.length, 2000);
});

test("errors, reasons, codes and countdowns read plainly", () => {
  assert.match(errorText("stale_plan"), /plan changed/);
  assert.match(errorText("not_found"), /isn't set up/);
  assert.match(errorText("anything else"), /Nothing was changed/);
  assert.equal(errorText("toString"), errorText("unknown"));
  assert.equal(reasonText("mac_declined"), "it was declined on the Mac");
  assert.equal(formatCode("K7Q4MZ"), "K7Q-4MZ");
  const now = Date.parse("2026-12-19T10:00:00Z");
  assert.equal(countdown("2026-12-19T10:09:30Z", now), "10 min");
  assert.equal(countdown("2026-12-19T10:01:05Z", now), "1:05");
  assert.equal(countdown("2026-12-19T09:59:00Z", now), "Expired");
});

test("difficulty and the local model are shown per task, with the subscription reviewer", () => {
  const plan = readPlan({ ...known, tasks: [
    { ...known.tasks[0], difficulty: "hard", builder: "claude", reviewer: "codex" },
    { ...known.tasks[0], files: ["lib/copy.ts"], difficulty: "simple", builder: "local", reviewer: "gemini" }],
  limits: { ...known.limits, localCorrections: "1", localMinutes: "10" }, localModel: "qwen2.5-coder:32b", unavailable: ["codex", 4] });
  assert.equal(plan?.kind, "plan");
  if (plan?.kind !== "plan") return;
  assert.deepEqual(plan.tasks.map(task => [difficultyLabel(task.difficulty), taskAgents(task, plan)]), [
    ["Hard", "Built by Claude Code · reviewed by Codex"],
    ["Simple", "Local model (qwen2.5-coder:32b) · reviewed by Gemini"]]);
  assert.deepEqual([plan.limits.localCorrections, plan.limits.localMinutes, plan.localModel], ["1", "10", "qwen2.5-coder:32b"]);
  assert.deepEqual(plan.unavailable, ["codex"]);
  // A plan from before difficulty and the local model existed reads as before.
  const old = readPlan(known);
  assert.equal(old?.kind === "plan" && [difficultyLabel(old.tasks[0].difficulty), old.localModel, old.unavailable.length, old.limits.localCorrections].join("|"), "||0|");
  assert.equal(old?.kind === "plan" && taskAgents(old.tasks[0], old), "Built by Codex · reviewed by Claude Code");
  assert.equal(taskAgents({ builder: "local", reviewer: "claude" }, { localModel: "" }), "Local model (model not named) · reviewed by Claude Code");
  assert.equal(agentName("local"), "Local model");
  assert.equal(difficultyLabel("trivial"), "");
});

test("jobs that stop for exhausted subscriptions read plainly, and Today and Work get a small note", () => {
  assert.equal(label({ state: "failed", reason: "subscriptions_exhausted" }), "Failed · the subscriptions on the Mac were out of tokens for a hard task");
  assert.equal(label({ state: "failed", reason: "provider_exhausted" }), "Failed · an agent in the plan ran out of tokens");
  const now = Date.parse("2026-12-19T12:00:00Z");
  const failed = (reason: string, updatedAt = "2026-12-19T11:00:00.000Z") => job({ state: "failed", reason, updatedAt });
  assert.equal(exhaustionNote([failed("mac_declined"), job({ state: "running" })], now), null);
  assert.equal(exhaustionNote([failed("provider_exhausted"), failed("mac_declined")], now),
    "1 HQ job stopped because the subscriptions on a Mac ran out of tokens. Queue it again after they reset: the Mac makes a new plan, which needs new approvals.");
  assert.match(exhaustionNote([failed("provider_exhausted"), failed("subscriptions_exhausted")], now) ?? "", /^2 HQ jobs stopped .* Queue them again/);
  // Only the last day.
  assert.equal(exhaustionNote([failed("provider_exhausted", "2026-12-18T11:00:00.000Z")], now), null);
  const clock = (value: string) => value.slice(11, 16);
  assert.equal(exhaustedDetail({ provider: "claude", until: "2026-12-19T18:30:00.000Z" }, clock), "Claude Code · until 18:30");
  assert.equal(exhaustedDetail({ provider: "codex" }, clock), "Codex");
  assert.equal(exhaustedDetail({ until: "soon" }, clock), "An agent");
});

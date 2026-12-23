import assert from "node:assert/strict";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import {
  agentName, countdown, difficultyLabel, errorText, exhaustedDetail, exhaustedLabel, exhaustionNote, flatten, openModelRecord, formatCode, formatDuration, formatHours,
  formatTokens, isLeased, jobStatus, jobStep, jobTitle, jobUsage, needsApproval, plannedAround, plannedLine, readPlan, readUsage, reasonText, sentTo,
  serviceName, taskAgents, tierName, titleFor, totalTokens, usageLine, usageRowText, usageTotalsText, weekUsage, type WorkerJobView,
} from "../lib/living-map/hq-work";

import { canChange, canCheck, checkLines, jobShip, mergeMeaning, readShipReport, shipReason, shipText } from "../lib/living-map/hq-ship";
import { canRequestPullRequest, deliveryReason, jobDelivery, pullRequestNumber, pullRequestUrl, readDeliveryReport } from "../lib/living-map/hq-delivery";
import { endsWith } from "../lib/living-map/hq-work";
import { defaultLoop, draftLoop, loopChecks, loopHours, loopLimits, loopRounds, loopRoundsOf, loopSuites, planLoop, readLoop, suggestLoop, suites } from "../lib/living-map/hq-loop";
import { draftObjective } from "../lib/living-map/hq-slack-notes-view";
// @ts-ignore The Mac app is plain JavaScript with no type declarations.
import * as mac10 from "../hq-mac/rounds.mjs";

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
  assert.equal(label({ state: "failed", reason: "provider_exhausted" }), "Failed · an agent in the plan ran out of tokens or reached its free-tier limit");
  const now = Date.parse("2026-12-19T12:00:00Z");
  const failed = (reason: string, updatedAt = "2026-12-19T11:00:00.000Z") => job({ state: "failed", reason, updatedAt });
  assert.equal(exhaustionNote([failed("mac_declined"), job({ state: "running" })], now), null);
  assert.equal(exhaustionNote([failed("provider_exhausted"), failed("mac_declined")], now),
    "1 HQ job stopped because an agent on a Mac ran out of tokens or reached its free-tier limit. Queue it again after they reset: the Mac makes a new plan, which needs new approvals.");
  assert.match(exhaustionNote([failed("provider_exhausted"), failed("subscriptions_exhausted")], now) ?? "", /^2 HQ jobs stopped .* Queue them again/);
  // Only the last day.
  assert.equal(exhaustionNote([failed("provider_exhausted", "2026-12-18T11:00:00.000Z")], now), null);
  const clock = (value: string) => value.slice(11, 16);
  assert.equal(exhaustedDetail({ provider: "claude", until: "2026-12-19T18:30:00.000Z" }, clock), "Claude Code · until 18:30");
  assert.equal(exhaustedDetail({ provider: "codex" }, clock), "Codex");
  assert.equal(exhaustedDetail({ until: "soon" }, clock), "An agent");
});

test("a cloud-built task names the service and model, and the page says where simple tasks are sent", () => {
  const plan = readPlan({ ...known, tasks: [
    { ...known.tasks[0], difficulty: "hard", builder: "claude", reviewer: "codex" },
    { ...known.tasks[0], files: ["lib/copy.ts"], difficulty: "simple", builder: "cloud", reviewer: "codex" }],
  limits: { ...known.limits, cloudCorrections: "1", cloudMinutes: "10" }, openModel: { backend: "openrouter", model: "qwen/qwen3-coder:free" } });
  assert.equal(plan?.kind, "plan");
  if (plan?.kind !== "plan") return;
  assert.deepEqual(plan.tasks.map(task => taskAgents(task, plan)), ["Built by Claude Code · reviewed by Codex",
    "Open model on OpenRouter (qwen/qwen3-coder:free) · reviewed by Codex"]);
  assert.deepEqual(plan.openModel, { backend: "openrouter", model: "qwen/qwen3-coder:free" });
  assert.deepEqual([plan.limits.cloudCorrections, plan.limits.cloudMinutes, plan.limits.localCorrections], ["1", "10", ""]);
  assert.equal(sentTo(plan), "Simple tasks are sent to OpenRouter (qwen/qwen3-coder:free). Free tiers may log prompts.");
  // A plan with no cloud task says nothing about a cloud service, as before.
  const old = readPlan(known);
  assert.equal(old?.kind === "plan" && old.openModel, null);
  assert.equal(old?.kind === "plan" && sentTo(old), null);
  const local = readPlan({ ...known, tasks: [{ ...known.tasks[0], builder: "local" }], localModel: "qwen2.5-coder:32b" });
  assert.equal(local?.kind === "plan" && sentTo(local), null);
  // A cloud builder without a named service is still called out, never hidden.
  const bare = readPlan({ ...known, tasks: [{ ...known.tasks[0], builder: "cloud" }], openModel: "openrouter" });
  assert.equal(bare?.kind === "plan" && bare.openModel, null);
  assert.equal(bare?.kind === "plan" && sentTo(bare), "Simple tasks are sent to a cloud service (model not named). Free tiers may log prompts.");
  assert.equal(taskAgents({ builder: "cloud", reviewer: "gemini" }, { localModel: "" }), "Open model on a cloud service (model not named) · reviewed by Gemini");
  // Names are text from the plan: unknown services are shown as sent, and nothing is looked up on a prototype.
  assert.deepEqual([serviceName("openrouter"), serviceName("cloudflare"), serviceName("elsewhere"), serviceName("toString"), serviceName("")],
    ["OpenRouter", "Cloudflare", "elsewhere", "toString", "a cloud service"]);
  assert.equal(agentName("cloud"), "Cloud model");
  // An unknown shape still falls back to fields.
  assert.equal(readPlan({ openModel: { backend: "openrouter" } })?.kind, "fallback");
});

test("the plan says who takes over from an open model, and HQ counts how often that happened", () => {
  const task = (files: string[], over = {}) => ({ ...known.tasks[0], files, difficulty: "simple", builder: "cloud", backup: "claude", reviewer: "codex", ...over });
  const planned = { ...known, tasks: [task(["a.ts"]), task(["b.ts"]), task(["c.ts"], { builder: "claude", backup: undefined })], limits: { ...known.limits, backupCorrections: "1" },
    openModel: { backend: "openrouter", model: "m" } };
  const plan = readPlan(planned);
  assert.equal(plan?.kind === "plan" && taskAgents(plan.tasks[0], plan), "Open model on OpenRouter (m), then Claude Code if it cannot finish · reviewed by Codex");
  assert.equal(plan?.kind === "plan" && taskAgents(plan.tasks[2], plan), "Built by Claude Code · reviewed by Codex");
  assert.equal(plan?.kind === "plan" && plan.limits.backupCorrections, "1");
  const done = (first: string, second: string) => job({ state: "awaiting_delivery", plan: planned,
    candidate: { receipt: { patches: [{ files: ["a.ts"], builder: first }, { files: ["b.ts"], builder: second }, { files: ["c.ts"], builder: "claude" }] } } });
  assert.deepEqual(openModelRecord([done("cloud", "claude"), done("cloud", "cloud"), job({ state: "failed", plan: planned, macApproved: true }),
    // Declined before anything ran, still running, and a job without an open model: none of them says anything about it.
    job({ state: "failed", plan: planned, macApproved: false }), job({ state: "running", plan: planned }), job({ state: "awaiting_delivery", plan: known })]),
  { own: 3, taken: 1, stopped: 1 });
  assert.equal(openModelRecord([job({ state: "awaiting_delivery", plan: known }), job({ state: "queued" })]), null);
});

test("a plan made around the cloud free tier, and a job stopped by it, read plainly", () => {
  assert.equal(plannedAround(["codex"]), "Planned around Codex: out of tokens on the Mac.");
  assert.equal(plannedAround(["claude", "codex"]), "Planned around Claude Code and Codex: out of tokens on the Mac.");
  assert.equal(plannedAround(["cloud"]), "The cloud model was at its free-tier limit, so simple tasks go to the subscriptions.");
  assert.equal(plannedAround(["cloud", "codex"]),
    "Planned around Codex: out of tokens on the Mac. The cloud model was at its free-tier limit, so simple tasks go to the subscriptions.");
  const clock = (value: string) => value.slice(11, 16);
  assert.equal(exhaustedLabel({ provider: "cloud" }), "Free-tier limit reached");
  assert.equal(exhaustedLabel({ provider: "claude" }), "Out of tokens");
  assert.equal(exhaustedDetail({ provider: "cloud", until: "2026-12-20T18:30:00.000Z" }, clock), "Cloud model · until 18:30");
});

const usage = { format: "threadflo-hq-mac/usage/1", totals: { starts: 7, seconds: 269, input: 4500, output: 1020, reported: 5, usdEstimate: 0.04 }, rows: [
  { task: null, role: "planner", provider: "codex", model: null, tier: "subscription", starts: 1, seconds: 42, input: 700, output: 150, reported: 1 },
  { task: 1, role: "builder", provider: "claude", model: null, tier: "subscription", starts: 1, seconds: 60, input: 1000, output: 200, reported: 1, usdEstimate: 0.03 },
  { task: 1, role: "reviewer", provider: "codex", model: null, tier: "subscription", starts: 1, seconds: 20, input: 500, output: 40, reported: 1 },
  { task: 2, role: "builder", provider: "cloud", model: "qwen/qwen3-coder:free", tier: "cloud-free", starts: 2, seconds: 120, input: 2000, output: 600, reported: 1 },
  { task: 2, role: "reviewer", provider: "codex", model: null, tier: "subscription", starts: 1, seconds: 15, input: null, output: null, reported: 0 },
  { task: 3, role: "builder", provider: "local", model: "qwen2.5-coder:32b", tier: "local", starts: 1, seconds: 12, input: 300, output: 30, reported: 1, usdEstimate: 0.01 }] };
const finished = (patch: Partial<WorkerJobView> = {}, summary: unknown = usage) =>
  job({ state: "awaiting_delivery", candidate: { verdict: "ready", receipt: { usage: summary } }, updatedAt: "2026-12-19T10:00:00.000Z", ...patch });

test("the usage renderer shows each task and role, and never fills in tokens a CLI did not report", () => {
  const read = readUsage(usage);
  assert.ok(read);
  if (!read) return;
  assert.deepEqual(read.rows.map(row => usageRowText(row)), [
    { title: "Planning · Planned by Codex", detail: "Subscription · 1 start · 1 min · 700 in · 150 out" },
    { title: "Task 1 · Built by Claude Code", detail: "Subscription · 1 start · 1 min · 1,000 in · 200 out · $0.03 estimate" },
    { title: "Task 1 · Reviewed by Codex", detail: "Subscription · 1 start · under 1 min · 500 in · 40 out" },
    // Two starts and one report: the sums are shown with what they cover.
    { title: "Task 2 · Built by Cloud model (qwen/qwen3-coder:free)", detail: "Cloud free tier · 2 starts · 2 min · 2,000 in · 600 out (from 1 of 2 starts)" },
    { title: "Task 2 · Reviewed by Codex", detail: "Subscription · 1 start · under 1 min · tokens not reported" },
    { title: "Task 3 · Built by Local model (qwen2.5-coder:32b)", detail: "On the Mac · 1 start · under 1 min · 300 in · 30 out · $0.01 estimate" }]);
  assert.equal(usageTotalsText(read.totals), "7 starts · 4 min · 4,500 in · 1,020 out · $0.04 estimate");
  assert.equal(usageLine(read), "4 min · 5,520 tokens");
  // Nothing reported: said so, with no number and no dollar figure.
  const quiet = readUsage({ format: "threadflo-hq-mac/usage/1", totals: { starts: 2, seconds: 10, input: null, output: null, reported: 0 },
    rows: [{ task: 1, role: "builder", provider: "cloud", model: null, tier: "cloud-free", starts: 1, seconds: 5, input: null, output: null, reported: 0 }] })!;
  assert.equal(usageTotalsText(quiet.totals), "2 starts · under 1 min · tokens not reported");
  assert.equal(usageLine(quiet), "under 1 min · tokens not reported");
  assert.equal(totalTokens(quiet.totals), null);
  assert.equal(usageRowText(quiet.rows[0]).detail, "Cloud free tier · 1 start · under 1 min · tokens not reported");
  assert.deepEqual([formatDuration(0), formatDuration(29), formatDuration(31), formatDuration(3599), formatDuration(3900), formatDuration(36_000)],
    ["0 min", "under 1 min", "1 min", "1 h 00 min", "1 h 05 min", "10 h 00 min"]);
  assert.deepEqual([formatTokens(null), formatTokens(0), formatTokens(950), formatTokens(5670), formatTokens(99_999), formatTokens(125_400), formatTokens(1_250_000), formatTokens(3_000_000)],
    ["not reported", "0", "950", "5,670", "99,999", "125k", "1.3M", "3M"]);
  assert.deepEqual([tierName("subscription"), tierName("local"), tierName("cloud-free"), tierName("other"), tierName("toString")],
    ["Subscription", "On the Mac", "Cloud free tier", "other", "toString"]);
});

test("usage is read defensively: only the Mac's format, bounded rows, and numbers that are numbers", () => {
  for (const nothing of [null, undefined, "usage", [], {}, { format: "other/1", totals: {}, rows: [] }, { format: "threadflo-hq-mac/usage/1" },
    { format: "threadflo-hq-mac/usage/1", totals: [], rows: [] }]) assert.equal(readUsage(nothing), null);
  const html = "<img src=x onerror=alert(1)>";
  const odd = readUsage({ format: "threadflo-hq-mac/usage/1", totals: { starts: "9", seconds: -4, input: Number.NaN, output: "12", usdEstimate: "0.5" },
    rows: [{ task: "1", role: html, provider: html.repeat(9), model: "m".repeat(500), tier: 4, starts: 1.4, seconds: 1e999, input: 12.6, output: -1, usdEstimate: -3 }, "row", null,
      ...Array.from({ length: 40 }, () => ({ task: 2, role: "builder", provider: "codex", starts: 1 }))] })!;
  assert.deepEqual(odd.totals, { starts: 0, seconds: 0, input: null, output: null, reported: 0, usdEstimate: null });
  assert.equal(odd.rows.length, 16);
  // Strings stay text for text nodes and are cut short; a wrong type becomes nothing, never a guess.
  assert.deepEqual(odd.rows[0], { task: null, role: html.slice(0, 16), provider: html.repeat(9).slice(0, 24), model: "m".repeat(96), tier: "", starts: 1, seconds: 0,
    input: 13, output: null, reported: 0, usdEstimate: null });
  assert.equal(usageRowText(odd.rows[0]).title.includes("<img"), true);
  // From the receipt when the job finished; else from the last usage event; else nothing.
  assert.equal(jobUsage(finished())?.totals.starts, 7);
  assert.equal(jobUsage(job({ state: "failed" }), [{ kind: "progress", details: { text: "x" } }, { kind: "usage", details: { ...usage, totals: { ...usage.totals, starts: 3 } } },
    { kind: "usage", details: usage }])?.totals.starts, 7);
  assert.equal(jobUsage(job({ state: "failed" }), [{ kind: "failed", details: { reason: "run_incomplete" } }]), null);
  assert.equal(jobUsage(job({ candidate: { receipt: { usage: "none" } } })), null);
  assert.equal(jobUsage(job({ candidate: "text" })), null);
});

test("This week adds up the finished jobs of the last seven days: jobs, hours, and tokens by agent", () => {
  const now = Date.parse("2026-12-20T12:00:00Z");
  assert.equal(weekUsage([], now), null);
  assert.equal(weekUsage([job({ state: "running" }), job({ state: "failed" })], now), null);
  const week = weekUsage([finished(), finished({ updatedAt: "2026-12-14T09:00:00.000Z" }),
    // Eight days old, in the future, and without usage: not counted.
    finished({ updatedAt: "2026-12-12T11:00:00.000Z" }), finished({ updatedAt: "2026-12-21T11:00:00.000Z" }), finished({}, null), job({ state: "queued" })], now)!;
  assert.equal(week.jobs, 2);
  assert.equal(week.seconds, 538);
  assert.equal(week.tokens, 11_040);
  assert.deepEqual(week.agents, [
    { provider: "cloud", name: "Cloud model", tier: "cloud-free", starts: 4, seconds: 240, tokens: 5200 },
    { provider: "codex", name: "Codex", tier: "subscription", starts: 6, seconds: 154, tokens: 2780 },
    { provider: "claude", name: "Claude Code", tier: "subscription", starts: 2, seconds: 120, tokens: 2400 },
    { provider: "local", name: "Local model", tier: "local", starts: 2, seconds: 24, tokens: 660 }]);
  assert.deepEqual([formatHours(week.seconds), formatHours(0), formatHours(45_000), formatHours(3600)], ["0.1 h", "0.0 h", "12.5 h", "1.0 h"]);
  // An agent whose CLI reported nothing keeps null tokens, and the week's total covers only what was reported.
  const silent = weekUsage([finished({}, { format: "threadflo-hq-mac/usage/1", totals: { starts: 1, seconds: 600, input: null, output: null, reported: 0 },
    rows: [{ task: 1, role: "builder", provider: "gemini", model: null, tier: "subscription", starts: 1, seconds: 600, input: null, output: null, reported: 0 }] })], now)!;
  assert.deepEqual([silent.jobs, silent.seconds, silent.tokens, silent.agents[0].tokens], [1, 600, null, null]);
});

test("a pull request is accepted only as this repository's address, for this job, and HQ builds the link", () => {
  assert.equal(pullRequestNumber("https://github.com/Mady356/threadflo/pull/41"), 41);
  for (const url of ["http://github.com/Mady356/threadflo/pull/41", "https://github.com/other/threadflo/pull/41", "https://github.com/Mady356/threadflo/pull/41/files",
    "https://github.com/Mady356/threadflo/pull/041", "https://github.com/Mady356/threadflo/pull/0", "https://github.com/Mady356/threadflo/pull/41?x=1", "https://github.com/Mady356/threadflo/pull/41\n",
    "https://github.com.evil.example/Mady356/threadflo/pull/41", "https://github.com/Mady356/threadflo/issues/41", "javascript:alert(1)", "", null, 41]) assert.equal(pullRequestNumber(url), null, String(url));
  assert.equal(pullRequestUrl(41), "https://github.com/Mady356/threadflo/pull/41");
  const goal = "33333333-3333-4333-8333-333333333333";
  const good = { state: "opened", url: pullRequestUrl(41), branch: "hq/job-33333333", commit: "a".repeat(40) };
  assert.deepEqual(readDeliveryReport(good, goal), { state: "opened", number: 41, branch: good.branch, commit: good.commit });
  assert.ok(readDeliveryReport({ ...good, branch: "hq/job-33333333-2" }, goal));
  for (const bad of [{ url: "https://evil.example/pull/41" }, { branch: "main" }, { branch: "hq/job-44444444" }, { branch: "hq/job-33333333/../main" }, { commit: "HEAD" }, { note: "x" }]) {
    assert.equal(readDeliveryReport({ ...good, ...bad }, goal), null, JSON.stringify(bad));
  }
  assert.deepEqual(readDeliveryReport({ state: "kept", reason: "gh_missing" }, goal), { state: "kept", reason: "gh_missing" });
  for (const bad of [{ state: "kept" }, { state: "kept", reason: "Not a code" }, { state: "kept", reason: "x", detail: "a\nb" }, { state: "kept", reason: "x", url: good.url }, { state: "merged" }, null]) assert.equal(readDeliveryReport(bad, goal), null);
});

test("a finished job says where its draft pull request stands, and when a founder can ask for one", () => {
  const receipt = { objective: "x" };
  const with_ = (delivery: unknown, state = "awaiting_delivery") => job({ state, worker: mac, kind: "note", candidate: { receipt, ...(delivery ? { delivery } : {}) } });
  const opened = with_({ state: "opened", number: 41, branch: "hq/job-33333333", attempt: 1 });
  assert.deepEqual([jobDelivery(opened)!.url, jobStatus(opened).label, canRequestPullRequest(opened)], ["https://github.com/Mady356/threadflo/pull/41", "Draft pull request ready", false]);
  assert.equal(jobDelivery(with_({ state: "opened", number: "41" })), null);
  assert.equal(jobStatus(with_({ state: "opening", attempt: 1 }, "candidate_ready")).label, "Opening a draft pull request");
  assert.equal(jobDelivery(with_({ state: "opening", attempt: 2 }))!.state, "opening");
  // Three tries without an answer: a founder decides.
  const lost = with_({ state: "opening", attempt: 3 });
  assert.deepEqual([jobDelivery(lost)!.state, jobDelivery(lost)!.reason, canRequestPullRequest(lost)], ["kept", "delivery_interrupted", true]);
  for (const [reason, again] of [["gh_not_signed_in", true], ["push_failed", true], ["sensitive_files", false], ["private_text", false], ["patch_changed", false]] as const) {
    const kept = with_({ state: "kept", reason, attempt: 1 });
    assert.deepEqual([jobStatus(kept).label, canRequestPullRequest(kept)], ["Result ready", again], reason);
    assert.doesNotMatch(deliveryReason(reason), /_/);
  }
  // Jobs from before this existed can be asked for. Judge jobs and checks never.
  assert.equal(canRequestPullRequest(with_(null)), true);
  assert.equal(canRequestPullRequest({ ...with_(null), kind: "assess" }), false);
  assert.equal(canRequestPullRequest({ ...with_(null), kind: "steward" }), false);
  assert.equal(canRequestPullRequest(with_({ state: "planned", attempt: 0 })), false);
  assert.equal(canRequestPullRequest({ ...with_(null), plan: { delivery: { mode: "keep", reason: "sensitive_files" } } }), false);
  assert.equal(canRequestPullRequest({ ...with_(null), state: "cancelled" }), false);
});

test("the plan says how the job ends; an older plan says nothing", () => {
  const shape = { format: "threadflo-hq-mac/v5-objective/1", tasks: [], limits: {} };
  const end = (delivery?: unknown) => { const plan = readPlan({ ...shape, ...(delivery ? { delivery } : {}) }); return plan?.kind === "plan" ? endsWith(plan) : null; };
  assert.equal(end(), null);
  const opens = { mode: "draft_pull_request", repository: "Mady356/threadflo", base: "main", branch: "hq/job-33333333" };
  assert.equal(end(opens)!.title, "Opens a draft pull request when it passes");
  assert.match(end(opens)!.detail, /hq\/job-33333333.*Nothing is merged/);
  assert.match(end({ mode: "keep", reason: "gh_missing" })!.detail, /gh\) is not installed/);
  // Another repository or branch is not what HQ would let a Mac do, so it is never described as a pull request to main.
  assert.equal(end({ ...opens, base: "production" })!.title, "Patches stay on the Mac");
});

test("loops: HQ and the Mac app hold the same limits and tests, and read them the same way", () => {
  assert.deepEqual(Object.keys(suites).sort(), [...mac10.suiteNames].sort());
  assert.deepEqual([loopRounds[0], loopRounds.at(-1), loopHours[0], loopHours.at(-1), loopSuites].map(Number),
    [...mac10.loopLimits.rounds, ...mac10.loopLimits.hours, mac10.loopLimits.suites]);
  const good = { rounds: "3", hours: "1", until: ["test:zoho", "test:sales-refunds"] };
  for (const value of [good, defaultLoop, null, [], { ...good, rounds: "1" }, { ...good, rounds: 3 }, { ...good, hours: "5" }, { ...good, until: ["test:zoho", "test:zoho"] },
    { ...good, until: ["toString"] }, { ...good, until: Object.keys(suites).slice(0, 4) }, { ...good, extra: "x" }]) assert.deepEqual(readLoop(value), mac10.readLoop(value), JSON.stringify(value));
  assert.deepEqual([defaultLoop.rounds, defaultLoop.hours], ["5", "2"]);
});

test("loops: a plan, a suggestion and the rounds are read strictly and said plainly", () => {
  const loop = { rounds: "2", hours: "1", until: ["test:zoho"] };
  assert.deepEqual(planLoop({ loop: { ...loop, text: "In rounds." } }), { ...loop, text: "In rounds." });
  for (const plan of [null, {}, { loop: "yes" }, { loop: { ...loop, rounds: "50", text: "" } }]) assert.equal(planLoop(plan), null);
  assert.equal(loopLimits(loop), "Up to 2 rounds or 1 hour");
  assert.match(loopChecks(loop), /Zoho bridge \(test:zoho\)/);
  assert.match(loopChecks(defaultLoop), /only by the example checks/);
  for (const value of [loop, defaultLoop, { ...loop, until: ["test:zoho", "test:sales:v2:fulfilment"] }]) {
    assert.deepEqual(draftLoop("What done means.\n\n" + suggestLoop(value)), { detail: "What done means.", loop: value });
    assert.deepEqual(draftLoop(suggestLoop(value)), { detail: null, loop: value });
  }
  assert.equal(draftObjective({ summary: "Fix it", detail: "Done means X.\n\n" + suggestLoop(loop) }), "Fix it\n\nDone means X.");
  for (const text of [null, "Plain words", "Suggested loop: up to 9 rounds or 1 hour.", "Suggested loop: up to 2 rounds or 1 hour, until test:fast pass.", suggestLoop(loop) + "\nmore"])
    assert.deepEqual(draftLoop(text), { detail: text, loop: null });
  const at = "2026-12-22T10:00:00.000Z", event = (details: unknown, kind = "round") => ({ kind, details, at });
  assert.deepEqual(loopRoundsOf([event({ round: "0", of: "2", outcome: "before_failed", text: "Before" }), event({ text: "x" }, "progress"), event({ round: "77", of: "2" }),
    event({ round: "2", of: "2", outcome: "passed", text: "Passed" })]).map(row => [row.title, row.ok, row.text]), [["Before the first round", false, "Before"], ["Round 2 of 2", true, "Passed"]]);
  for (const code of ["loop_scope", "loop_rounds_used", "loop_time_used", "loop_no_progress", "loop_needs_founder", "loop_round_stopped", "loop_tests_unavailable", "loop_dependencies", "sandbox_unavailable", "loop_invalid"])
    assert.notEqual(reasonText(code), code.replaceAll("_", " "), code);
});

// Vercel builds without the Mac app (.vercelignore), and its build type-checks these files too. An import that is not
// marked passes here and stops every deployment, as #168 did.
test("nothing Vercel type-checks needs the Mac app's files", () => {
  const files = execFileSync("git", ["ls-files", "*.ts", "*.tsx"], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }).split("\n").filter(name => name && !/^(?:hq-mac|bridge-agent)\//.test(name) && existsSync(name));
  for (const name of files) readFileSync(name, "utf8").split("\n").forEach((line, at, lines) => {
    if (/^import .* from "[./]*(?:hq-mac|bridge-agent)\//.test(line)) assert.match(lines[at - 1] ?? "", /^\/\/ @ts-ignore/, name + ":" + (at + 1));
  });
});

test("a Mac's answer about a pull request is read strictly, and only as an answer to what it was asked", () => {
  const checked = { state: "checked", head: "c".repeat(40), main: "d".repeat(40), files: 2, added: 9, removed: 1, linted: 1, suites: ["test:surface"], github: { passed: 0, failed: 4, running: 0 } };
  assert.ok(readShipReport(checked, "checking"));
  for (const [value, asked] of [[checked, "merging"], [checked, "ready"], [checked, undefined], [checked, "constructor"], [{ ...checked, url: "https://evil.test" }, "checking"], [{ ...checked, head: "main" }, "checking"],
    [{ ...checked, suites: ["test:mine"] }, "checking"], [{ ...checked, suites: ["test:surface", "test:surface"] }, "checking"], [{ ...checked, files: 0 }, "checking"], [{ ...checked, github: {} }, "checking"],
    [{ state: "blocked", reason: "Bad Words" }, "checking"], [{ state: "blocked", reason: "x", detail: "a\nb" }, "checking"], [{ state: "merged", head: "c".repeat(40), merge: "x", by_hand: false, exact: true }, "merging"],
    [{ state: "deployment", live: "live" }, "merging"], [{ state: "deployment", live: "yes" }, "watching"], [null, "checking"]] as const) assert.equal(readShipReport(value, asked), null, JSON.stringify(value));
});

test("Merge is offered only for a checked commit, and every state says plainly what is true", () => {
  const checks = { main: "d".repeat(40), files: 1, added: 1, removed: 0, linted: 1, suites: [], github: { passed: 0, failed: 3, running: 1 } };
  const with_ = (ship: unknown, state = "awaiting_delivery") => job({ state, worker: mac, kind: "note", candidate: { receipt: {}, delivery: { state: "opened", number: 41, attempt: 1 }, ...(ship ? { ship } : {}) } });
  const view = (ship: Record<string, unknown>, state?: string) => jobShip(with_(ship, state))!;
  assert.equal(jobShip(with_(null)), null);
  assert.equal(view({ state: "ready", head: "c".repeat(40), checks }).state, "ready");
  // "Ready" without what was checked is not ready.
  for (const bad of [{ state: "ready" }, { state: "ready", head: "c".repeat(40) }, { state: "ready", checks }]) assert.equal(view(bad).state, "blocked");
  assert.deepEqual([view({ state: "merging", attempt: 3 }).reason, view({ state: "checking", attempt: 3 }).reason, view({ state: "merging", attempt: 3 }, "candidate_ready").state], ["merge_unknown", "check_interrupted", "merging"]);
  assert.match(shipText(view({ state: "merging", attempt: 3 })).text, /^Unclear: .*does not know whether it was merged/);
  // An unknown merge may be looked at again, but not changed as if it had not happened.
  assert.deepEqual([canCheck(with_({ state: "merging", attempt: 3 })), canChange(with_({ state: "merging", attempt: 3 }))], [true, false]);
  for (const state of ["merge", "merged", "closed", "close", "replaced"]) assert.equal(canChange(with_({ state })), false, state);
  for (const reason of ["head_changed", "extra_commits"]) assert.equal(canCheck(with_({ state: "blocked", reason })), false);
  assert.equal(canCheck(with_({ state: "blocked", reason: "conflicts" })), true);
  assert.match(mergeMeaning, /rebuilds HQ.*never releases the merchant app/);
  const { passed, not } = checkLines(checks as never);
  assert.match(passed.join(), /Full type check/); assert.match(not.join(), /production build.*browser.*No repository test.*3 failed.*still running/);
  const merged = (extra: object) => shipText(view({ state: "merged", head: "c".repeat(40), merge: "e".repeat(40), ...extra }), "Mady").text;
  assert.match(merged({ live: "waiting" }), /being rebuilt/); assert.match(merged({ live: "live" }), /HQ is live/); assert.match(merged({ live: "failed" }), /FAILED/);
  assert.match(merged({ live: "unknown" }), /could not tell/); assert.match(merged({ exact: false }), /was not checked/); assert.doesNotMatch(merged({ live: "waiting" }), /live with it/);
  assert.equal(jobStatus(with_({ state: "ready", head: "c".repeat(40), checks })).label, "Pull request · ready to merge");
  for (const reason of ["sandbox_unavailable", "types_failed", "release_guard_changed", "merge_unknown", "main_moving"]) assert.doesNotMatch(shipReason(reason), /_/);
});

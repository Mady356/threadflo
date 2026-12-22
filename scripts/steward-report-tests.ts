import assert from "node:assert/strict";
import { test } from "node:test";
import { errorText, isStewardJob, jobKindLabel, jobStatus, openStewardJob, reasonText, stewardSteps, steps, type WorkerJobView } from "../lib/living-map/hq-work";
import { isStewardAgent, readStewardPlan, readStewardReport, stewardAgents, stewardChecks, stewardFormat, stewardLink, stewardPolicy, stewardReceiptFormat,
  stewardTallyText } from "../lib/living-map/steward-report";
// @ts-ignore The Mac app is plain JavaScript with no type declarations, and is outside tsconfig.
import { stewardPlan, stewardReceipt, stewards, stewardFormat as macFormat, stewardReceiptFormat as macReceiptFormat, stewardPolicy as macPolicy } from "../hq-mac/steward.mjs";
// @ts-ignore
import { screened } from "../hq-mac/worker.mjs";

const base = "a".repeat(40), other = "b".repeat(40);
const candidate = (rows: unknown[], extra: Record<string, unknown> = {}) => ({ artifactSha256: "b".repeat(64), verificationKey: "c".repeat(64), verdict: "human_review",
  receipt: { format: stewardReceiptFormat, kind: "steward", agent: "stack-librarian", base, planSha256: "d".repeat(64), ranAt: "2026-12-20T10:00:00.000Z",
    headline: "2 open pull requests in 1 stack", rows, omitted: 0, withheld: 0, caveats: ["One call failed"], kept: "x", ...extra } });
const job = (extra: Partial<WorkerJobView>): WorkerJobView => ({ goal: "g", state: "queued", parked: false, control: null, fence: 0, worker: null, leaseExpiresAt: null,
  stalledAt: null, plan: null, planSha256: null, approvedPlanSha256: null, approvedBy: null, approvedAt: null, proposedBy: null, proposedByName: null, anyDevice: false,
  macApproved: false, macApprovedBy: null, macApprovedAt: null, candidate: null, reason: null, queuedBy: null, queuedAt: "2026-12-20T10:00:00.000Z",
  updatedAt: "2026-12-20T10:00:00.000Z", ...extra });

test("HQ and the Mac name the same four checks, formats and policy", () => {
  assert.deepEqual([...stewardAgents], Object.keys(stewards));
  assert.deepEqual([stewardFormat, stewardReceiptFormat, stewardPolicy], [macFormat, macReceiptFormat, macPolicy]);
  for (const agent of stewardAgents) {
    // The same title in HQ's button row, the job's title and the Mac dialog; the same need for gh.
    assert.equal(stewardChecks[agent].github, stewards[agent].github, agent);
    assert.ok(stewardChecks[agent].button.length <= 24 && stewardChecks[agent].reads.length <= 160, agent);
  }
  assert.equal(isStewardAgent("scan"), false); assert.equal(isStewardAgent("constructor"), false); assert.equal(isStewardAgent(7), false);
});

test("a steward report is read again by HQ: pinned check and commit, known statuses, its own counts and its own links", () => {
  const rows = [{ tone: "attention", title: "#7 · stale base", detail: "Base moved.", ref: "pull/7" }, { tone: "attention", title: "#8 · no review", detail: "", ref: "pull/8" },
    { tone: "unverified", title: "Production", detail: "Not checked.", ref: `compare/${base}...${other}` }, { tone: "ok", title: "Fine", detail: "" },
    { tone: "info", title: "Closed", detail: "x", ref: "javascript:alert(1)" }];
  const report = readStewardReport(candidate(rows), { agent: "stack-librarian", baseline: base })!;
  assert.deepEqual([report.agent, report.base, report.ranAt, report.headline], ["stack-librarian", base, "2026-12-20T10:00:00.000Z", "2 open pull requests in 1 stack"]);
  assert.deepEqual(report.tally, { attention: 2, unverified: 1, info: 1, ok: 1 });
  assert.equal(stewardTallyText(report), "2 need attention · 1 not verified · 1 for information · 1 fine");
  assert.deepEqual(report.rows.map(row => row.href), ["https://github.com/Mady356/threadflo/pull/7", "https://github.com/Mady356/threadflo/pull/8",
    `https://github.com/Mady356/threadflo/compare/${base}...${other}`, null, null]);
  assert.deepEqual(report.history, []);
  // The Mac's own totals are never used: whatever it claims, HQ counts the rows.
  const boasting = readStewardReport(candidate(rows, { tally: { attention: 0, ok: 99 }, omitted: 3, withheld: -4 }))!;
  assert.deepEqual([boasting.tally.attention, boasting.omitted, boasting.withheld], [2, 3, 0]);
  assert.equal(stewardTallyText(boasting), "2 need attention · 1 not verified · 1 for information · 1 fine · 3 more not shown");
  assert.equal(stewardTallyText(readStewardReport(candidate([]))!), "Nothing to report");
  // Another check, another commit, an unknown status, another format, too many rows: not this job's report.
  assert.equal(readStewardReport(candidate(rows), { agent: "release-steward", baseline: base }), null);
  assert.equal(readStewardReport(candidate(rows), { agent: "stack-librarian", baseline: other }), null);
  for (const bad of [candidate([{ tone: "approved", title: "x", detail: "" }]), candidate(rows, { format: "threadflo-hq-mac/assess-receipt/1" }), candidate(rows, { agent: "scan" }),
    candidate(rows, { base: "main" }), candidate(rows, { kind: "assess" }), candidate(Array.from({ length: 81 }, () => rows[0])), candidate("rows" as never), { receipt: null }, null, "x"]) {
    assert.equal(readStewardReport(bad), null);
  }
  // Text is cut to length and control characters never reach the page.
  const long = readStewardReport(candidate([{ tone: "ok", title: "t".repeat(900) + "\u202e", detail: "line\u0000one\nline two" + "d".repeat(900) }], { headline: "h".repeat(900), ranAt: "soon" }))!;
  assert.deepEqual([long.rows[0].title.length, long.rows[0].detail.length, long.headline.length, long.ranAt], [160, 500, 220, null]);
  assert.ok(long.rows[0].detail.startsWith("line one line two"));
  // History lines are kept only for the evaluation check.
  assert.deepEqual(readStewardReport(candidate([], { history: ["{\"a\":1}"] }))!.history, []);
  assert.deepEqual(readStewardReport(candidate([], { agent: "evaluation-steward", history: ["{\"a\":1}", "two\nlines", 7, "x".repeat(4001)] }))!.history, ["{\"a\":1}"]);
  for (const ref of ["pull/7/files", "pull/abc", "compare/main...x", "https://github.com/Mady356/threadflo/pull/7", "../../settings", 7, null]) assert.equal(stewardLink(ref), null);
});

test("what the Mac builds is what HQ reads: the plan and the receipt round-trip", () => {
  const spec = (agent: string, extra = {}) => ({ objective: "x", priority: "normal", baseline: base, repository: "https://github.com/Mady356/threadflo.git", ref: base,
    policy: stewardPolicy, agent, ...extra });
  for (const agent of stewardAgents) {
    const plan = stewardPlan(spec(agent)).plan!;
    assert.deepEqual(readStewardPlan(JSON.parse(JSON.stringify(plan))), { kind: "steward", format: stewardFormat, agent, base, source: stewardChecks[agent].github ? "github" : "checkout",
      reads: plan.reads, compares: agent === "evaluation-steward" ? "0" : null, limits: { starts: "0", minutes: "10" }, boundary: plan.boundary });
    const made = stewardReceipt({ spec: spec(agent), plan, planSha256: "d".repeat(64), ranAt: "2026-12-20T10:00:00.000Z", screen: screened, unsafe: () => false,
      report: { headline: "One", rows: [{ tone: "attention", title: "#7 · stale base", detail: "Base moved.", ref: "pull/7" }], caveats: ["c"] } });
    const read = readStewardReport(JSON.parse(JSON.stringify(made)), { agent, baseline: base })!;
    assert.deepEqual([read.agent, read.headline, read.rows, read.caveats, read.tally.attention],
      [agent, "One", [{ tone: "attention", title: "#7 · stale base", detail: "Base moved.", href: "https://github.com/Mady356/threadflo/pull/7" }], ["c"], 1]);
  }
  for (const bad of [null, {}, { format: stewardFormat, kind: "assess", agent: "stack-librarian", limits: {} }, { format: stewardFormat, kind: "steward", agent: "scan", limits: {} },
    { format: "threadflo-hq-mac/assess/1", kind: "steward", agent: "stack-librarian", limits: {} }]) assert.equal(readStewardPlan(bad), null);
});

test("a steward job is worded as a read-only check in lists, steps, statuses and reasons", () => {
  const steward = job({ kind: "steward", steward: { agent: "stack-librarian", baseline: base } });
  assert.equal(isStewardJob(steward), true); assert.equal(isStewardJob(job({ kind: "assess" })), false);
  assert.deepEqual([jobKindLabel(steward), jobKindLabel(job({ kind: "assess" })), jobKindLabel(job({ kind: "handoff" })), jobKindLabel(job({}))],
    ["Steward job · read only", "Judge job · read only", "HQ job", "HQ job"]);
  assert.equal(stewardSteps.length, steps.length);
  assert.deepEqual([...stewardSteps], ["Check", "Plan", "Approved in HQ", "Confirmed on Mac", "Run (read only)", "Report"]);
  const devices = [{ id: "m", name: "Advik's Mac" }];
  assert.equal(jobStatus({ ...steward, state: "running", worker: "m" }, devices).label, "Checking on Advik's Mac");
  assert.equal(jobStatus({ ...steward, state: "awaiting_delivery" }).label, "Report ready");
  assert.equal(jobStatus({ ...steward, state: "failed", reason: "gh_missing" }).label, "Failed · the GitHub command line tool (gh) is not installed on the Mac");
  for (const reason of ["gh_missing", "gh_not_signed_in", "github_read_failed", "report_rejected", "report_withheld", "steward_failed", "steward_busy", "steward_unavailable"]) {
    assert.notEqual(reasonText(reason), reason.replaceAll("_", " "), reason);
  }
  assert.equal(errorText("already_queued"), "This is already queued.");
  // One open job for each check: the button gives way to a link to it.
  const jobs = [job({ goal: "a", kind: "steward", steward: { agent: "stack-librarian", baseline: base }, state: "failed" }),
    job({ goal: "b", kind: "steward", steward: { agent: "stack-librarian", baseline: base }, state: "awaiting_plan_approval" }),
    job({ goal: "c", kind: "steward", steward: { agent: "findings-triage", baseline: base }, state: "awaiting_delivery" }), job({ goal: "d", kind: "assess", state: "queued" })];
  assert.deepEqual(stewardAgents.map(agent => openStewardJob(jobs, agent)?.goal ?? null), [null, "b", null, null]);
});

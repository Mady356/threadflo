import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { buildAgentNodeContext } from "../lib/living-map/agent-context";
import {
  GRAPH_EDGES, GRAPH_NODES, memberIds, nodeForInsightRule, nodeForProposalCapability, nodeNeighbourhood, nodesForOpsEvent, validateGraph,
  type GraphEdge, type GraphNode,
} from "../lib/living-map/graph";
import { nodeIdParam, withOperator } from "../lib/living-map/http";
import {
  assessInsight, assessProposal, buildAssessmentRow, buildDecisionEvent, buildEngagementEvent, parseEngagementBody, proposalStage,
} from "../lib/living-map/measurement";
import { auditWitnessKey, computeMetric, METRIC_DEFINITIONS, metricsForNode, windowFor, type MetricInputs, type OpsEventRow } from "../lib/living-map/metrics";
import { assessSubject, loadMetricInputs, nodeMetrics, ROW_LIMIT } from "../lib/living-map/sources";
import { INSIGHT_RULES } from "../lib/intelligence/insights";
import { AgentAccessError, agentDecision } from "../lib/observability/agents";
import { noteEngagement } from "../lib/observability/hooks";
import { buildOpsRecord, OPS_EVENT_NAMES } from "../lib/observability/model";
import { isOperator } from "../lib/observability/operators";
import { recordOpsEvent, type OpsSink } from "../lib/observability/record";

const businessA = "11111111-1111-4111-8111-111111111111";
const businessB = "22222222-2222-4222-8222-222222222222";
const userA = "33333333-3333-4333-8333-333333333333";
const insightId = "55555555-5555-4555-8555-555555555555";
const entity = "66666666-6666-4666-8666-666666666666";
const proposalId = "77777777-7777-4777-8777-777777777777";
const operationId = "88888888-8888-4888-8888-888888888888";
const jobId = "99999999-9999-4999-8999-999999999999";
const now = Date.parse("2026-11-07T12:00:00Z");
const window = windowFor(30, now);
const at = (daysAgo: number) => new Date(now - daysAgo * 86_400_000).toISOString();

async function run(name: string, body: () => void | Promise<void>) {
  await body();
  console.log(`ok - ${name}`);
}

// Minimal in-memory stand-in for the Supabase query builder. Records the columns each table was asked for.
class FakeDb {
  selected: Record<string, string[]> = {};
  inserted: Record<string, Record<string, unknown>[]> = {};
  constructor(public tables: Record<string, Record<string, unknown>[]>) {}
  from(table: string) {
    const db = this;
    let rows: Record<string, unknown>[] = (db.tables[table] || []).map((row, index) =>
      ({ id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`, ...row }));
    let single = false;
    let limit: number | undefined;
    let count = false;
    let head = false;
    let insertRow: Record<string, unknown> | null = null;
    const builder: any = {
      select(columns: string, options?: { count?: string; head?: boolean }) {
        db.selected[table] = [...(db.selected[table] || []), ...columns.split(",").map(c => c.trim())];
        count = options?.count === "exact"; head = options?.head === true;
        return builder;
      },
      eq(column: string, value: unknown) { rows = rows.filter((row) => row[column] === value); return builder; },
      in(column: string, values: unknown[]) { rows = rows.filter((row) => values.includes(row[column])); return builder; },
      gte(column: string, value: string) { rows = rows.filter((row) => String(row[column]) >= value); return builder; },
      lte(column: string, value: string) { rows = rows.filter((row) => String(row[column]) <= value); return builder; },
      gt(column: string, value: string) { rows = rows.filter(row => String(row[column]) > value); return builder; },
      order(column: string) { rows.sort((a, b) => String(a[column]).localeCompare(String(b[column]))); return builder; },
      limit(n: number) { limit = n; return builder; },
      abortSignal() { return builder; },
      retry() { return builder; },
      maybeSingle() { single = true; return builder; },
      insert(row: Record<string, unknown>) { insertRow = row; return builder; },
      then(resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) {
        try {
          if (insertRow) {
            const list = (db.inserted[table] ||= []);
            if (list.some((existing) => existing.assessment_hash === insertRow!.assessment_hash)) return resolve({ data: null, error: { code: "23505" } });
            list.push(insertRow);
            return resolve({ data: { id: `row-${list.length}`, assessed_at: at(0) }, error: null });
          }
          return resolve({ data: single ? rows[0] ?? null : head ? null : rows.slice(0, limit), count: count ? rows.length : null, error: null });
        } catch (error) {
          return reject(error);
        }
      },
    };
    return builder;
  }
}

const event = (name: string, status: string, business = businessA, op: string | null = null, extra: Partial<OpsEventRow> = {}): OpsEventRow =>
  ({ name, status, business_id: business, operation_id: op, entity_id: null, metadata: {}, occurred_at: at(1), ...extra });

function inputsWith(partial: Partial<MetricInputs>, sources: string[]): MetricInputs {
  return {
    window,
    sources: Object.fromEntries(sources.map((table) => [table, { table, rowsLoaded: 1, rowLimit: ROW_LIMIT, truncated: false, available: true }])),
    ...partial,
  };
}

async function main() {
  await run("graph is structurally valid", () => {
    assert.deepEqual(validateGraph(), []);
  });

  await run("core node ids are stable", () => {
    const ids = new Set(GRAPH_NODES.map((node) => node.id));
    for (const id of ["module:purchase", "module:production", "module:sales", "module:masters", "module:inventory", "module:intelligence",
      "module:vision", "module:bridge", "module:accounting", "module:observability", "workflow:purchase.inward", "workflow:sales.sale",
      "workflow:production.job-issue", "step:invoice.processing", "capability:action.production-due-date", "infra:outcome-assessments",
      // The second HQ's saved records refer to these twelve. The four after them are the new outside systems.
      "technology:models", "technology:sync", "technology:agents", "intelligence:external", "intelligence:competitors", "intelligence:geography",
      "intelligence:signals", "intelligence:communications", "intelligence:decisions", "intelligence:reorder", "intelligence:assortment",
      "intelligence:categories", "integration:tally", "integration:shopify", "integration:razorpay", "integration:whatsapp"]) {
      assert.ok(ids.has(id), `missing stable id ${id}`);
    }
  });

  await run("every evidence path exists in the repository", () => {
    for (const node of GRAPH_NODES) {
      const { code, specs = [], tests = [], migrations = [] } = node.evidence;
      for (const path of [...code, ...specs, ...tests, ...migrations]) assert.ok(existsSync(path), `${node.id}: ${path} does not exist`);
    }
  });

  await run("invalid graphs are rejected", () => {
    const base: GraphNode[] = [
      { id: "module:alpha", kind: "module", name: "A", summary: "", status: "implemented", evidence: { code: ["x"] } },
      { id: "entity:beta", kind: "entity", name: "B", summary: "", status: "implemented", evidence: { code: ["x"] } },
      { id: "entity:gamma", kind: "entity", name: "C", summary: "", status: "implemented", evidence: { code: ["x"] } },
    ];
    const belongs: GraphEdge[] = [{ from: "entity:beta", kind: "belongs_to", to: "module:alpha" }, { from: "entity:gamma", kind: "belongs_to", to: "module:alpha" }];
    const codes = (nodes: GraphNode[], edges: GraphEdge[]) => validateGraph(nodes, edges).map((problem) => problem.code);
    assert.deepEqual(codes(base, belongs), []);
    assert.ok(codes(base, [...belongs, { from: "entity:beta", kind: "writes_to", to: "entity:gamma" }]).includes("invalid_relationship"));
    assert.ok(codes(base, [...belongs, { from: "entity:beta", kind: "belongs_to", to: "module:missing" }]).includes("dangling_edge"));
    assert.ok(codes(base, [...belongs, belongs[0]]).includes("duplicate_edge"));
    assert.ok(codes([...base, base[1]], belongs).includes("duplicate_node"));
    assert.ok(codes(base, [belongs[0]]).includes("orphan_node"));
    // The two later kinds: intelligence needs a home, shared technology does not, and neither may write records.
    const later: GraphNode[] = [
      { id: "technology:delta", kind: "technology", name: "D", summary: "", status: "implemented", evidence: { code: ["x"] } },
      { id: "intelligence:epsilon", kind: "intelligence", name: "E", summary: "", status: "implemented", evidence: { code: ["x"] } },
    ];
    const home: GraphEdge = { from: "intelligence:epsilon", kind: "belongs_to", to: "module:alpha" };
    assert.deepEqual(codes([...base, ...later], [...belongs, home, { from: "intelligence:epsilon", kind: "depends_on", to: "technology:delta" }]), []);
    assert.ok(codes([...base, ...later], belongs).includes("orphan_node"));
    assert.ok(codes([...base, ...later], [...belongs, home, { from: "technology:delta", kind: "writes_to", to: "entity:beta" }]).includes("invalid_relationship"));
    assert.ok(codes([...base, ...later], [...belongs, home, { from: "entity:beta", kind: "belongs_to", to: "technology:delta" }]).includes("invalid_relationship"));
    assert.ok(codes([...base, { ...later[0], id: "tech:delta" }], belongs).includes("bad_id"));
    assert.ok(codes([...base, { ...base[1], id: "module:wrong" }], belongs).includes("kind_prefix_mismatch"));
    assert.ok(codes([...base, { ...base[1], id: "entity:Bad Id" }], belongs).includes("bad_id"));
    assert.ok(codes([{ ...base[0] }, { ...base[1], status: "partial" }, base[2]], belongs).includes("missing_gap"));
    assert.ok(codes(base, [...belongs, { from: "module:alpha", kind: "depends_on", to: "module:alpha" }]).includes("self_edge"));
  });

  await run("every emitted ops event maps to exactly one node; reserved events are declared", () => {
    const reserved = new Set(GRAPH_NODES.flatMap((node) => node.telemetry?.reservedOpsEvents || []));
    for (const name of OPS_EVENT_NAMES) {
      const owners = nodesForOpsEvent(name);
      if (reserved.has(name)) assert.equal(owners.length, 0, `${name} is reserved and bound`);
      else assert.equal(owners.length, 1, `${name} maps to ${owners.length} nodes`);
    }
    for (const node of GRAPH_NODES) {
      const outcomes = node.telemetry?.outcomes;
      if (!outcomes) continue;
      const bound = new Set(memberIds(node.id).flatMap((id) => GRAPH_NODES.find((n) => n.id === id)?.telemetry?.opsEvents || []));
      for (const name of [...outcomes.success, ...outcomes.failure]) assert.ok(bound.has(name), `${node.id} outcome ${name} not bound in its subtree`);
    }
  });

  await run("insight rules and proposal capabilities map to nodes with matching status", () => {
    for (const rule of INSIGHT_RULES) {
      const id = nodeForInsightRule(rule.id);
      assert.ok(id, `rule ${rule.id} has no node`);
      const node = GRAPH_NODES.find((n) => n.id === id)!;
      assert.equal(node.status === "disabled", !rule.enabled, `${rule.id} status mismatch`);
    }
    assert.equal(nodeForProposalCapability("purchase.delivery"), "capability:action.purchase-delivery");
    assert.equal(nodeForProposalCapability("production.due_date"), "capability:action.production-due-date");
    assert.equal(nodeForProposalCapability("production.draft"), null);
  });

  await run("neighbourhood returns both directions and only real nodes", () => {
    const hood = nodeNeighbourhood("workflow:purchase.inward")!;
    assert.ok(hood.outgoing.some((edge) => edge.kind === "belongs_to" && edge.to === "module:purchase"));
    assert.ok(hood.incoming.some((edge) => edge.from === "step:invoice.review" && edge.kind === "triggers"));
    assert.ok(hood.related.every((node) => GRAPH_NODES.some((n) => n.id === node.id)));
    assert.equal(nodeNeighbourhood("module:missing"), null);
    assert.equal(nodeIdParam("module%3Apurchase"), "module:purchase");
    assert.equal(nodeIdParam("module:purchase"), "module:purchase");
  });

  const insight = { id: insightId, businessId: businessA, occurrence: 2, rule: "jobs-overdue", ruleVersion: "jobs-overdue-v1" };
  const actor = { businessId: businessA, userId: userA };

  await run("engagement events are sanitised, versioned and idempotent", () => {
    const displayed = buildEngagementEvent(actor, insight, "displayed", "ask_landing")!;
    assert.equal(displayed.idempotencyKey, `intelligence.insight_displayed:${insightId}:2:${userA}`);
    const built = buildOpsRecord(displayed)!;
    assert.deepEqual(built.event.metadata, { rule: "jobs-overdue", ruleVersion: "jobs-overdue-v1", occurrence: 2, surface: "ask_landing" });
    assert.equal(built.event.workflow, "intelligence");
    assert.equal(built.event.entity_type, "insight");
    assert.equal(buildEngagementEvent(actor, insight, "opened", "insight_list")!.idempotencyKey, `intelligence.insight_opened:${insightId}:2:${userA}`);
    // Another business's insight never produces an event for this actor.
    assert.equal(buildEngagementEvent({ businessId: businessB, userId: userA }, insight, "displayed", "ask_landing"), null);
    assert.equal(buildEngagementEvent(actor, { ...insight, occurrence: 0 }, "displayed", "ask_landing"), null);
    assert.equal(buildEngagementEvent(actor, insight, "displayed", "elsewhere" as never), null);
    const rejected = buildOpsRecord(buildDecisionEvent(actor, insight, "dismissed")!)!;
    assert.equal(rejected.event.metadata && (rejected.event.metadata as Record<string, unknown>).decision, "rejected");
    assert.equal((buildOpsRecord(buildDecisionEvent(actor, insight, "snoozed")!)!.event.metadata as Record<string, unknown>).decision, "deferred");
  });

  await run("metadata allowlist still drops sensitive values", () => {
    const built = buildOpsRecord({ ...buildEngagementEvent(actor, insight, "displayed", "ask_landing")!, metadata: {
      rule: "Has Spaces", ruleVersion: "v1; drop table", decision: "x".repeat(40), phone: "9876543210", note: "customer said hi", occurrence: "2",
    } })!;
    assert.deepEqual(built.event.metadata, {});
  });

  await run("engagement body validation is strict", () => {
    const good = { action: "insight-engagement", id: insightId, entity, kind: "displayed", surface: "insight_list" };
    assert.equal(parseEngagementBody(good).ok, true);
    for (const bad of [
      null, [], { ...good, kind: "accepted" }, { ...good, id: "nope" }, { ...good, entity: "x" }, { ...good, surface: "home" },
      { ...good, businessId: businessB }, { ...good, decision: "rejected" }, { ...good, metadata: { phone: "1" } },
    ]) assert.equal(parseEngagementBody(bad).ok, false, JSON.stringify(bad));
  });

  await run("duplicate engagement inserts once", async () => {
    const keys = new Set<string>();
    let errors = 0;
    const sink: OpsSink = {
      async insertEvent(row) {
        const key = `${row.business_id}:${row.idempotency_key}`;
        if (keys.has(key)) return { status: "duplicate" };
        keys.add(key);
        return { status: "ok", id: insightId };
      },
      async insertError() { errors += 1; },
      async noteSignal() {},
    };
    const input = buildEngagementEvent(actor, insight, "displayed", "ask_landing")!;
    assert.deepEqual(await recordOpsEvent(input, sink), { ok: true, duplicate: false, eventId: insightId });
    assert.equal((await recordOpsEvent(input, sink)).duplicate, true);
    assert.equal(keys.size, 1);
    assert.equal(errors, 0);
  });

  await run("analytics failure never throws into the caller", async () => {
    const broken: OpsSink = {
      async insertEvent() { throw new Error("db down"); },
      async insertError() { throw new Error("db down"); },
      async noteSignal() { throw new Error("db down"); },
    };
    assert.deepEqual(await recordOpsEvent(buildEngagementEvent(actor, insight, "displayed", "ask_landing")!, broken), { ok: false, duplicate: false, eventId: null });
    await noteEngagement(null);
    await noteEngagement(buildDecisionEvent(actor, insight, "dismissed"));
    const inputs = await loadMetricInputs([GRAPH_NODES.find((node) => node.id === "module:purchase")!], { window, businessId: null }, null);
    const metric = metricsForNode("module:purchase").find((m) => m.id === "workflow.failure_rate")!;
    const result = computeMetric(metric, "module:purchase", inputs);
    assert.equal(result.state, "unavailable");
    assert.equal(result.value, null);
  });

  await run("proposal stages separate accepted from executed", () => {
    assert.deepEqual(proposalStage({ status: "ready" }, null, null), { decision: null, outcome: "pending", executionEvidence: "unavailable" });
    assert.equal(proposalStage({ status: "awaiting" }, null, null).decision, "accepted");
    assert.equal(proposalStage({ status: "awaiting" }, null, null).outcome, "pending");
    assert.deepEqual(proposalStage({ status: "applied" }, { operationId }, null), { decision: "accepted", outcome: "executed", executionEvidence: "transaction_verified" });
    assert.deepEqual(proposalStage({ status: "applied" }, null, null), { decision: "accepted", outcome: "not_executed", executionEvidence: "insufficient" });
    assert.equal(proposalStage({ status: "applied" }, { operationId }, false).outcome, "not_executed");
    assert.equal(proposalStage({ status: "discarded" }, null, null).decision, "rejected");
    assert.equal(proposalStage({ status: "declined" }, null, null).decision, "rejected");
    assert.equal(proposalStage({ status: "expired" }, null, null).outcome, "lapsed");
    assert.equal(proposalStage({ status: "failed" }, null, null).outcome, "execution_failed");
  });

  const proposal = { id: proposalId, businessId: businessA, capability: "production.due_date", status: "applied", rules: "recorded-v2.1", operationId, createdAt: at(2) };

  await run("assessment rows keep version references and refuse overclaims", () => {
    const row = buildAssessmentRow(assessProposal(proposal, "capability:action.production-due-date", { operationId }, true));
    assert.ok(row.ok);
    if (!row.ok) return;
    assert.equal(row.row.subject_version, "recorded-v2.1");
    assert.equal(row.row.operation_id, operationId);
    assert.equal(row.row.outcome, "executed");
    assert.equal(row.row.outcome_evidence, "unavailable");
    assert.equal(row.row.causal_status, "not_assessed");
    assert.match(row.row.assessment_hash, /^[0-9a-f]{64}$/);
    const again = buildAssessmentRow(assessProposal(proposal, "capability:action.production-due-date", { operationId }, true));
    assert.ok(again.ok && again.row.assessment_hash === row.row.assessment_hash);
    const unverified = buildAssessmentRow(assessProposal(proposal, "capability:action.production-due-date", null, true));
    assert.ok(unverified.ok && unverified.row.operation_id === null && unverified.row.outcome === "not_executed" && unverified.row.assessment_hash !== row.row.assessment_hash);
    const base = assessProposal(proposal, "capability:action.production-due-date", { operationId }, true);
    assert.equal(buildAssessmentRow({ ...base, operationId: null }).ok, false);
    assert.equal(buildAssessmentRow({ ...base, executionEvidence: "user_reported" }).ok, false);
    assert.equal(buildAssessmentRow({ ...base, causalStatus: "established" as never }).ok, false);
    assert.equal(buildAssessmentRow({ ...base, nodeId: "capability:invented" }).ok, false);
    assert.equal(buildAssessmentRow({ ...base, subjectVersion: "" }).ok, false);
    assert.equal(buildAssessmentRow({ ...base, evidence: [{ table: "sale_entries", id: proposalId }] }).ok, false);
    const insightRow = buildAssessmentRow(assessInsight({ ...insight, status: "resolved" }, "capability:insight.jobs-overdue", "rejected"));
    assert.ok(insightRow.ok && insightRow.row.outcome === "condition_resolved" && insightRow.row.causal_status === "observed_change_only" && insightRow.row.execution_evidence === "unavailable");
  });

  await run("failure rate uses declared denominators and states", () => {
    const metric = METRIC_DEFINITIONS.find((m) => m.id === "workflow.failure_rate")!;
    const events = [
      ...Array.from({ length: 18 }, (_, i) => event("purchase.created", "success", businessA, `op-${i}`)),
      event("purchase.return_created", "success", businessB, "op-r"),
      event("purchase.failed", "failure", businessA, "op-0"),
      event("purchase.failed", "failure", businessB, "op-x"),
      event("invoice.upload_failed", "failure"),
    ];
    const ok = computeMetric(metric, "module:purchase", inputsWith({ opsEvents: events }, ["ops_events"]));
    assert.equal(ok.state, "ok");
    assert.equal(ok.numerator, 2);
    assert.equal(ok.denominator, 21);
    assert.equal(ok.sampleSize, 21);
    assert.equal(ok.coverage.businesses, 2);
    assert.ok(Math.abs((ok.value as number) - 2 / 21) < 1e-9);
    const small = computeMetric(metric, "module:purchase", inputsWith({ opsEvents: events.slice(0, 3) }, ["ops_events"]));
    assert.equal(small.state, "insufficient_data");
    assert.equal(small.reason, "below_minimum_sample");
    assert.equal(small.value, null);
    assert.equal(small.denominator, 3);
    const none = computeMetric(metric, "module:purchase", inputsWith({ opsEvents: [] }, ["ops_events"]));
    assert.equal(none.state, "insufficient_data");
    assert.equal(none.reason, "no_observations");
    assert.equal(none.value, null);
    const truncated = computeMetric(metric, "module:purchase", { ...inputsWith({ opsEvents: events }, []), sources: { ops_events: { table: "ops_events", rowsLoaded: ROW_LIMIT, rowLimit: ROW_LIMIT, truncated: true, available: true } } });
    assert.equal(truncated.state, "insufficient_data");
    assert.equal(truncated.reason, "row_limit_reached");
    const missing = computeMetric(metric, "module:purchase", inputsWith({ opsEvents: events }, []));
    assert.equal(missing.state, "unavailable");
    assert.equal(metricsForNode("workflow:purchase.inward").some((m) => m.id === "workflow.failure_rate"), false, "purchase.failed is not attributable to inward alone");
    assert.equal(metricsForNode("workflow:vision.garment-analysis").some((m) => m.id === "workflow.failure_rate"), false, "garment jobs emit no success event");
  });

  await run("retry and unfinished rates count operations, not events", () => {
    const retry = METRIC_DEFINITIONS.find((m) => m.id === "workflow.retry_rate")!;
    const events = [
      event("production.job_failed", "failure", businessA, "a"), event("production.job_created", "success", businessA, "a"),
      event("production.job_failed", "failure", businessA, "b"), event("production.job_failed", "failure", businessA, "b"),
      // Same operation id in another business is a different operation.
      event("production.job_created", "success", businessB, "a"),
      ...Array.from({ length: 20 }, (_, i) => event("production.job_created", "success", businessA, `ok-${i}`)),
      event("production.job_created", "success", businessA, null),
    ];
    const result = computeMetric(retry, "workflow:production.job-issue", inputsWith({ opsEvents: events }, ["ops_events"]));
    assert.equal(result.numerator, 2);
    assert.equal(result.denominator, 23);
    const unfinished = METRIC_DEFINITIONS.find((m) => m.id === "invoice.unfinished_rate")!;
    const invoice = [
      ...Array.from({ length: 20 }, (_, i) => event("invoice.upload_started", "started", businessA, `u-${i}`)),
      ...Array.from({ length: 15 }, (_, i) => event("invoice.upload_completed", "success", businessA, `u-${i}`)),
    ];
    const u = computeMetric(unfinished, "step:invoice.upload", inputsWith({ opsEvents: invoice }, ["ops_events"]));
    assert.equal(u.numerator, 5);
    assert.equal(u.denominator, 20);
    assert.equal(u.value, 0.25);
  });

  await run("pending instrumentation returns unavailable, never zero", () => {
    for (const id of ["insight.display_rate", "insight.open_rate", "insight.rejection_rate"]) {
      const metric = METRIC_DEFINITIONS.find((m) => m.id === id)!;
      const result = computeMetric(metric, "capability:insight.jobs-overdue", inputsWith({ opsEvents: [], insights: [] }, ["ops_events", "intelligence_insights"]));
      assert.equal(result.state, "unavailable");
      assert.equal(result.reason, "not_instrumented");
      assert.equal(result.value, null);
      assert.equal(result.numerator, null);
    }
    assert.equal(metricsForNode("capability:insight.supplier-quality").length, 0, "disabled rules have no metrics");
  });

  await run("insight and proposal metrics", () => {
    const insights = Array.from({ length: 20 }, (_, i) => ({ id: `i-${i}`, business_id: businessA, rule: "jobs-overdue", rule_version: "jobs-overdue-v1", occurrence: 1, status: i < 5 ? "resolved" : "open", first_detected_at: at(3) }));
    insights.push({ id: "old", business_id: businessA, rule: "jobs-overdue", rule_version: "jobs-overdue-v1", occurrence: 1, status: "resolved", first_detected_at: at(45) });
    insights.push({ id: "other-rule", business_id: businessA, rule: "slow-movers", rule_version: "slow-movers-v1", occurrence: 1, status: "resolved", first_detected_at: at(3) });
    const resolution = computeMetric(METRIC_DEFINITIONS.find((m) => m.id === "insight.resolution_rate")!, "capability:insight.jobs-overdue", inputsWith({ insights }, ["intelligence_insights"]));
    assert.equal(resolution.numerator, 5);
    assert.equal(resolution.denominator, 20);
    const decided = [
      event("intelligence.insight_decided", "success", businessA, null, { metadata: { rule: "jobs-overdue", decision: "rejected" } }),
      event("intelligence.insight_decided", "success", businessA, null, { metadata: { rule: "jobs-overdue", decision: "deferred" } }),
      event("intelligence.insight_decided", "success", businessA, null, { metadata: { rule: "slow-movers", decision: "rejected" } }),
    ];
    const decisions = computeMetric(METRIC_DEFINITIONS.find((m) => m.id === "insight.decisions")!, "capability:insight.jobs-overdue", inputsWith({ opsEvents: decided }, ["ops_events"]));
    assert.equal(decisions.value, 2);
    assert.deepEqual(decisions.breakdown, { rejected: { numerator: 1, denominator: null }, deferred: { numerator: 1, denominator: null } });

    const proposals = [
      ...Array.from({ length: 12 }, (_, i) => ({ id: `p-${i}`, business_id: businessA, capability: "production.due_date", status: "applied", operation_id: `op-${i}`, created_at: at(2) })),
      ...Array.from({ length: 8 }, (_, i) => ({ id: `d-${i}`, business_id: businessA, capability: "production.due_date", status: i < 4 ? "discarded" : "declined", operation_id: `od-${i}`, created_at: at(2) })),
      ...Array.from({ length: 5 }, (_, i) => ({ id: `r-${i}`, business_id: businessA, capability: "production.due_date", status: "ready", operation_id: `or-${i}`, created_at: at(2) })),
      { id: "s", business_id: businessA, capability: "production.due_date", status: "stale", operation_id: "os", created_at: at(2) },
    ];
    const acceptance = computeMetric(METRIC_DEFINITIONS.find((m) => m.id === "proposal.acceptance_rate")!, "capability:action.production-due-date", inputsWith({ proposals }, ["intelligence_proposals"]));
    assert.equal(acceptance.numerator, 12);
    assert.equal(acceptance.denominator, 20, "pending and stale proposals have no decision");
    const audit = new Set(Array.from({ length: 10 }, (_, i) => auditWitnessKey(businessA, `op-${i}`)));
    const verified = computeMetric(METRIC_DEFINITIONS.find((m) => m.id === "proposal.verified_execution_rate")!, "capability:action.production-due-date",
      inputsWith({ proposals, auditOperations: audit }, ["intelligence_proposals", "intelligence_audit"]));
    assert.equal(verified.numerator, 10);
    assert.equal(verified.denominator, 12);
    const noAudit = computeMetric(METRIC_DEFINITIONS.find((m) => m.id === "proposal.verified_execution_rate")!, "capability:action.production-due-date",
      inputsWith({ proposals }, ["intelligence_proposals", "intelligence_audit"]));
    assert.equal(noAudit.state, "unavailable");
  });

  await run("extraction metrics break down by model and prompt version", () => {
    const rows = [
      ...Array.from({ length: 15 }, () => ({ business_id: businessA, status: "ready", model: "m1", prompt_version: "p1", created_at: at(1) })),
      ...Array.from({ length: 5 }, () => ({ business_id: businessA, status: "failed", model: "m2", prompt_version: "p1", created_at: at(1) })),
      { business_id: businessA, status: "processing", model: "m2", prompt_version: "p1", created_at: at(1) },
    ];
    const result = computeMetric(METRIC_DEFINITIONS.find((m) => m.id === "extraction.failure_rate")!, "model:invoice-extraction", inputsWith({ extractions: rows }, ["document_extractions"]));
    assert.equal(result.denominator, 20);
    assert.equal(result.numerator, 5);
    assert.deepEqual(result.breakdown, { "m1@p1": { numerator: 0, denominator: 15 }, "m2@p1": { numerator: 5, denominator: 5 } });
  });

  await run("business filter isolates metrics and loaders select no sensitive columns", async () => {
    // nodeMetrics uses the current clock for its live lookback window.
    const occurredAt = new Date(Date.now() - 86_400_000).toISOString();
    const opsEvents = [
      ...Array.from({ length: 25 }, (_, i) => ({ ...event("sale.completed", "success", businessA, `a-${i}`), occurred_at: occurredAt })),
      ...Array.from({ length: 25 }, (_, i) => ({ ...event("sale.failed", "failure", businessB, `b-${i}`), occurred_at: occurredAt })),
    ];
    const db = new FakeDb({ ops_events: opsEvents as never });
    const all = await nodeMetrics("module:sales", { days: 30 }, db as never);
    const onlyA = await nodeMetrics("module:sales", { days: 30, businessId: businessA }, db as never);
    const failureAll = all!.find((m) => m.id === "workflow.failure_rate")!;
    const failureA = onlyA!.find((m) => m.id === "workflow.failure_rate")!;
    assert.equal(failureAll.denominator, 50);
    assert.equal(failureAll.coverage.businesses, 2);
    assert.equal(failureA.denominator, 25);
    assert.equal(failureA.numerator, 0);
    assert.equal(failureA.coverage.businesses, 1);
    assert.equal(await nodeMetrics("module:invented", {}, db as never), null);
    const sensitive = ["description", "summary", "title", "evidence", "raw_extraction_json", "normalized_extraction_json", "provenance_json", "sanitized_message", "message", "stack", "payload", "result", "before_document", "after_document"];
    const deep = new FakeDb({});
    for (const node of GRAPH_NODES) await nodeMetrics(node.id, {}, deep as never);
    for (const [table, columns] of Object.entries(deep.selected)) {
      for (const column of columns) assert.ok(!sensitive.includes(column), `${table}.${column} must not be selected`);
    }
  });

  await run("assessment links to the authoritative operation of the same business", async () => {
    const applied = { id: proposalId, business_id: businessA, capability: "production.due_date", status: "applied", rules: "recorded-v2.1", operation_id: operationId, record_id: jobId, created_at: at(2) };
    const linked = new FakeDb({
      intelligence_proposals: [applied],
      intelligence_audit: [{ operation_id: operationId, business_id: businessA }],
      production_job_events: [{ id: operationId, production_job_id: jobId }],
    });
    const result = await assessSubject({ subjectKind: "proposal", subjectId: proposalId }, linked as never);
    assert.ok(result.ok);
    if (!result.ok) return;
    assert.equal(result.inserted, true);
    assert.equal(result.assessment.business_id, businessA);
    assert.equal(result.assessment.outcome, "executed");
    assert.equal(result.assessment.operation_id, operationId);
    const repeat = await assessSubject({ subjectKind: "proposal", subjectId: proposalId }, linked as never);
    assert.ok(repeat.ok && repeat.inserted === false, "identical assessment is stored once");

    // An audit row for the same operation id in another business must not verify this proposal.
    const crossTenant = new FakeDb({
      intelligence_proposals: [applied],
      intelligence_audit: [{ operation_id: operationId, business_id: businessB }],
      production_job_events: [{ id: operationId, production_job_id: jobId }],
    });
    const cross = await assessSubject({ subjectKind: "proposal", subjectId: proposalId }, crossTenant as never);
    assert.ok(cross.ok && cross.assessment.outcome === "not_executed" && cross.assessment.operation_id === null);

    // The Production event must belong to the proposal's job.
    const wrongJob = new FakeDb({
      intelligence_proposals: [applied],
      intelligence_audit: [{ operation_id: operationId, business_id: businessA }],
      production_job_events: [{ id: operationId, production_job_id: entity }],
    });
    const wrong = await assessSubject({ subjectKind: "proposal", subjectId: proposalId }, wrongJob as never);
    assert.ok(wrong.ok && wrong.assessment.outcome === "not_executed");

    // purchase.delivery audits are keyed by the proposal id.
    const delivery = new FakeDb({
      intelligence_proposals: [{ ...applied, capability: "purchase.delivery", operation_id: null, record_id: null }],
      intelligence_audit: [{ operation_id: proposalId, business_id: businessA }],
    });
    const d = await assessSubject({ subjectKind: "proposal", subjectId: proposalId }, delivery as never);
    assert.ok(d.ok && d.assessment.outcome === "executed" && d.assessment.node_id === "capability:action.purchase-delivery");

    assert.equal((await assessSubject({ subjectKind: "proposal", subjectId: "not-a-uuid" }, linked as never)).ok, false);
    assert.equal((await assessSubject({ subjectKind: "sale", subjectId: proposalId }, linked as never)).ok, false);
    const missing = await assessSubject({ subjectKind: "proposal", subjectId: insightId }, linked as never);
    assert.ok(!missing.ok && missing.status === 404);
    assert.equal((await assessSubject({ subjectKind: "proposal", subjectId: proposalId }, null)).ok, false);
  });

  await run("insight assessment attributes a decision only when unambiguous", async () => {
    const row = { id: insightId, business_id: businessA, rule: "jobs-overdue", rule_version: "jobs-overdue-v1", occurrence: 2, status: "resolved" };
    const decision = (who: string, value: string, occurrence = 2, business = businessA) =>
      ({ business_id: business, name: "intelligence.insight_decided", entity_id: insightId, actor: who, metadata: { occurrence, decision: value } });
    const one = await assessSubject({ subjectKind: "insight", subjectId: insightId }, new FakeDb({
      intelligence_insights: [row], ops_events: [decision("a", "rejected"), decision("b", "rejected"), decision("c", "deferred", 1), decision("d", "deferred", 2, businessB)],
    }) as never);
    assert.ok(one.ok && one.assessment.decision === "rejected" && one.assessment.subject_occurrence === 2 && one.assessment.subject_version === "jobs-overdue-v1");
    const split = await assessSubject({ subjectKind: "insight", subjectId: insightId }, new FakeDb({
      intelligence_insights: [row], ops_events: [decision("a", "rejected"), decision("b", "deferred")],
    }) as never);
    assert.ok(split.ok && split.assessment.decision === null);
  });

  await run("agent boundaries are unchanged and the node context is restricted", () => {
    assert.equal(agentDecision("investigation", "read_product_node"), "allowed");
    for (const role of ["engineering", "verification", "product"] as const) assert.equal(agentDecision(role, "read_product_node"), "later");
    assert.equal(agentDecision("helper", "read_product_node"), "denied");
    for (const role of ["helper", "investigation", "engineering", "verification", "product"] as const) {
      assert.equal(agentDecision(role, "deploy"), "denied");
      assert.equal(agentDecision(role, "mutate_business"), "denied");
    }
    const incidents = { available: true as const, signals: [{ fingerprint: "abcdef0123456789abcd", classification: "timeout", workflow: "purchase", businessCount: 2, occurrenceCount: 4, sharing: "suspected_shared", updatedAt: at(1) }], openIssues: { open: 1, investigating: 0, modules: ["purchase"] }, appVersions: [{ version: "0.1.0", events: 3 }] };
    assert.throws(() => buildAgentNodeContext({ role: "investigation", operator: false, nodeId: "module:purchase", metrics: [], incidents }), AgentAccessError);
    assert.throws(() => buildAgentNodeContext({ role: "helper", operator: true, nodeId: "module:purchase", metrics: [], incidents }), AgentAccessError);
    assert.throws(() => buildAgentNodeContext({ role: "engineering", operator: true, nodeId: "module:purchase", metrics: [], incidents }), /not available yet/);
    const context = buildAgentNodeContext({ role: "investigation", operator: true, nodeId: "workflow:production.workspace", metrics: [], incidents });
    assert.equal(context.trustedInstructions, null);
    assert.deepEqual(context.permissions, { deploy: false, mutateBusiness: false, changeCode: false, readTenantRecords: false });
    assert.ok(context.limitations.some((text) => text.includes("emit no ops_events")));
    const text = JSON.stringify(context);
    assert.ok(!/business_?id/i.test(text), "agent context must not carry business ids");
    assert.ok(!text.includes(businessA));
  });

  await run("internal routes are operator-only", async () => {
    assert.equal(isOperator(userA, ""), false);
    assert.equal(isOperator(userA, `${userA}`), true);
    let ran = false;
    const handler = async () => { ran = true; return new Response("ok"); };
    assert.equal((await withOperator(handler, async () => null)).status, 404);
    assert.equal((await withOperator(handler, async () => { throw new Error("auth down"); })).status, 404);
    assert.equal(ran, false);
    assert.equal((await withOperator(handler, async () => ({ id: userA }))).status, 200);
    const failed = await withOperator(async () => { throw new Error("secret detail"); }, async () => ({ id: userA }));
    assert.equal(failed.status, 503);
    assert.ok(!(await failed.text()).includes("secret detail"));
    // Real route modules with no session resolve to the same 404.
    const graph = await import("../app/api/internal/living-map/graph/route");
    const overview = await import("../app/api/internal/living-map/overview/route");
    const node = await import("../app/api/internal/living-map/nodes/[id]/route");
    const metrics = await import("../app/api/internal/living-map/nodes/[id]/metrics/route");
    const agent = await import("../app/api/internal/living-map/nodes/[id]/agent-context/route");
    const assessments = await import("../app/api/internal/living-map/assessments/route");
    const params = { params: Promise.resolve({ id: "module:purchase" }) };
    const request = new Request("http://localhost/api/internal/living-map");
    const responses = [
      await graph.GET(), await overview.GET(request), await node.GET(request, params), await metrics.GET(request, params),
      await agent.GET(request, params), await assessments.GET(request),
      await assessments.POST(new Request("http://localhost/x", { method: "POST", body: JSON.stringify({ subjectKind: "proposal", subjectId: proposalId }) })),
    ];
    for (const response of responses) assert.equal(response.status, 404);
  });

  console.log("living map tests passed");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

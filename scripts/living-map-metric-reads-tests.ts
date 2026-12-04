import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { getNode } from "../lib/living-map/graph";
import { livingMapJson, withMetricQuery } from "../lib/living-map/http";
import { InvalidMetricScope, ROW_LIMIT } from "../lib/living-map/metric-reads";
import { windowFor } from "../lib/living-map/metrics";
import { assessSubject, loadMetricInputs, nodeIncidents, nodeMetrics, systemOverview } from "../lib/living-map/sources";
import { GET as metricRoute } from "../app/api/internal/living-map/nodes/[id]/metrics/route";
import { GET as agentRoute } from "../app/api/internal/living-map/nodes/[id]/agent-context/route";
import { GET as overviewRoute } from "../app/api/internal/living-map/overview/route";

const uuid = (n: number) => `00000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const businessA = uuid(1);
const businessB = uuid(2);
const now = new Date(Date.now() - 86400000).toISOString();
const request = (query = "") => new Request("http://localhost/metrics" + query);
const events = (size: number, failures = 0) => Array.from({ length: size }, (_, i) => ({
  id: uuid(i + 100), business_id: i < failures ? businessB : businessA,
  name: i < failures ? "purchase.failed" : "purchase.created",
  status: i < failures ? "failure" : "success", occurred_at: now, app_version: "fixture",
  operation_id: uuid(i + 100_000), entity_id: null, metadata: {},
}));
type Data = Record<string, unknown>;
type Wire = { table: string; method: string; count: boolean; limit: number; bytes: number };
type Fault = (q: Wire, requestNo: number) => "error" | "empty" | "changed" | "no_count" | "repeat" | undefined;

function gateway(tables: Record<string, Data[]>, cap = 1000, fault?: Fault) {
  const calls: Wire[] = [];
  const db = createClient("https://synthetic.invalid", "synthetic", {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { fetch: async (input, init) => {
      const url = new URL(String(input));
      assert.equal(url.origin, "https://synthetic.invalid");
      const table = url.pathname.split("/").at(-1)!;
      const method = init?.method ?? "GET";
      const count = new Headers(init?.headers).get("Prefer")?.includes("count=exact") ?? false;
      const limit = Number(url.searchParams.get("limit"));
      const call = { table, method, count, limit, bytes: 0 };
      calls.push(call);
      const mode = fault?.(call, calls.length);
      if (mode === "error") return Response.json({ message: "fixture failure" }, { status: 503 });
      let rows = [...(tables[table] ?? [])];
      for (const [field, expr] of url.searchParams) {
        if (["select", "limit", "order"].includes(field)) continue;
        const [op, ...parts] = expr.split(".");
        const value = parts.join(".");
        if (op === "eq") rows = rows.filter(row => String(row[field]) === value);
        else if (op === "gt" && mode !== "repeat") rows = rows.filter(row => String(row[field]) > value);
        else if (op === "gte") rows = rows.filter(row => String(row[field]) >= value);
        else if (op === "lte") rows = rows.filter(row => String(row[field]) <= value);
        else if (op === "in") rows = rows.filter(row => value.slice(1, -1).split(",").includes(String(row[field])));
      }
      const order = url.searchParams.get("order")?.split(".")[0] ?? "id";
      rows.sort((a, b) => String(a[order]).localeCompare(String(b[order])));
      const total = rows.length + (mode === "changed" ? 1 : 0);
      const columns = url.searchParams.get("select")!.split(",");
      const page = mode === "empty" ? [] : rows.slice(0, Math.min(cap, limit || cap))
        .map(row => Object.fromEntries(columns.map(column => [column, row[column]])));
      const headers = { "content-range": `${page.length ? "0-" + (page.length - 1) : "*"}/${count && mode !== "no_count" ? total : "*"}` };
      const body = method === "HEAD" ? null : JSON.stringify(page);
      call.bytes = Buffer.byteLength(body ?? "");
      return new Response(body, { headers });
    } },
  });
  return { db, calls };
}

async function failure(db: ReturnType<typeof gateway>["db"], businessId?: unknown) {
  return (await nodeMetrics("module:purchase", { businessId }, db))!.find(metric => metric.id === "workflow.failure_rate")!;
}

async function main() {
  for (const n of [0, 499, 999, 1000, 1001, 1500, ROW_LIMIT, 120_000]) {
    const failures = n >= 1500 ? 500 : 0;
    const { db, calls } = gateway({ ops_events: events(n, failures) });
    const start = performance.now();
    const result = await failure(db);
    const ms = performance.now() - start;
    if (n > ROW_LIMIT) {
      assert.equal(result.reason, "row_limit_reached");
      assert.equal(result.value, null);
      assert.equal(result.denominator, null);
      assert.equal(calls.length, 1);
    } else {
      assert.equal(result.denominator, n);
      assert.equal(result.numerator, failures);
      assert.equal(result.value, n ? failures / n : null);
      assert.equal(result.coverage.sources[0].consistency, n > 500 ? "read_committed_pages" : "single_statement");
      assert.equal(calls.length, Math.max(1, Math.ceil(n / 500)) + Number(n > 500));
      if (n > 500) assert(result.caveats.some(message => message.includes("point-in-time")));
    }
    assert(calls.every(call => call.limit <= 500));
    assert(calls.filter(call => call.count).length <= 2);
    console.log("PASS transport", JSON.stringify({ n, value: result.value, requests: calls.length, bytes: calls.reduce((sum, call) => sum + call.bytes, 0), ms: Number(ms.toFixed(2)) }));
  }
  const scoped = gateway({ ops_events: events(1500, 500) });
  assert.equal((await failure(scoped.db, businessA)).denominator, 1000);
  assert.equal((await failure(scoped.db, businessB)).denominator, 500);
  assert.equal((await failure(scoped.db, businessB)).value, 1);
  assert.equal((await failure(scoped.db)).coverage.businesses, 2);
  assert((await systemOverview({}, scoped.db)).modules.find(x => x.id === "module:purchase")!.failureRates
    .some(metric => metric.denominator === 1500 && metric.value === 1 / 3));

  for (const [mode, reason] of [
    ["error", "source_unavailable:ops_events"], ["empty", "incomplete_pages"],
    ["repeat", "incomplete_pages"], ["no_count", "source_unavailable:ops_events"], ["changed", "source_changed"],
  ] as const) {
    const broken = gateway({ ops_events: events(1500, 500) }, 1000, (call, i) =>
      ((mode === "no_count" && i === 1) || (mode === "changed" && call.method === "HEAD")
        || (["error", "empty", "repeat"].includes(mode) && i === 2)) ? mode : undefined);
    const result = await failure(broken.db);
    assert.equal(result.reason, reason, mode);
    assert.equal(result.value, null);
    assert.equal(result.denominator, null);
  }
  const low = gateway({ ops_events: events(1500, 500) }, 99);
  assert.equal((await failure(low.db)).value, 1 / 3);
  const limited = gateway({ ops_events: events(1500, 500) }, 40);
  assert.equal((await failure(limited.db)).reason, "page_budget_reached");
  assert.equal(limited.calls.length, 20);
  console.log("PASS scope, clipped pages, errors, moving cardinality, and lower gateway caps");

  const proposals = Array.from({ length: 120 }, (_, i) => ({
    id: uuid(i + 500), business_id: businessA, capability: "production.due_date", status: "applied",
    operation_id: uuid(i + 700), created_at: now,
  }));
  const audit = proposals.map((p, i) => ({ operation_id: p.operation_id, business_id: i === 0 ? businessB : businessA }));
  const otherSources = gateway({
    ops_events: events(1500, 500),
    intelligence_proposals: proposals,
    intelligence_audit: audit,
    intelligence_insights: Array.from({ length: 1001 }, (_, i) => ({ id: uuid(i + 400), business_id: businessA, rule: "jobs-overdue", first_detected_at: now })),
    document_extractions: Array.from({ length: 1001 }, (_, i) => ({ id: uuid(i + 400), business_id: businessA, created_at: now })),
    visual_human_corrections: Array.from({ length: 1001 }, (_, i) => ({ id: uuid(i + 400), business_id: businessA, created_at: now })),
    living_map_outcome_assessments: Array.from({ length: 1001 }, (_, i) => ({ id: uuid(i + 400), business_id: businessA, assessed_at: now, node_id: "infra:outcome-assessments" })),
    support_issues: Array.from({ length: 1001 }, (_, i) => ({ id: uuid(i + 400), module: "purchase", status: "open" })),
  }, 99);
  const nodes = ["capability:action.production-due-date", "capability:insight.jobs-overdue", "model:invoice-extraction",
    "model:garment-attributes", "infra:outcome-assessments"].map(id => getNode(id)!);
  const inputs = await loadMetricInputs(nodes, { window: windowFor(30), businessId: null }, otherSources.db);
  for (const table of ["intelligence_insights", "document_extractions", "visual_human_corrections", "living_map_outcome_assessments"]) {
    assert.equal(inputs.sources[table]?.rowsLoaded, 1001, table);
    assert.equal(inputs.sources[table]?.truncated, false, table);
  }
  const verified = (await nodeMetrics("capability:action.production-due-date", {}, otherSources.db))!
    .find(metric => metric.id === "proposal.verified_execution_rate")!;
  assert.equal(verified.numerator, 119, "A different business's audit cannot verify the operation");
  assert.equal(verified.denominator, 120);
  const scopedProposal = (await nodeMetrics("capability:action.production-due-date", { businessId: businessA }, otherSources.db))!
    .find(metric => metric.id === "proposal.verified_execution_rate")!;
  assert.equal(scopedProposal.numerator, 119, "Scoped lookup preserves its witness coverage");
  const brokenAudit = gateway({ intelligence_proposals: proposals, intelligence_audit: audit }, 1000,
    (call, i) => call.table === "intelligence_audit" && i === 3 ? "error" : undefined);
  const partial = (await nodeMetrics("capability:action.production-due-date", {}, brokenAudit.db))!
    .find(metric => metric.id === "proposal.verified_execution_rate")!;
  assert.equal(partial.value, null);
  assert.equal(partial.denominator, null);
  const incidents = await nodeIncidents("module:purchase", otherSources.db);
  assert(incidents.available);
  assert.equal(incidents.openIssues?.open, 1001);
  assert.equal(incidents.appVersions?.[0].events, 1500);
  console.log("PASS coverage for all metric sources and incident counts, plus business-bound audit witnesses");

  const insightId = uuid(701);
  const uncountedDecisions = gateway({
    intelligence_insights: [{
      id: insightId, business_id: businessA, rule: "jobs-overdue", rule_version: "v1", occurrence: 1, status: "resolved",
    }],
    ops_events: [],
  }, 1000, call => call.table === "ops_events" ? "no_count" : undefined);
  assert.deepEqual(await assessSubject({ subjectKind: "insight", subjectId: insightId }, uncountedDecisions.db), {
    ok: false, status: 503, error: "Decision evidence is incomplete.",
  });
  assert(uncountedDecisions.calls.every(call => call.method !== "POST"),
    "An incomplete decision read cannot be frozen in an immutable assessment.");
  console.log("PASS incomplete decision history cannot create an immutable assessment");

  const query = (suffix: string, supportsBusiness: boolean, authorized = true) => withMetricQuery(
    request(suffix), supportsBusiness, async value => livingMapJson(value), async () => authorized ? { id: businessA } : null,
  );
  for (const suffix of ["?businessId=", "?businessId=invalid", `?businessId=${businessA}&businessId=invalid`]) {
    assert.equal((await query(suffix, true)).status, 400);
    assert.equal((await query(suffix, true, false)).status, 404);
  }
  assert.deepEqual(await (await query("", true)).json(), { days: null });
  assert.deepEqual(await (await query(`?businessId=${businessA}`, true)).json(), { days: null, businessId: businessA });
  assert.equal((await query(`?businessId=${businessA}`, false)).status, 400);
  assert.equal((await query("", false)).status, 200);
  const before = scoped.calls.length;
  for (const explicit of ["", "malformed", null, 1]) {
    await assert.rejects(failure(scoped.db, explicit), InvalidMetricScope);
    await assert.rejects(systemOverview({ businessId: explicit }, scoped.db), InvalidMetricScope);
  }
  await assert.rejects(loadMetricInputs(nodes, { businessId: "", window: windowFor(30) }, scoped.db), InvalidMetricScope);
  assert.equal(scoped.calls.length, before);
  const params = { params: Promise.resolve({ id: "module:purchase" }) };
  for (const handler of [metricRoute, overviewRoute, agentRoute]) {
    const response = await handler(request("?businessId=bad"), params);
    assert.equal(response.status, 404);
    assert.equal(response.headers.get("cache-control"), "no-store");
  }
  console.log("PASS all metric routes require operator access and reject explicit malformed or unsupported scope");
}

main().catch(error => { console.error(error); process.exitCode = 1; });

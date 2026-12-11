/** Synthetic Control Room SQL probe. Run on a dedicated canonical PostgreSQL fixture. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { GRAPH_NODES } from "../../lib/living-map/graph";
import { metricsForNode, windowFor } from "../../lib/living-map/metrics";

const target = new URL(process.env.THREADFLO_CONTROL_ROOM_PROBE_DATABASE_URL ?? "about:blank");
assert.equal(target.protocol, "postgresql:");
assert.equal(target.hostname, "127.0.0.1");
assert.equal(target.pathname, "/threadflo_control_room_isolated");
const db = new pg.Client({ connectionString: target.toString(), statement_timeout: 20_000 });
const anchor = Date.parse("2026-12-05T12:00:00.000Z");
const eventNames = [...new Set(GRAPH_NODES
  .filter(node => metricsForNode(node.id).some(metric => metric.id === "workflow.failure_rate"))
  .flatMap(node => [...(node.telemetry?.outcomes?.success ?? []), ...(node.telemetry?.outcomes?.failure ?? [])]))];
assert(eventNames.includes("purchase.created"));
const fixture = { events: 120_000, signals: 8000, issues: 20_000, workers: 80 };

type Plan = { "Node Type": string; "Index Name"?: string; "Shared Hit Blocks": number; "Shared Read Blocks": number; Plans?: Plan[] };
function shape(plan: Plan): string[] {
  return [plan["Index Name"] ?? plan["Node Type"], ...(plan.Plans ?? []).flatMap(shape)];
}

async function measure(query: string, args: unknown[] = []) {
  const observations: number[] = [];
  type Explain = { Plan: Plan; "Execution Time": number };
  let last: Explain | undefined;
  for (let sample = 0; sample < 11; sample += 1) {
    const { rows } = await db.query<{ "QUERY PLAN": [Explain] }>(
      "explain (analyze, buffers, format json) " + query, args,
    );
    last = rows[0]["QUERY PLAN"][0];
    if (sample > 0) observations.push(last["Execution Time"]);
  }
  assert(last);
  observations.sort((a, b) => a - b);
  return {
    samples: observations.length, p50Ms: observations[4], p95Ms: observations[9],
    sharedBlocks: last.Plan["Shared Hit Blocks"] + last.Plan["Shared Read Blocks"], plan: shape(last.Plan),
  };
}

await db.connect();
try {
  await db.query("begin");
  const version = (await db.query("show server_version")).rows[0].server_version;
  const businessId = randomUUID();
  await db.query("insert into businesses(id,name) values($1,'Synthetic Control Room workload')", [businessId]);
  await db.query(`insert into ops_events(business_id,name,occurred_at,workflow,status,metadata)
    select $1, case when i%100=0 then 'purchase.created' when i%600=1 then 'system.integration_failed' else 'fixture.noise' end,
      $2::timestamptz - i*interval '86.4 seconds', 'purchase', 'success', jsonb_build_object('fixture',md5(i::text))
    from generate_series(1,$3) i`, [businessId, new Date(anchor), fixture.events]);
  await db.query(`insert into ops_issue_signals(fingerprint,classification,workflow,updated_at)
    select substring(md5(i::text),1,20),'timeout','purchase',$1::timestamptz-i*interval '900 seconds'
    from generate_series(1,$2) i`, [new Date(anchor), fixture.signals]);
  await db.query(`insert into support_issues(business_id,reporter_user_id,description,module,status,client_submission_id)
    select $1,$2,'Synthetic issue','purchase',case when i%50=0 then 'open' else 'resolved' end,i::text
    from generate_series(1,$3) i`, [businessId, randomUUID(), fixture.issues]);
  await db.query(`insert into product_worker_heartbeats(worker_id,version,capabilities,last_seen)
    select 'fixture-'||i,'fixture','[]',$1::timestamptz-i*interval '1 second'
    from generate_series(1,$2) i`, [new Date(anchor), fixture.workers]);
  await db.query("analyze ops_events; analyze ops_issue_signals; analyze support_issues; analyze product_worker_heartbeats");
  await db.query("set local role service_role");

  const reports = [];
  for (const days of [7, 90]) {
    const { from, to } = windowFor(days, anchor);
    const params = [from, to, eventNames];
    const filters = "occurred_at >= $1 and occurred_at <= $2 and name = any($3)";
    const { rows: [match] } = await db.query(`select count(*)::int as count from ops_events where ${filters}`, params);
    const workflow = await measure(`select
      (select count(*) from ops_events where ${filters}),
      (select json_agg(q) from (select id,name,business_id,occurred_at from ops_events
        where ${filters} order by id limit 500) q)`, params);
    const signals = await measure(`select
      (select count(*) from ops_issue_signals where updated_at between $1 and $2),
      (select json_agg(q) from (select fingerprint,workflow,classification,occurrence_count,updated_at
        from ops_issue_signals where updated_at between $1 and $2 order by updated_at desc,fingerprint limit 20) q)`, [from, to]);
    const integrations = await measure(
      "select count(*) from ops_events where name='system.integration_failed' and occurred_at between $1 and $2", [from, to],
    );
    reports.push({ days, matchingWorkflowEvents: match.count, workflow, signals, integrations });
  }
  const incidents = await measure("select count(*) from support_issues where status in ('open','investigating')");
  const heartbeat = await measure("select last_seen from product_worker_heartbeats where last_seen <= $1 order by last_seen desc limit 1", [new Date(anchor)]);
  await db.query("rollback");
  console.log(JSON.stringify({ version, fixture, reports, incidents, heartbeat }, null, 2));
} finally {
  await db.end();
}

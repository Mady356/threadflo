import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { assessProposal, buildAssessmentRow, buildEngagementEvent } from "../lib/living-map/measurement";
import { buildOpsRecord } from "../lib/observability/model";

const businessA = "11111111-1111-4111-8111-111111111111";
const businessB = "22222222-2222-4222-8222-222222222222";
const userA = "33333333-3333-4333-8333-333333333333";
const proposalId = "77777777-7777-4777-8777-777777777777";
const operationId = "88888888-8888-4888-8888-888888888888";
const insightId = "55555555-5555-4555-8555-555555555555";

function sqlFile(name: string) {
  return readFileSync(new URL(`../supabase/migrations/${name}`, import.meta.url), "utf8")
    .replace(/notify pgrst, 'reload schema';/g, "");
}

function insertSql(row: Record<string, unknown>) {
  const columns = Object.keys(row);
  const values = columns.map((column) => {
    const value = row[column];
    if (value === null) return "null";
    if (Array.isArray(value) && column === "limitations") return `array[${value.map((v) => `'${String(v).replace(/'/g, "''")}'`).join(",")}]::text[]`;
    if (typeof value === "object") return `'${JSON.stringify(value).replace(/'/g, "''")}'::jsonb`;
    if (typeof value === "number") return String(value);
    return `'${String(value).replace(/'/g, "''")}'`;
  });
  return `insert into public.living_map_outcome_assessments (${columns.join(", ")}) values (${values.join(", ")})`;
}

async function main() {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon nologin;
      create role authenticated nologin;
      -- Supabase service_role bypasses RLS.
      create role service_role nologin bypassrls;
      grant authenticated to current_user;
      grant service_role to current_user;
      create table public.businesses (id uuid primary key);
      insert into public.businesses values ('${businessA}'), ('${businessB}');
      create or replace function public.current_auth_business_ids()
      returns setof uuid language sql stable as $$
        select nullif(current_setting('threadflo.business_id', true), '')::uuid
      $$;
    `);
    await db.exec(sqlFile("072_observability_foundation.sql"));
    await db.exec(sqlFile("073_observability_retention.sql"));
    const migration = sqlFile("089_living_map_outcome_assessments.sql");
    await db.exec(migration);
    await db.exec(migration);
    console.log("ok - migration 089 applies and replays");

    const proposal = { id: proposalId, businessId: businessA, capability: "production.due_date", status: "applied", rules: "recorded-v2.1", operationId, createdAt: new Date().toISOString() };
    const built = buildAssessmentRow(assessProposal(proposal, "capability:action.production-due-date", { operationId }, true));
    assert.ok(built.ok);
    if (!built.ok) return;

    await db.exec("set role service_role");
    await db.exec(insertSql(built.row));
    await assert.rejects(db.exec(insertSql(built.row)), /duplicate key/i);
    console.log("ok - identical assessment is stored once");

    await assert.rejects(db.exec(insertSql({ ...built.row, operation_id: null, assessment_hash: "a".repeat(64) })), /living_map_executed_is_verified/);
    await assert.rejects(db.exec(insertSql({ ...built.row, execution_evidence: "user_reported", assessment_hash: "b".repeat(64) })), /living_map_executed_is_verified/);
    await assert.rejects(db.exec(insertSql({ ...built.row, causal_status: "established", assessment_hash: "c".repeat(64) })), /check constraint/i);
    await assert.rejects(db.exec(insertSql({ ...built.row, node_id: "Not A Node", assessment_hash: "d".repeat(64) })), /check constraint/i);
    await assert.rejects(db.exec(insertSql({ ...built.row, evidence: { table: "x" }, assessment_hash: "e".repeat(64) })), /check constraint/i);
    await assert.rejects(db.exec(insertSql({ ...built.row, business_id: "99999999-9999-4999-8999-999999999999", assessment_hash: "f".repeat(64) })), /foreign key/i);
    console.log("ok - constraints refuse unverified execution, causal claims and bad references");

    await assert.rejects(db.exec("update public.living_map_outcome_assessments set outcome = 'not_executed'"), /immutable|permission denied/i);
    await db.exec("reset role");
    await assert.rejects(db.exec("update public.living_map_outcome_assessments set outcome = 'not_executed'"), /immutable/i);
    console.log("ok - assessments are immutable");

    await db.exec(`select set_config('threadflo.business_id', '${businessA}', false)`);
    await db.exec("set role authenticated");
    await assert.rejects(db.query("select id from public.living_map_outcome_assessments"), /permission denied/i);
    await assert.rejects(db.exec(insertSql({ ...built.row, assessment_hash: "1".repeat(64) })), /permission denied/i);
    await assert.rejects(db.query("select id from public.ops_events"), /permission denied/i);
    await db.exec("reset role");
    await db.exec("set role anon");
    await assert.rejects(db.query("select id from public.living_map_outcome_assessments"), /permission denied/i);
    await db.exec("reset role");
    console.log("ok - store users and anon cannot read or write assessments or events");

    const engagement = buildOpsRecord(buildEngagementEvent({ businessId: businessA, userId: userA }, { id: insightId, businessId: businessA, occurrence: 1, rule: "jobs-overdue", ruleVersion: "jobs-overdue-v1" }, "displayed", "ask_landing")!)!;
    const eventSql = `insert into public.ops_events (business_id, name, actor_user_id, workflow, status, entity_type, entity_id, metadata, idempotency_key)
      values ('${businessA}', '${engagement.event.name}', '${userA}', '${engagement.event.workflow}', 'success', 'insight', '${insightId}', '${JSON.stringify(engagement.event.metadata)}'::jsonb, '${engagement.event.idempotency_key}')`;
    await db.exec("set role service_role");
    await db.exec(eventSql);
    await assert.rejects(db.exec(eventSql), /duplicate key/i);
    // Same key in another business is a separate row: idempotency is tenant-scoped.
    await db.exec(eventSql.replace(`values ('${businessA}'`, `values ('${businessB}'`));
    await db.exec("reset role");
    console.log("ok - engagement events reuse ops_events idempotency per business");

    const retention = await db.query<{ result: { ok: boolean } }>("select public.ops_prune_telemetry(90, 45) as result");
    assert.equal(retention.rows[0].result.ok, true);
    const kept = await db.query<{ n: number }>("select count(*)::int n from public.living_map_outcome_assessments");
    assert.equal(kept.rows[0].n, 1, "diagnostic retention does not touch assessments");
    console.log("ok - existing retention runs unchanged and leaves assessments alone");

    await db.exec(`delete from public.ops_events where business_id = '${businessA}'`);
    await db.exec(`delete from public.businesses where id = '${businessA}'`);
    const afterDelete = await db.query<{ n: number }>("select count(*)::int n from public.living_map_outcome_assessments");
    assert.equal(afterDelete.rows[0].n, 0);
    console.log("ok - assessments are removed with their business");

    console.log("living map db tests passed");
  } finally {
    await db.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

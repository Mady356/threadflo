/** Hosted-shaped Accounting repository requests executed against isolated PostgreSQL via PGlite. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { PROCESSING_STALE_MS } from "../lib/integrations/accounting/idempotency";
import { claimPendingSyncEvents, completeSyncEvent } from "../lib/integrations/accounting/repository";

const db = new PGlite();
const syntheticOrigin = "https://accounting-fixture.invalid";
const events = "accounting_sync_events";
const attempts = "accounting_sync_attempts";
const tenant = "11111111-1111-4111-8111-111111111111";
const foreignTenant = "22222222-2222-4222-8222-222222222222";
const eventId = "33333333-3333-4333-8333-333333333333";
const financialId = "44444444-4444-4444-8444-444444444444";
const foreignId = "55555555-5555-4555-8555-555555555555";
const eventColumns = new Set(["id", "business_id", "status", "attempt_count", "started_at",
  "next_attempt_at", "created_at", "remote_entity_id", "last_error", "completed_at"]);
const fixtureFetch: typeof fetch = async (input, init) => {
  const req = new Request(input, init);
  const url = new URL(req.url);
  assert.equal(url.origin, syntheticOrigin, "fixture refuses all real network destinations");
  const values: unknown[] = [];
  const bind = (value: unknown) => { values.push(value); return `$${values.length}`; };
  function bodyParams(body: Record<string, unknown>, allowed: Set<string>) {
    return Object.entries(body).map(([column, value]) => {
      assert(allowed.has(column), column);
      return { column, parameter: bind(value) };
    });
  }

  if (req.method === "POST") {
    const body = await req.json();
    if (url.pathname === "/rest/v1/rpc/recover_stale_accounting_sync_attempts") {
      await db.query("select public.recover_stale_accounting_sync_attempts($1,$2)", [
        body.p_started_before, body.p_business_id,
      ]);
      return new Response(null, { status: 204 });
    }
    assert.equal(url.pathname, "/rest/v1/rpc/complete_accounting_sync_attempt");
    try {
      const { rows } = await db.query<{ completed: boolean }>(
        "select public.complete_accounting_sync_attempt($1,$2,$3,$4,$5,$6,$7,$8) as completed",
        [body.p_event_id, body.p_business_id, body.p_attempt_number, body.p_status,
          body.p_remote_entity_id, body.p_error, body.p_next_attempt_at, body.p_uncertain],
      );
      return Response.json(rows[0].completed);
    } catch (error) {
      return Response.json({ code: (error as { code: string }).code, message: (error as Error).message }, { status: 400 });
    }
  }

  assert.equal(url.pathname, `/rest/v1/${events}`);
  const filters: string[] = [];
  const operators = { eq: "=", lt: "<", lte: "<=" } as const;
  for (const [column, expression] of url.searchParams) {
    if (["select", "order", "limit"].includes(column)) continue;
    assert(eventColumns.has(column), column);
    const split = expression.indexOf(".");
    const op = expression.slice(0, split);
    const value = expression.slice(split + 1);
    if (op === "in") {
      assert.equal(column, "status");
      assert.match(value, /^\([a-z_,]+\)$/);
      filters.push(`${column} = any(${bind(value.slice(1, -1).split(","))}::text[])`);
    } else {
      assert(op === "eq" || op === "lt" || op === "lte", op);
      filters.push(`${column} ${operators[op]} ${bind(value)}`);
    }
  }
  assert(filters.length, "test requests must identify the relevant event scope");
  const where = `where ${filters.join(" and ")}`;

  if (req.method === "PATCH") {
    const columns = bodyParams(await req.json() as Record<string, unknown>, eventColumns);
    const { rows } = await db.query(`update ${events} set ${columns.map(c => `${c.column}=${c.parameter}`)} ${where} returning *`, values);
    return url.searchParams.has("select") ? Response.json(rows) : new Response(null, { status: 204 });
  }

  assert.equal(req.method, "GET");
  const order = url.searchParams.get("order");
  assert.equal(order, "created_at.asc");
  const limit = Number(url.searchParams.get("limit"));
  assert(Number.isSafeInteger(limit) && limit > 0);
  return Response.json((await db.query(`select * from ${events} ${where} order by created_at asc limit ${bind(limit)}`, values)).rows);
};

const vars = {
  NODE_ENV: "test", VERCEL_ENV: "development", SATVASEEKR_APP_ENV: "development",
  ACCOUNTING_USE_MEMORY: "0", NEXT_PUBLIC_SUPABASE_URL: syntheticOrigin,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "synthetic-anon", SUPABASE_SERVICE_ROLE_KEY: "synthetic-service",
};
const originalEnv = Object.fromEntries(Object.keys(vars).map(key => [key, process.env[key]]));
const originalFetch = globalThis.fetch;

try {
  // The real SDK/client construction is used. Its only fetch implementation is the fixture above.
  Object.assign(process.env, vars);
  globalThis.fetch = fixtureFetch;
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create table accounting_sync_events (
      id uuid primary key, business_id uuid not null, event_type text not null, status text not null, attempt_count integer not null,
      created_at timestamptz not null default now(), next_attempt_at timestamptz not null default now(),
      started_at timestamptz, completed_at timestamptz, remote_entity_id text, last_error text
    );
    create table accounting_sync_attempts (
      id uuid primary key default gen_random_uuid(),
      event_id uuid not null references accounting_sync_events(id), business_id uuid not null, attempt_number integer not null,
      status text not null, error text, remote_entity_id text, uncertain boolean not null,
      started_at timestamptz not null, finished_at timestamptz,
      constraint fixture_history_outage check (remote_entity_id <> 'failure-injection')
    );
  `);
  await db.exec(await readFile(new URL("../supabase/migrations/20261205014020_accounting_sync_attempt_fences.sql", import.meta.url), "utf8"));
  await db.query(`insert into ${events} (id,business_id,event_type,status,attempt_count,next_attempt_at)
    values ($1,$2,'ITEM_UPSERT','pending',0,now()-interval '1 minute')`, [eventId, tenant]);

  const latest = async (id = eventId) => (await db.query<{ status: string; remote_entity_id: string | null }>(
    `select * from ${events} where id=$1`, [id],
  )).rows[0];
  const history = async (id = eventId) => (await db.query(
    `select business_id,attempt_number,status,remote_entity_id,uncertain from ${attempts} where event_id=$1 order by attempt_number`, [id],
  )).rows;
  const firstClaims = await Promise.all([claimPendingSyncEvents(1, tenant), claimPendingSyncEvents(1, tenant)]);
  assert.equal(firstClaims.flat().length, 1);
  const [first] = firstClaims.flat();
  assert.equal(first?.attempt_count, 1);
  const stale = new Date(Date.now() - PROCESSING_STALE_MS - 1000);
  await db.query(`update ${events} set started_at=$1 where id=$2`, [stale, eventId]);
  const [current] = await claimPendingSyncEvents(1, tenant);
  assert.equal(current?.attempt_count, 2);
  assert.equal(current.status, "processing");
  const replacementState = await latest();
  const recovered = { business_id: tenant, attempt_number: 1, status: "failed", remote_entity_id: null, uncertain: true };

  assert.equal(await completeSyncEvent(first, { status: "synced", remote_entity_id: "stale-result" }), false);
  assert.equal(await completeSyncEvent(first, { status: "failed", last_error: "stale failure" }), false);
  assert.equal(await completeSyncEvent({ ...current, business_id: foreignTenant }, { status: "synced" }), false);
  assert.deepEqual(await latest(), replacementState);
  assert.deepEqual(await history(), [recovered]);

  await assert.rejects(completeSyncEvent(current, { status: "synced", remote_entity_id: "failure-injection" }),
    (error: unknown) => (error as { code: string }).code === "23514");
  assert.deepEqual(await latest(), replacementState);
  assert.deepEqual(await history(), [recovered]);

  const completions = await Promise.all([
    completeSyncEvent(current, { status: "synced", remote_entity_id: "current-result" }),
    completeSyncEvent(current, { status: "synced", remote_entity_id: "other-result" }),
  ]);
  assert.equal(completions.filter(Boolean).length, 1);
  const finalState = await latest();
  assert.equal(finalState.status, "synced");
  assert.equal(finalState.remote_entity_id, completions[0] ? "current-result" : "other-result");
  assert.equal(await completeSyncEvent(first, { status: "failed", last_error: "later failure" }), false);
  assert.equal(await completeSyncEvent(current, { status: "failed", last_error: "repeat completion" }), false);
  assert.deepEqual(await latest(), finalState);
  assert.deepEqual(await history(), [recovered, {
    business_id: tenant, attempt_number: 2, status: "synced", remote_entity_id: finalState.remote_entity_id, uncertain: false,
  }]);

  await db.query(`insert into ${events} (id,business_id,event_type,status,attempt_count,started_at)
    values ($1,$2,'SALES_INVOICE_POST','processing',1,$5),
           ($3,$4,'PURCHASE_BILL_POST','processing',1,$5)`, [financialId, tenant, foreignId, foreignTenant, stale]);
  assert.deepEqual(await claimPendingSyncEvents(10, tenant), []);
  assert.equal((await latest(financialId)).status, "requires_review");
  assert.deepEqual(await history(financialId), [{
    business_id: tenant, attempt_number: 1, status: "requires_review", remote_entity_id: null, uncertain: true,
  }]);
  assert.equal((await latest(foreignId)).status, "processing");
  assert.deepEqual(await history(foreignId), []);
  assert.equal(await completeSyncEvent({ id: financialId, business_id: tenant, attempt_count: 1 }, {
    status: "synced", remote_entity_id: "late-financial-result",
  }), false);
  console.log("PASS concurrent claims and completions, tenant and stale fencing, history rollback, and timed-out financial review");
} finally {
  globalThis.fetch = originalFetch;
  for (const [key, value] of Object.entries(originalEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await db.close();
}

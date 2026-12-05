/** Hosted-shaped Accounting repository requests executed against isolated PostgreSQL via PGlite. */
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { PROCESSING_STALE_MS } from "../lib/integrations/accounting/idempotency";
import { claimPendingSyncEvents, completeSyncEvent } from "../lib/integrations/accounting/repository";

const db = new PGlite();
const syntheticOrigin = "https://accounting-fixture.invalid";
const events = "accounting_sync_events";
const attempts = "accounting_sync_attempts";
const eventColumns = new Set(["id", "business_id", "status", "attempt_count", "started_at",
  "next_attempt_at", "created_at", "remote_entity_id", "last_error", "completed_at"]);
const attemptColumns = new Set(["event_id", "business_id", "attempt_number", "status", "error",
  "remote_entity_id", "uncertain", "finished_at"]);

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
    assert.equal(url.pathname, `/rest/v1/${attempts}`);
    const columns = bodyParams(await req.json() as Record<string, unknown>, attemptColumns);
    await db.query(`insert into ${attempts} (${columns.map(c => c.column)}) values (${columns.map(c => c.parameter)})`, values);
    return new Response(null, { status: 201 });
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
    create table accounting_sync_events (
      id text primary key, business_id text not null, status text not null, attempt_count integer not null,
      created_at timestamptz not null default now(), next_attempt_at timestamptz not null default now(),
      started_at timestamptz, completed_at timestamptz, remote_entity_id text, last_error text
    );
    create table accounting_sync_attempts (
      event_id text not null references accounting_sync_events(id), business_id text not null, attempt_number integer not null,
      status text not null, error text, remote_entity_id text, uncertain boolean not null, finished_at timestamptz
    );
    insert into accounting_sync_events (id,business_id,status,attempt_count,next_attempt_at)
    values ('event','business-a','pending',0,now()-interval '1 minute');
  `);

  const latest = async () => (await db.query(`select * from ${events} where id='event'`)).rows[0];
  const history = async () => (await db.query(`select business_id,attempt_number,status,remote_entity_id from ${attempts}`)).rows;
  const [first] = await claimPendingSyncEvents(1, "business-a");
  assert.equal(first?.attempt_count, 1);
  await db.query(`update ${events} set started_at=$1 where id='event'`, [new Date(Date.now() - PROCESSING_STALE_MS - 1000)]);
  const [current] = await claimPendingSyncEvents(1, "business-a");
  assert.equal(current?.attempt_count, 2);
  assert.equal(current.status, "processing");
  const replacementState = await latest();

  assert.equal(await completeSyncEvent(first, { status: "synced", remote_entity_id: "stale-result" }), false);
  assert.equal(await completeSyncEvent(first, { status: "failed", last_error: "stale failure" }), false);
  assert.equal(await completeSyncEvent({ ...current, business_id: "business-b" }, { status: "synced" }), false);
  assert.deepEqual(await latest(), replacementState);
  assert.deepEqual(await history(), []);

  assert.equal(await completeSyncEvent(current, { status: "synced", remote_entity_id: "current-result" }), true);
  const finalState = await latest();
  assert.equal(finalState.status, "synced");
  assert.equal(finalState.remote_entity_id, "current-result");
  assert.equal(await completeSyncEvent(first, { status: "failed", last_error: "later failure" }), false);
  assert.equal(await completeSyncEvent(current, { status: "failed", last_error: "repeat completion" }), false);
  assert.deepEqual(await latest(), finalState);
  assert.deepEqual(await history(), [{
    business_id: "business-a", attempt_number: 2, status: "synced", remote_entity_id: "current-result",
  }]);

  console.log("PASS Accounting PostgreSQL fixture rejects stale, foreign and repeated completions and records the winning attempt once");
} finally {
  globalThis.fetch = originalFetch;
  for (const [key, value] of Object.entries(originalEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await db.close();
}

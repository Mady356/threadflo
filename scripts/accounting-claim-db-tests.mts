/** Hosted-shaped Accounting repository requests executed against isolated PostgreSQL via PGlite. */
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { PROCESSING_STALE_MS } from "../lib/integrations/accounting/idempotency";
import { claimPendingSyncEvents, completeSyncEvent } from "../lib/integrations/accounting/repository";
import { assertRecovery } from "./recovery-conformance";
import { encryptSecret } from "../lib/integrations/accounting/crypto";
import { processAccountingOutbox } from "../lib/integrations/accounting/sync-engine";

const db = new PGlite();
const syntheticOrigin = "https://accounting-fixture.invalid";
const events = "accounting_sync_events";
const attempts = "accounting_sync_attempts";
const eventColumns = new Set(["id", "business_id", "event_type", "status", "attempt_count", "started_at",
  "next_attempt_at", "created_at", "remote_entity_id", "last_error", "completed_at"]);
const attemptColumns = new Set(["event_id", "business_id", "attempt_number", "status", "error",
  "remote_entity_id", "uncertain", "finished_at"]);

let synchronizeClaimReads: (() => Promise<void>) | undefined;
let completionFault: { eventId: string; beforeWrite: boolean; remaining: number } | undefined;
const providerWrites: string[] = [];
const financialResponses = {
  "/books/v3/invoices": ["invoice", "invoice_id"],
  "/books/v3/bills": ["bill", "bill_id"],
  "/books/v3/creditnotes": ["creditnote", "creditnote_id"],
  "/books/v3/purchasereturns": ["purchasereturn", "purchasereturn_id"],
} as const;

const fixtureFetch: typeof fetch = async (input, init) => {
  const req = new Request(input, init);
  const url = new URL(req.url);
  if (url.origin === "https://www.zohoapis.com") {
    assert.equal(url.searchParams.get("organization_id"), "fixture-org");
    if (req.method === "GET") {
      assert(["/books/v3/invoices", "/books/v3/bills"].includes(url.pathname), url.pathname);
      return Response.json({ code: 0, invoices: [], bills: [] });
    }
    assert.equal(req.method, "POST");
    const shape = financialResponses[url.pathname as keyof typeof financialResponses];
    assert.ok(shape, url.pathname);
    providerWrites.push(shape[0]);
    return Response.json({ code: 0, [shape[0]]: { [shape[1]]: `remote-${shape[0]}` } });
  }
  assert.equal(url.origin, syntheticOrigin, "fixture refuses all real network destinations");
  if (url.pathname === "/rest/v1/accounting_connections") {
    assert.equal(req.method, "GET");
    assert.equal(url.searchParams.get("business_id"), "eq.business-link");
    assert.equal(url.searchParams.get("provider"), "eq.zoho_books");
    return Response.json([{
      id: "fixture-connection", business_id: "business-link", provider: "zoho_books", status: "connected",
      provider_organization_id: "fixture-org", api_domain: "https://www.zohoapis.com",
      access_token_ciphertext: encryptSecret("synthetic-token"),
      access_token_expires_at: new Date(Date.now() + 3_600_000).toISOString(),
    }]);
  }
  if (url.pathname === "/rest/v1/accounting_entity_links") {
    if (req.method === "GET") {
      assert.equal(url.searchParams.get("connection_id"), "eq.fixture-connection");
      const { rows } = await db.query("select * from accounting_entity_links where local_entity_type=$1 and local_entity_id=$2",
        ["local_entity_type", "local_entity_id"].map(key => url.searchParams.get(key)?.slice(3)));
      return Response.json(rows);
    }
    assert.equal(req.method, "POST");
    const link = await req.json();
    assert.equal(link.business_id, "business-link");
    assert.equal(link.connection_id, "fixture-connection");
    try {
      await db.query("insert into accounting_entity_links values ($1,$2,$3,$4)",
        [link.local_entity_type, link.local_entity_id, link.remote_entity_type, link.remote_entity_id]);
      assert.fail("fixture constraint must reject a post-create identity link");
    } catch (error) {
      assert.equal((error as { code?: string }).code, "23514");
      return Response.json({ code: "23514", message: "fixture database request details" }, { status: 400 });
    }
  }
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
    try {
      await db.query(`insert into ${attempts} (${columns.map(c => c.column)}) values (${columns.map(c => c.parameter)})`, values);
    } catch (error) {
      const { code } = error as { code?: string };
      assert.equal(code, "23514", "only the fixture's history constraint should reject an attempt");
      return Response.json({ code, message: "Synthetic attempt-history failure" }, { status: 400 });
    }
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
      assert(["status", "event_type"].includes(column));
      assert.match(value, /^\([A-Za-z_,]+\)$/);
      filters.push(`${column} = any(${bind(value.slice(1, -1).split(","))}::text[])`);
    } else {
      assert(op === "eq" || op === "lt" || op === "lte", op);
      filters.push(`${column} ${operators[op]} ${bind(value)}`);
    }
  }
  assert(filters.length, "test requests must identify the relevant event scope");
  const where = `where ${filters.join(" and ")}`;

  if (req.method === "PATCH") {
    const body = await req.json() as Record<string, unknown>;
    const fault = completionFault;
    const shouldFail = fault && fault.remaining > 0 && body.status === "requires_review"
      && url.searchParams.get("id") === `eq.${fault.eventId}`;
    const rejectCompletion = () => Response.json({ code: "XX000", message: "Fixture completion response failed" }, { status: 400 });
    if (shouldFail && fault.beforeWrite) {
      fault.remaining--;
      return rejectCompletion();
    }
    const columns = bodyParams(body, eventColumns);
    const { rows } = await db.query(`update ${events} set ${columns.map(c => `${c.column}=${c.parameter}`)} ${where} returning *`, values);
    if (shouldFail) {
      fault.remaining--;
      return rejectCompletion();
    }
    return url.searchParams.has("select") ? Response.json(rows) : new Response(null, { status: 204 });
  }

  assert.equal(req.method, "GET");
  const order = url.searchParams.get("order");
  assert.equal(order, "created_at.asc");
  const limit = Number(url.searchParams.get("limit"));
  assert(Number.isSafeInteger(limit) && limit > 0);
  const { rows } = await db.query(`select * from ${events} ${where} order by created_at asc limit ${bind(limit)}`, values);
  await synchronizeClaimReads?.();
  return Response.json(rows);
};

const vars = {
  NODE_ENV: "test", VERCEL_ENV: "development", SATVASEEKR_APP_ENV: "development",
  ACCOUNTING_USE_MEMORY: "0", NEXT_PUBLIC_SUPABASE_URL: syntheticOrigin,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "synthetic-anon", SUPABASE_SERVICE_ROLE_KEY: "synthetic-service",
  ZOHO_TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
};
const originalEnv = Object.fromEntries(Object.keys(vars).map(key => [key, process.env[key]]));
const originalFetch = globalThis.fetch;

try {
  // The real SDK/client construction is used. Its only fetch implementation is the fixture above.
  Object.assign(process.env, vars);
  globalThis.fetch = fixtureFetch;
  await db.exec(`
    create table accounting_sync_events (
      id text primary key, business_id text not null, event_type text not null default 'CUSTOMER_UPSERT',
      status text not null, attempt_count integer not null,
      created_at timestamptz not null default now(), next_attempt_at timestamptz not null default now(),
      started_at timestamptz, completed_at timestamptz, remote_entity_id text, last_error text,
      connection_id text, entity_type text, entity_id text, payload_snapshot jsonb
    );
    create table accounting_sync_attempts (
      event_id text not null references accounting_sync_events(id) check (event_id not like 'history-%'),
      business_id text not null, attempt_number integer not null,
      status text not null, error text, remote_entity_id text, uncertain boolean not null, finished_at timestamptz
    );
    create table accounting_entity_links (
      local_entity_type text, local_entity_id text, remote_entity_type text,
      remote_entity_id text check (remote_entity_id not like 'remote-%')
    );
    insert into accounting_entity_links values
      ('customer','fixture-party','contact_customer','fixture-customer'),
      ('supplier','fixture-party','contact_vendor','fixture-supplier');
    insert into accounting_sync_events (id,business_id,status,attempt_count,next_attempt_at)
    values ('event','business-a','pending',0,now()-interval '1 minute');
  `);

  const latest = async () => (await db.query(`select * from ${events} where id='event'`)).rows[0];
  const history = async () => (await db.query(`select business_id,attempt_number,status,remote_entity_id from ${attempts}`)).rows;
  // Both workers must have read the same pending row before either can issue a CAS update.
  let reads = 0;
  let releaseReads!: () => void;
  const claimsRead = new Promise<void>(resolve => { releaseReads = resolve; });
  synchronizeClaimReads = () => {
    if (++reads === 2) releaseReads();
    return claimsRead;
  };
  const competing = await Promise.all([claimPendingSyncEvents(1, "business-a"), claimPendingSyncEvents(1, "business-a")]);
  synchronizeClaimReads = undefined;
  const [first] = competing.flat();
  assert.deepEqual(competing.map(rows => rows.length).sort(), [0, 1]);
  assert.equal(first?.attempt_count, 1);
  assertRecovery("duplicate_delivery", first ? "fenced" : null, competing.flat().length - 1);
  await db.query(`update ${events} set started_at=$1 where id='event'`, [new Date(Date.now() - PROCESSING_STALE_MS - 1000)]);
  const [current] = await claimPendingSyncEvents(1, "business-a");
  assert.equal(current?.attempt_count, 2);
  assert.equal(current.status, "processing");
  const replacementState = await latest();

  const acceptedStale = await completeSyncEvent(first, { status: "synced", remote_entity_id: "stale-result" });
  assert.equal(acceptedStale, false);
  assertRecovery("replaced_claim", acceptedStale ? null : "fenced", (await history()).length);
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

  console.log("PASS Accounting PostgreSQL fixture awards one concurrent claim, fences later stale, foreign and repeated completions, and records the winning attempt once");

  await db.query(`insert into ${events} (id,business_id,event_type,status,attempt_count)
    values ('financial','business-a','SALES_INVOICE_POST','pending',0),
      ('financial-other','business-b','PURCHASE_BILL_POST','processing',1)`);
  const [financial] = await claimPendingSyncEvents(1, "business-a");
  const expired = new Date(Date.now() - PROCESSING_STALE_MS - 1000);
  await db.query(`update ${events} set started_at=$1 where id in ('financial','financial-other')`, [expired]);
  const reclaim = await claimPendingSyncEvents(1, "business-a");
  const { rows: expiredRows } = await db.query(`select id,status,attempt_count,completed_at from ${events} where id like 'financial%' order by id`);
  assert.equal(expiredRows[0].attempt_count, 1);
  assert.ok(expiredRows[0].completed_at);
  assert.equal(expiredRows[1].status, "processing", "a scoped poll cannot hold another business's writes");
  assertRecovery("expired_claim", expiredRows[0].status === "requires_review" ? "held" : null, reclaim.length);
  assert.equal(await completeSyncEvent(financial, { status: "synced", remote_entity_id: "late" }), false);

  const warnings: unknown[][] = [];
  const originalWarn = console.warn;
  console.warn = (...warning) => { warnings.push(warning); };
  try {
    for (const status of ["synced", "requires_review"] as const) {
      const id = `history-${status}`;
      await db.query(`insert into ${events} (id,business_id,status,attempt_count) values ($1,'business-a','pending',0)`, [id]);
      const [claim] = await claimPendingSyncEvents(1, "business-a");
      assert.equal(claim.id, id);
      const remote = `confirmed-${status}`;
      assert.equal(await completeSyncEvent(claim, { status, remote_entity_id: remote }), true, "failed audit history must not reclassify a durable outcome");
      const { rows: [row] } = await db.query(`select status,remote_entity_id,completed_at from ${events} where id=$1`, [id]);
      assert.equal(row.status, status);
      assert.equal(row.remote_entity_id, remote);
      assert.ok(row.completed_at);
      assert.equal(await completeSyncEvent(claim, { status: "failed" }), false);
      assert.deepEqual(await claimPendingSyncEvents(1, "business-a"), []);
      assert.equal((await history()).length, 1);
    }
  } finally {
    console.warn = originalWarn;
  }
  assert.deepEqual(warnings, ["synced", "requires_review"].map(status => [
    "[accounting-sync] Attempt history write failed", { sync_event_id: `history-${status}`, attempt: 1, result: status },
  ]));
  console.log("PASS expired financial claims hold for review and rejected history writes preserve the durable result and remote identity");

  for (const [eventType, entityType, remoteKey] of [
    ["SALES_INVOICE_POST", "sales_invoice", "invoice"],
    ["PURCHASE_BILL_POST", "purchase_entry", "bill"],
    ["SALES_RETURN_POST", "sales_return", "creditnote"],
    ["PURCHASE_RETURN_POST", "purchase_return", "purchasereturn"],
  ]) {
    const id = `link-${entityType}`;
    const payload = {
      id, customerId: "fixture-party", supplierId: "fixture-party", reference: id, lines: [],
      invoiceDate: "2026-11-30", billDate: "2026-11-30", returnDate: "2026-11-30",
    };
    await db.query(`insert into ${events}
      (id,business_id,event_type,status,attempt_count,connection_id,entity_type,entity_id,payload_snapshot)
      values ($1,'business-link',$2,'pending',0,'fixture-connection',$3,$1,$4)`, [id,eventType,entityType,payload]);

    const writesBefore = providerWrites.length;
    assert.equal((await processAccountingOutbox(1, "business-link")).processed, 1);
    const { rows: [outcome] } = await db.query(`select status,remote_entity_id,last_error from ${events} where id=$1`, [id]);
    assert.deepEqual(outcome, {
      status: "requires_review", remote_entity_id: `remote-${remoteKey}`,
      last_error: "Zoho returned a document ID but its local link could not be saved. Reconcile the saved identity.",
    });
    const { rows: [audit] } = await db.query(`select status,remote_entity_id from ${attempts} where event_id=$1`, [id]);
    assert.deepEqual(audit, { status: "requires_review", remote_entity_id: `remote-${remoteKey}` });
    assert.equal((await processAccountingOutbox(1, "business-link")).processed, 0);
    assert.deepEqual(providerWrites.slice(writesBefore), [remoteKey]);
    assertRecovery("human_review", outcome.status === "requires_review" ? "held" : null, providerWrites.length - writesBefore - 1);
  }
  console.log("PASS each Zoho financial create keeps its known remote ID and does not POST again when the local link write is rejected");

  for (const [mode, beforeWrite, faults] of [
    ["before-once", true, 1], ["before-twice", true, 2], ["after-commit", false, 1],
  ] as const) {
    const id = `completion-${mode}`;
    const payload = { id, customerId: "fixture-party", reference: id, lines: [], invoiceDate: "2026-11-30" };
    await db.query(`insert into ${events}
      (id,business_id,event_type,status,attempt_count,connection_id,entity_type,entity_id,payload_snapshot)
      values ($1,'business-link','SALES_INVOICE_POST','pending',0,'fixture-connection','sales_invoice',$1,$2)`,[id,payload]);
    completionFault = { eventId: id, beforeWrite, remaining: faults };
    const postsBefore = providerWrites.length;
    assert.equal((await processAccountingOutbox(1, "business-link")).processed, 1);
    assert.equal(completionFault.remaining, 0);
    completionFault = undefined;
    const outcome = async () => (await db.query(`select status,remote_entity_id,attempt_count from ${events} where id=$1`, [id])).rows[0];
    if (faults === 2) {
      assert.deepEqual(await outcome(), { status: "processing", remote_entity_id: null, attempt_count: 1 });
      assert.equal((await processAccountingOutbox(1, "business-link")).processed, 0);
      await db.query(`update ${events} set started_at=$1 where id=$2`, [expired, id]);
      assert.equal((await processAccountingOutbox(1, "business-link")).processed, 0);
      assert.deepEqual(await outcome(), { status: "requires_review", remote_entity_id: null, attempt_count: 1 });
    } else {
      assert.deepEqual(await outcome(), { status: "requires_review", remote_entity_id: "remote-invoice", attempt_count: 1 });
    }
    assert.equal((await processAccountingOutbox(1, "business-link")).processed, 0);
    assert.deepEqual(providerWrites.slice(postsBefore), ["invoice"]);
    assertRecovery("lost_acknowledgement", (await outcome()).status === "requires_review" ? "held" : null,
      providerWrites.length - postsBefore - 1);
  }
  console.log("PASS completion write faults before apply or after commit cannot reclassify an accepted financial write as retryable");

} finally {
  globalThis.fetch = originalFetch;
  for (const [key, value] of Object.entries(originalEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await db.close();
}

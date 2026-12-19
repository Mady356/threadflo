import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { Pool } from "pg";
import type { readStockOrderReview } from "../lib/server/product-stock";
import { seedV4 } from "./intelligence-v4-fixtures";
import { stockOrderLifecycleFixture } from "./product-stock-order-lifecycle-fixture";
import { PLATFORM, migrationFiles, migrationText, startCluster } from "./security-pg17-harness";

type Handoff = Awaited<ReturnType<typeof readStockOrderReview>>;
type Scope = Handoff["scope"];
type Held = { id: string; order_id: string; line_id: string; stock_id: string; held: number; lot_quantity: number;
  sku: string; status: string; condition: string | null };
type CaseState = { id: string; revision: number; status: string; resolutions: number };
const id = (n: number, prefix = "50000000") => `${prefix}-0000-4000-8000-${String(n).padStart(12, "0")}`;
const owner = { userId: id(1, "30000000"), businessId: id(2, "30000000"), businessGroupId: id(3, "30000000"), role: "owner", isDemo: true } as const;
const combined = process.argv.includes("--combined");
const reviewedBaseline = process.argv.includes("--reviewed-baseline");
const auth = { "x-intelligence-test-token": "intelligence-local-test-only", cookie: "satvaseekr_dev_auth=1" };

async function localApp() {
  const listener = createServer();
  await new Promise<void>(resolve => listener.listen(0, "127.0.0.1", resolve));
  const port = (listener.address() as AddressInfo).port;
  await new Promise<void>(resolve => listener.close(() => resolve()));
  const app = spawn(process.execPath, ["scripts/dev-intelligence-test.mjs"], { detached: true, stdio: "inherit",
    env: { ...process.env, PORT: String(port), INTELLIGENCE_PRODUCT_STOCK_MODEL_ENABLED: "0",
      THREADFLO_INTELLIGENCE_TEST_TOKEN: auth["x-intelligence-test-token"], THREADFLO_ORDER_OPERATIONS_FIXTURES: combined ? "1" : "0" } });
  return { app, base: `http://localhost:${port}` };
}

async function waitForApp(app: ChildProcess, base: string) {
  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline && app.exitCode === null) {
    try { if ((await fetch(base + "/login", { signal: AbortSignal.timeout(5_000) })).ok) return; }
    catch { /* Next may be compiling the route. */ }
    await delay(500);
  }
  throw new Error("The isolated Next.js server did not start.");
}

/** Test-only boundary adapter. Case inputs come from the actual scoped producer response. */
function fixtureStock(reply: Handoff, allocation: Held, scope: Scope) {
  assert.deepEqual(reply.scope, scope);
  assert.deepEqual(reply.authorizedActions, []);
  const evidence = { source: "Product & Stock order-review", account: owner.businessId, retrievedAt: reply.asOf,
    coverage: "complete", trust: "verified" };
  const shared = { product: scope.subject, variant: null, location: scope.location, unit: scope.unit,
    metrics: { available: { value: reply.available, unit: scope.unit, kind: "observed" } }, incoming: null };
  const matches = (row: Handoff["verifiedAllocationChecks"][number]) =>
    row.orderId === allocation.order_id && row.orderLineId === allocation.line_id &&
    row.reservationId === allocation.id && row.stockId === allocation.stock_id;
  const conflict = reply.verifiedAllocationConflicts.find(matches);
  const exact = conflict ?? (reply.coverage === "exact_native_reservations" ? reply.verifiedAllocationChecks.find(matches) : undefined);
  return [{ ...shared, conflicts: [], evidence: { ...evidence, record: scope.subject, version: `stock:${reply.available}`, observedAt: reply.asOf } },
    ...(exact ? [{ ...shared, orderLineId: exact.orderLineId, conflicts: conflict?.reasons ?? [], evidence: {
      ...evidence, record: `${exact.reservationId}:${exact.stockId}`, observedAt: exact.observedAt,
      version: JSON.stringify([exact.held, exact.lotQuantity, exact.stockState, exact.reasons]),
    } }] : [])];
}

const cluster = await startCluster("threadflo_intelligence_redesign_test");
process.env.THREADFLO_AGENT_PILOT_BUSINESS_ID = owner.businessId;
process.env.THREADFLO_PRODUCT_STOCK_PILOT = "1";
process.env.THREADFLO_ORDER_OPERATIONS_PILOT = "1";
if (typeof cluster === "string") throw new Error(cluster);
process.env.THREADFLO_INTELLIGENCE_TEST_DATABASE_URL = `postgresql://postgres@127.0.0.1:${cluster.port}/threadflo_intelligence_redesign_test`;
const db = new Pool({ connectionString: process.env.THREADFLO_INTELLIGENCE_TEST_DATABASE_URL });
const fixtures: Awaited<ReturnType<typeof stockOrderLifecycleFixture>>[] = [];
let app: ChildProcess | undefined;

async function held(order: string): Promise<Held> {
  const { rows } = await db.query<Held>(`select r.id,r.order_id,r.line_id,r.stock_id,(r.quantity-r.invoiced_quantity)::float8 held,
    u.quantity::float8 lot_quantity,u.sku,u.status,u.metadata->>'condition' condition
    from sales_order_reservations r join inventory_units u on u.id=r.stock_id where r.order_id=$1 and r.status='held'`, [order]);
  assert.equal(rows.length, 1);
  return rows[0];
}

try {
  await cluster.client.query(PLATFORM);
  for (const file of await migrationFiles(true)) await cluster.client.query(await migrationText(file));
  if (combined) await db.query(await readFile(new URL("./order-operations-fixtures.sql", import.meta.url), "utf8"));
  await seedV4(db, { owner, manager: { ...owner, userId: id(6), role: "manager" },
    productionClerk: { ...owner, userId: id(7), role: "production" },
    foreign: { ...owner, userId: id(91), businessId: id(92), businessGroupId: id(93) },
    entity: id(4), location: id(5), karigar: id(30), id, today: new Date().toISOString().slice(0, 10) });
  const main = await stockOrderLifecycleFixture({ offset: 40, openingStock: 2, title: "Synthetic cotton caps" });
  fixtures.push(main);
  const order = await main.create(main.primary, 2);
  await main.hold(order);
  const allocation = await held(order.id);
  assert.equal(allocation.held, 2);
  assert.equal(allocation.lot_quantity, 2);
  await db.query("update inventory_units set quantity=1,updated_at=clock_timestamp() where id=$1", [allocation.stock_id]);
  const mismatch = await held(order.id);
  assert.deepEqual([mismatch.held, mismatch.lot_quantity, mismatch.status, mismatch.condition], [2, 1, "reserved", null]);
  await assert.rejects(db.query(`insert into sales_order_reservations(id,business_id,company_entity_id,order_id,line_id,stock_id,quantity,source_snapshot,created_by)
    select $2,business_id,company_entity_id,order_id,line_id,stock_id,1,source_snapshot,created_by from sales_order_reservations where id=$1`,
    [allocation.id, randomUUID()]), { code: "23505", constraint: "sales_order_reserved_piece" });

  const server = await localApp();
  app = server.app;
  await waitForApp(app, server.base);
  const stockPath = (scope: Scope) => server.base + "/api/intelligence/product-stock?" + new URLSearchParams({ view: "order-review", ...scope });
  const get = async (scope = main.primary): Promise<Handoff> => {
    const response = await fetch(stockPath(scope), { headers: auth, signal: AbortSignal.timeout(75_000) });
    const payload = await response.text();
    assert.equal(response.status, 200, payload);
    return JSON.parse(payload);
  };
  const first = await get();
  console.log(JSON.stringify({ stage: reviewedBaseline ? "reviewed-baseline" : "lot-short", handoff: first }));
  if (reviewedBaseline) {
    assert.deepEqual(first.verifiedAllocationConflicts, []);
    assert.equal(first.verifiedAllocationChecks, undefined);
  } else {
    const key = { orderId: order.id, orderLineId: mismatch.line_id, stockId: mismatch.stock_id, reservationId: mismatch.id };
    const conflict = first.verifiedAllocationConflicts[0];
    assert.equal(first.verifiedAllocationConflicts.length, 1);
    assert.deepEqual(conflict, { ...key, held: 2, lotQuantity: 1, stockState: "reserved", observedAt: conflict.observedAt, reasons: ["quantity_mismatch"] });
    assert.deepEqual(first.verifiedAllocationChecks, [conflict]);
    assert.equal(first.available, 0);
    assert.deepEqual((await get({ ...main.primary, subject: `${main.primary.subject}|${mismatch.sku}` })).verifiedAllocationConflicts, [conflict]);
    assert.deepEqual((await get({ ...main.primary, subject: `${main.primary.subject}|other-sku` })).verifiedAllocationChecks, []);
    assert.equal((await fetch(stockPath({ ...main.primary, location: main.other.location }), { headers: auth })).status, 403);

    const orderState = async (target: Held): Promise<CaseState | null> => {
      const { rows } = await db.query<CaseState>(`select c.id,c.revision,c.status,count(h.id) filter(where h.event='outcome_verified')::int resolutions
        from order_ops_cases c left join order_ops_history h on h.case_id=c.id
        where c.order_id=$1 and c.kind='stock_blocked' and c.subject=$2 group by c.id`, [target.order_id, target.line_id]);
      assert.ok(rows.length <= 1);
      return rows[0] ?? null;
    };
    const monitor = async (reply: Handoff, scope = main.primary, target = mismatch, acceptedAt = first.asOf) => {
      if (!combined) return null;
      const timing = { observedAt: acceptedAt, retrievedAt: acceptedAt, trust: "verified", coverage: "complete" };
      const supplement = { coverage: "available", fulfillment: "collection", location: scope.location, shipments: [],
        observations: [{ ...timing, source: "Synthetic Sales approval", account: owner.businessId, record: target.order_id,
          version: "payment-reviewed", dimension: "payment_eligibility", value: "eligible" }],
        policy: { evidence: { ...timing, source: "Synthetic merchant review", account: owner.businessId, record: target.order_id, version: "accepted" } },
        stock: fixtureStock(reply, target, scope) };
      await db.query(`insert into order_ops_fixture.order_evidence(business_id,entity_id,order_id,evidence) values($1,$2,$3,$4)
        on conflict(business_id,entity_id,order_id) do update set evidence=excluded.evidence`, [owner.businessId, scope.entity, target.order_id, supplement]);
      const response = await fetch(server.base + "/api/intelligence/order-operations", { method: "POST",
        headers: { ...auth, "Content-Type": "application/json" }, signal: AbortSignal.timeout(75_000),
        body: JSON.stringify({ entity: scope.entity, command: "monitor", mode: "full" }) });
      const body = await response.json();
      assert.equal(response.status, 200, JSON.stringify(body));
      assert.equal(body.processed, 1);
      return orderState(target);
    };
    const seedAcceptance = async (orderId: string, at: string) => {
      if (combined) await db.query(
        "update sales_orders set document=document||jsonb_build_object('acceptedAt',$2::text) where id=$1", [orderId, at]);
    };
    await seedAcceptance(order.id, first.asOf);
    const opened = await monitor(first);
    if (combined) assert.ok(opened && opened.status === "open" && opened.revision === 1 && opened.resolutions === 0);
    console.log(JSON.stringify({ stage: "lot-short-case", case: opened }));

    await db.query(`insert into inventory_units(id,product_id,company_entity_id,location_id,status,quantity,sku,metadata)
      values($1,$2,$3,$4,'in_stock',6,$5,jsonb_build_object('unit',$6::text))`,
      [randomUUID(), main.primary.subject, main.primary.entity, main.primary.location, mismatch.sku, main.primary.unit]);
    const restocked = await get();
    assert.equal(restocked.available, 6);
    assert.deepEqual(restocked.verifiedAllocationConflicts, [conflict]);
    const stillOpen = await monitor(restocked);
    assert.deepEqual(stillOpen, opened);
    console.log(JSON.stringify({ stage: "other-lot-restocked", handoff: restocked, case: stillOpen }));

    await db.query("update inventory_units set quantity=2,updated_at=clock_timestamp() where id=$1", [allocation.stock_id]);
    const corrected = await get();
    assert.equal(corrected.available, 6);
    assert.deepEqual(corrected.verifiedAllocationConflicts, []);
    const clean = corrected.verifiedAllocationChecks[0];
    assert.deepEqual(clean, { ...key, held: 2, lotQuantity: 2, stockState: "reserved", observedAt: clean.observedAt, reasons: [] });
    assert.ok(Date.parse(clean.observedAt) > Date.parse(conflict.observedAt));
    const resolved = await monitor(corrected);
    if (opened) assert.deepEqual(resolved, { id: opened.id, revision: opened.revision + 1, status: "resolved", resolutions: 1 });
    const replayed = await monitor(corrected);
    assert.deepEqual(replayed, resolved);
    console.log(JSON.stringify({ stage: "original-lot-corrected", handoff: corrected, case: resolved, replay: replayed }));

    const control = await stockOrderLifecycleFixture({ offset: 140, openingStock: 2, title: "Partial invoice cap control" });
    fixtures.push(control);
    const controlOrder = await control.create(control.primary, 2);
    await control.hold(controlOrder);
    await control.invoice(controlOrder);
    const remaining = await held(controlOrder.id);
    assert.deepEqual([remaining.held, remaining.lot_quantity], [1, 1]);
    assert.deepEqual(await control.quantities(controlOrder), { ordered: 2, held: 1, invoiced: 1, cancelled: 0, unreserved: 0 });
    const partialInvoice = await get(control.primary);
    assert.deepEqual(partialInvoice.verifiedAllocationConflicts, []);
    assert.deepEqual(partialInvoice.verifiedAllocationChecks.map(row => [row.held, row.lotQuantity, row.reasons]), [[1, 1, []]]);
    await seedAcceptance(controlOrder.id, partialInvoice.asOf);
    const controlCase = await monitor(partialInvoice, control.primary, remaining, partialInvoice.asOf);
    assert.equal(controlCase, null);
    console.log(JSON.stringify({ stage: "partial-invoice-control", handoff: partialInvoice, case: controlCase }));

    await db.query("update inventory_units set status='damaged',metadata=metadata||'{\"condition\":\"held\"}' where id=$1", [remaining.stock_id]);
    assert.deepEqual((await get(control.primary)).verifiedAllocationConflicts[0]?.reasons, ["condition_hold", "stock_state"]);

    // More than 25 in-scope holds suppresses positive clearance even for an otherwise consistent lot.
    await db.query(`with lots as (
      insert into inventory_units(product_id,company_entity_id,location_id,status,quantity,sku,metadata)
      select $1,$2,$3,'reserved',1,$4,jsonb_build_object('unit',$5::text) from generate_series(1,25) returning id
    ) insert into sales_order_reservations(id,business_id,company_entity_id,order_id,line_id,stock_id,quantity,source_snapshot,created_by)
      select gen_random_uuid(),$6,$2,$7,$8,lots.id,1,'{}',$9 from lots`,
      [control.primary.subject, control.primary.entity, control.primary.location, remaining.sku, control.primary.unit,
        owner.businessId, controlOrder.id, remaining.line_id, owner.userId]);
    const truncated = await get(control.primary);
    assert.equal(truncated.coverage, "partial");
    assert.deepEqual(truncated.verifiedAllocationChecks, []);
    console.log("PASS exact scope, condition/status conflicts, single active hold per lot and fail-closed truncated coverage");

    if (combined) {
      const regression = await startCluster("threadflo_intelligence_redesign_test");
      if (typeof regression === "string") throw new Error(regression);
      try {
        await regression.client.query(PLATFORM);
        for (const file of await migrationFiles(true)) await regression.client.query(await migrationText(file));
        const runner = spawn(process.execPath, ["--import", "tsx", "scripts/order-operations-tests.ts"], { stdio: "inherit", env: {
          ...process.env, THREADFLO_ORDER_OPERATIONS_FIXTURES: "1",
          THREADFLO_INTELLIGENCE_TEST_DATABASE_URL: `postgresql://postgres@127.0.0.1:${regression.port}/threadflo_intelligence_redesign_test`,
        } });
        const [code] = await once(runner, "exit");
        assert.equal(code, 0, "Order Operations monitor regression");
      } finally {
        await regression.stop();
      }
    }
  }
} finally {
  if (app?.pid) {
    try { process.kill(-app.pid, "SIGTERM"); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error; }
  }
  await Promise.all(fixtures.map(fixture => fixture.close()));
  await db.end();
  await cluster.stop();
}

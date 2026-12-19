import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { closeIntelligenceDB } from "../lib/server/intelligence-database";
import { attention, caseDetail, monitorOnce, orderProfile, queueMonitoring } from "../lib/server/order-operations";
import { owner, salesperson } from "./order-operations-fixture";
import { stockOrderLifecycleFixture } from "./product-stock-order-lifecycle-fixture";
import { PLATFORM, migrationFiles, migrationText, startCluster } from "./security-pg17-harness";

async function main() {
  process.env.THREADFLO_AGENT_PILOT_BUSINESS_ID = owner.businessId;
  process.env.THREADFLO_PRODUCT_STOCK_PILOT = "1";
  process.env.THREADFLO_ORDER_OPERATIONS_PILOT = "1";
  const cluster = await startCluster("threadflo_intelligence_redesign_test");
  if (typeof cluster === "string") throw new Error(cluster);
  process.env.THREADFLO_INTELLIGENCE_TEST_DATABASE_URL = `postgresql://postgres@127.0.0.1:${cluster.port}/threadflo_intelligence_redesign_test`;
  delete process.env.THREADFLO_ORDER_OPERATIONS_FIXTURES;
  const db = new Pool({ connectionString: process.env.THREADFLO_INTELLIGENCE_TEST_DATABASE_URL });
  let fixture: Awaited<ReturnType<typeof stockOrderLifecycleFixture>> | undefined;
  try {
    await cluster.client.query(PLATFORM);
    for (const file of await migrationFiles(true)) await cluster.client.query(await migrationText(file));
    assert.equal((await db.query("select to_regnamespace('order_ops_fixture') as fixture")).rows[0].fixture, null);
    await db.query("insert into businesses(id,name) values($1,'Synthetic stores')", [owner.businessId]);
    await db.query("insert into business_groups(id,name,auth_business_id,is_demo) values($1,'Synthetic stores',$2,true)",
      [owner.businessGroupId, owner.businessId]);
    await db.query("insert into auth.users(id,email) values($1,'monitor@example.invalid'),($2,'sales@example.invalid')", [owner.userId, salesperson.userId]);
    await db.query("insert into user_profiles(user_id,business_id,role,full_name) values($1,$2,'owner','Monitor owner'),($3,$2,'sales','Sales only')",
      [owner.userId, owner.businessId, salesperson.userId]);

    fixture = await stockOrderLifecycleFixture({ offset: 440, openingStock: 2, title: "Four synthetic cotton caps" });
    const { entity, location, subject: product, unit } = fixture.primary;
    const order = await fixture.create(fixture.primary, 4);
    const line = order.lines[0].id;
    await fixture.hold(order);
    const a = (await db.query("select id,stock_id from sales_order_reservations where order_id=$1", [order.id])).rows[0] as { id: string; stock_id: string };
    const bLot = randomUUID();
    const sku = order.lines[0].code;
    await db.query(`insert into inventory_units(id,product_id,company_entity_id,location_id,status,quantity,sku,barcode,metadata)
      values($1,$2,$3,$4,'in_stock',2,$5,'SYNTHETIC-CAP-LOT-B',jsonb_build_object('unit',$6::text,'pieceColour','Navy'))`,
    [bLot, product, entity, location, sku, unit]);
    const fulfillment = (await db.query("select fulfilment_revision from sales_orders where id=$1", [order.id])).rows[0].fulfilment_revision;
    await db.query("select sales_v2_fulfilment_command($1,$2,$3,$4,$5,$6,$7)", [owner.businessId, owner.businessGroupId,
      entity, owner.userId, order.id, randomUUID(), { action: "reserve", orderRevision: order.revision, revision: fulfillment,
        pieces: [{ stockId: bLot, quantity: 2, barcode: "SYNTHETIC-CAP-LOT-B", revision: 0, lineId: line }] }]);
    const b = (await db.query("select id,stock_id from sales_order_reservations where order_id=$1 and stock_id=$2", [order.id,bLot])).rows[0] as typeof a;
    assert.equal((await db.query("select count(*)::int n from sales_order_reservations where order_id=$1 and line_id=$2 and quantity=2 and status='held'", [order.id, line])).rows[0].n, 2);
    const epoch = Date.now();
    const at = (seconds: number) => new Date(epoch - seconds * 1000).toISOString();
    await db.query("update sales_order_reservations set created_at=$1 where order_id=$2", [at(30), order.id]);
    await db.query("update inventory_units set quantity=1,updated_at=$1 where id=any($2::uuid[])", [at(20), [a.stock_id,b.stock_id]]);

    const monitor = async () => {
      await queueMonitoring(owner, entity, "full");
      assert.deepEqual(await monitorOnce(owner, entity), { processed: 1, status: "completed" });
    };
    const rows: Record<string, unknown>[] = [];
    let caseId: string | undefined;
    const check = async (step: string, available: number, outstanding: string[], count = 0) => {
      const list = (await db.query("select id from order_ops_cases where order_id=$1 and kind='stock_blocked'", [order.id])).rows;
      assert.equal(list.length, 1);
      caseId ??= list[0].id as string;
      assert.equal(list[0].id, caseId);
      const detail = await caseDetail(owner, entity, caseId);
      assert.equal(detail.case.subject, line);
      assert.equal(detail.case.status, count ? "resolved" : "open");
      assert.equal(Boolean(detail.case.outcome), Boolean(count));
      assert.equal(detail.profile.order.stock.find(row => row.product === product)?.metrics.available.value, available);
      assert.deepEqual(detail.case.allocation_state.map(row => [row.reservationId,row.stockId]).sort(),
        [[a.id,a.stock_id],[b.id,b.stock_id]].sort());
      const unresolved = detail.case.allocation_state.filter(row => row.state !== "verified");
      assert.deepEqual(unresolved.map(row => row.stockId).sort(), [...outstanding].sort());
      const resolutions = (await db.query("select count(*)::int n from order_ops_history where case_id=$1 and event='outcome_verified'", [caseId])).rows[0].n;
      assert.equal(resolutions, count);
      rows.push({ step, caseId, unresolved: unresolved.map(row => `${row.stockId === a.stock_id ? "A" : "B"} (${row.state})`).sort().join(", ") || "None",
        revision: detail.case.revision, resolutions });
      return detail;
    };

    await monitor();
    const opened = await check("Both lots short", 0, [a.stock_id,b.stock_id]);
    // Revocation must also hide an already-open inventory case from Orders.
    process.env.THREADFLO_PRODUCT_STOCK_PILOT = "0";
    const restricted = await orderProfile(owner, entity, order.id);
    assert.equal(restricted.inventory[0].state, "unknown");
    assert.deepEqual(restricted.order.stock, []);
    assert.ok(!(await attention(owner, entity)).cases.some(row => row.id === caseId));
    await assert.rejects(caseDetail(owner, entity, caseId!), { status: 403 });
    process.env.THREADFLO_PRODUCT_STOCK_PILOT = "1";
    assert.equal(opened.profile.order.allocationReviews?.[0].complete, true);
    assert.deepEqual(opened.profile.order.allocationReviews?.[0].checks.map(row => row.reasons), [["quantity_mismatch"],["quantity_mismatch"]]);
    await db.query(`insert into inventory_units(id,product_id,company_entity_id,location_id,status,quantity,sku,metadata)
      values($1,$2,$3,$4,'in_stock',6,$5,jsonb_build_object('unit',$6::text))`, [randomUUID(),product,entity,location,sku,unit]);
    await monitor();
    assert.equal((await check("Separate lot adds six", 6, [a.stock_id,b.stock_id])).case.revision, opened.case.revision);
    await db.query("update inventory_units set quantity=100 where company_entity_id=$1 and sku=$2", [fixture.other.entity,sku]);
    await monitor();
    assert.equal((await check("Same SKU changes in other store", 6, [a.stock_id,b.stock_id])).case.revision, opened.case.revision);

    await db.query("update inventory_units set quantity=2,updated_at=$1 where id=$2", [at(10), a.stock_id]);
    await monitor();
    const firstCorrection = await check("A corrected", 6, [b.stock_id]);
    assert.equal(firstCorrection.case.allocation_state.find(row => row.stockId === a.stock_id)?.state, "verified");
    const secondLocation = randomUUID();
    await db.query("insert into inventory_locations(id,company_entity_id,business_group_id,name) values($1,$2,$3,'Synthetic second location')",
      [secondLocation,entity,owner.businessGroupId]);
    await db.query("update inventory_units set location_id=$1 where id=$2", [secondLocation,b.stock_id]);
    const ambiguous = await orderProfile(owner, entity, order.id);
    assert.deepEqual(ambiguous.order.allocationReviews, []);
    assert.equal(ambiguous.inventory[0].state, "unknown");
    await db.query("update inventory_units set location_id=$1 where id=$2", [location,b.stock_id]);
    await db.query("update inventory_units set metadata=jsonb_set(metadata,'{unit}','\"metres\"') where id=$1", [b.stock_id]);
    await monitor();
    const partial = await check("B omitted from partial read", 6, [a.stock_id,b.stock_id]);
    assert.equal(partial.profile.order.allocationReviews?.[0].complete, false);
    assert.equal(partial.profile.inventory[0].state, "unknown");
    assert.equal(partial.case.allocation_state.find(row => row.stockId === b.stock_id)?.state, "unverified");
    await db.query("update inventory_units set quantity=2,updated_at=$1,metadata=jsonb_set(metadata,'{unit}',to_jsonb($2::text)) where id=$3",
      [at(25), unit,b.stock_id]);
    await monitor();
    const older = await check("Older clean check for B", 6, [b.stock_id]);
    assert.equal(older.profile.order.allocationReviews?.[0].complete, true);
    assert.equal(older.case.allocation_state.find(row => row.stockId === b.stock_id)?.state, "unverified");

    await db.query("insert into entity_access(user_id,company_entity_id,permissions) values($1,$2,'{\"view\":true,\"sales_entry\":true,\"view_product_ledger\":false}')",
      [salesperson.userId,entity]);
    const sales = await orderProfile(salesperson, entity, order.id);
    assert.deepEqual(sales.order.stock, []);
    assert.equal(sales.order.allocationReviews, undefined);
    assert.equal(sales.inventory[0].line.reserved, null);
    assert.ok(!(await attention(salesperson, entity)).cases.some(row => row.id === caseId));
    await assert.rejects(caseDetail(salesperson, entity, caseId!), { status: 403 });
    await assert.rejects(caseDetail(owner, fixture.other.entity, caseId!), { status: 404 });

    await db.query("update inventory_units set quantity=2,updated_at=$1 where id=$2", [at(5),b.stock_id]);
    await monitor();
    const closed = await check("B corrected with fresh evidence", 6, [], 1);
    await monitor();
    assert.equal((await check("Repeat", 6, [], 1)).case.revision, closed.case.revision);
    console.log("PASS normal monitor, two exact allocations, partial/older proof, Sales-only and same-SKU store isolation");
    console.log(JSON.stringify({ steps: rows, allocations: { A: a, B: b } }));
  } finally {
    await fixture?.close();
    await closeIntelligenceDB();
    await db.end();
    await cluster.stop();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });

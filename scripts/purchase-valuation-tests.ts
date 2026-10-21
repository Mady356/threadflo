import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { salesLocalDB, closeSalesDB } from "../lib/server/sales-database";

async function main() {
  const db = salesLocalDB();
  assert(db, "Explicit local Sales fixture database required");
  assert.equal((await db.query("select current_database() name")).rows[0].name, "threadflo_sales_20261001");
  await db.query(await readFile("supabase/migrations/067_purchase_receipt_valuation.sql", "utf8"));
  const business = "20000000-0000-4000-8000-000000000002", group = "20000000-0000-4000-8000-000000000003", actor = "20000000-0000-4000-8000-000000000001", entity = "20000000-0000-4000-8000-000000000004", location = "20000000-0000-4000-8000-000000000005";
  const supplier = randomUUID(), product = randomUUID(), draft = randomUUID(), oldStock = randomUUID();
  await db.query("insert into external_parties(id,business_group_id,name,party_type) values($1,$2,'Valuation fixture','supplier')", [supplier, group]);
  await db.query("insert into products(id,business_group_id,sku,title,category,status,product_type) values($1::uuid,$2,$1::uuid::text,'Valuation fixture','Fabric','active','item')", [product, group]);
  await db.query("insert into inventory_units(id,product_id,company_entity_id,location_id,sku,quantity,status,cost_price) values($1,$2,$3,$4,'OLD',5,'in_stock',77)", [oldStock, product, entity, location]);
  const document = { h: { company_entity_id: entity, godown: location, party: supplier, bill_no: `TEST-${draft}`, date: "2026-10-20", reverse: false }, lines: [{ id: randomUUID(), pid: product, name: "Fabric", qty: 2, unit: "m", rate: 100, gst: 0, disc: 0, code: "FAB" }] };
  const financial = (rate: number) => ({ taxable: rate * 2, tax: 0, net: rate * 2, lines: [{ amount: rate * 2 }] });
  const transition = async (action: string, rate: number) => (await db.query("select transition_purchase_invoice($1,$2,$3,$4,$5,$6,$7,true) result", [business, group, actor, draft, action, document, financial(rate)])).rows[0].result;
  const received = await transition("receive", 100);
  const stock = (await db.query("select * from inventory_units where metadata->>'purchaseId'=$1", [received.purchaseId])).rows;
  assert.equal(stock.length, 1);
  assert.equal(stock[0].metadata.condition, "awaiting_details");
  assert.equal(Number(stock[0].cost_price), 100);
  document.lines[0].rate = 120;
  await transition("post", 120);
  await transition("post", 120);
  const final = (await db.query("select * from inventory_units where id=$1", [stock[0].id])).rows[0];
  assert.equal(Number(final.cost_price), 120);
  assert.equal(final.metadata.condition, undefined);
  assert.equal((await db.query("select count(*) n from purchase_cost_finalizations where purchase_id=$1", [received.purchaseId])).rows[0].n, "1");
  assert.equal(Number((await db.query("select cost_price from inventory_units where id=$1", [oldStock])).rows[0].cost_price), 77);
  assert.equal((await db.query("select count(*) n from inventory_units where metadata->>'purchaseId'=$1", [received.purchaseId])).rows[0].n, "1");
  console.log("PASS: receive at 100 → finalize at 120; same stock row, older stock unchanged, audit and replay exactly once");
}
main().finally(closeSalesDB).catch((error) => { console.error(error); process.exitCode = 1; });

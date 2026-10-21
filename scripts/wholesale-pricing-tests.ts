import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { salesLocalDB, closeSalesDB } from "../lib/server/sales-database";

async function main() {
  const db = salesLocalDB();
  assert(db, "Explicit isolated Sales database required");
  assert.equal((await db.query("select current_database() name")).rows[0].name, "threadflo_sales_20261001");
  await db.query(await readFile("supabase/migrations/056_item_master_catalogue.sql", "utf8"));
  await db.query(await readFile("supabase/migrations/068_wholesale_payment_modes.sql", "utf8"));
  await db.query(await readFile("supabase/migrations/068_wholesale_payment_modes.sql", "utf8"));
  const business = "20000000-0000-4000-8000-000000000002", group = "20000000-0000-4000-8000-000000000003", actor = "20000000-0000-4000-8000-000000000001", entity = "20000000-0000-4000-8000-000000000004";
  const product = randomUUID(), operation = randomUUID();
  await db.query("insert into products(id,business_group_id,current_entity_id,sku,title,category,status,product_type,metadata) values($1::uuid,$2,$3,$1::uuid::text,'Wholesale fixture','Fabric','active','item','{\"gst_inclusive_retail_rate\":200}')", [product, group, entity]);
  const request = { action: "wholesale_price", product, amount: 150, revision: 0 };
  const command = (op = operation, body = request, branch = entity) => db.query("select item_master_command($1,$2,$3,$4,$5,$6) result", [business, group, actor, branch, op, body]);
  await command();
  await command();
  const row = (await db.query("select wholesale_rate,metadata from products where id=$1", [product])).rows[0];
  assert.equal(Number(row.wholesale_rate), 150);
  assert.equal(row.metadata.gst_inclusive_retail_rate, 200);
  assert.equal(row.metadata.catalogue_revision, 1);
  assert.equal((await db.query("select count(*) n from catalogue_operations where product_id=$1", [product])).rows[0].n, "1");
  await assert.rejects(command(randomUUID()), /catalogue_conflict/);
  await assert.rejects(command(operation, { ...request, amount: 160 }), /catalogue_operation_changed/);
  await assert.rejects(command(randomUUID(), { ...request, revision: 1 }, randomUUID()), /catalogue_not_found/);
  await assert.rejects(command(randomUUID(), { ...request, revision: 1, amount: -1 }), /catalogue_invalid/);
  const projection = (await db.query("select item_master_context($1,$2,$3,$4) result", [business, group, entity, product])).rows[0].result;
  assert.equal(projection.wholesale.amount, 150);
  assert.equal(projection.wholesale.editable, true);
  console.log("PASS wholesale rate: retail untouched, replay once, stale/conflicting/cross-branch/negative requests rejected, migration replay safe");
}
main().finally(closeSalesDB).catch(error => { console.error(error); process.exitCode = 1; });

// Requires a disposable LOCAL fixture containing the canonical Sales schema,
// migrations 053 + 057 and at least one fictional visit/owner. Never remote.
import { Client } from "pg";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
const connectionString = process.env.BRIDGE_RECEIPT_TEST_DATABASE_URL;
assert(connectionString, "Explicit local test database URL required");
const url = new URL(connectionString);
assert(["127.0.0.1", "localhost"].includes(url.hostname));
assert.equal(url.pathname, "/threadflo_bridge_20261011");
const db = new Client({ connectionString });
await db.connect();
const one = async (sql, values = []) => (await db.query(sql, values)).rows[0];
try {
  await db.query("begin");
  const seed = await one("select v.*,u.user_id actor from sales_visits v join user_profiles u on u.business_id=v.business_id and u.role='owner' limit 1");
  assert(seed);
  const visit = randomUUID(), sale = randomUUID(), conn = randomUUID(), evidence = randomUUID();
  await db.query("insert into sale_entries(id,business_group_id,company_entity_id,salesperson_id,sale_date,subtotal,discount_total,tax_total,total,status) values($1,$2,$3,$4,current_date,10000,0,0,10000,'confirmed')", [sale,seed.business_group_id,seed.company_entity_id,seed.actor]);
  await db.query("insert into sales_visits(id,business_id,business_group_id,company_entity_id,location_id,created_by,document,status,total,sale_id) values($1,$2,$3,$4,$5,$6,'{}','confirmed',10000,$7)", [visit,seed.business_id,seed.business_group_id,seed.company_entity_id,seed.location_id,seed.actor,sale]);
  await db.query("insert into erp_connections(id,business_id,provider,display_name,connection_mode,config) values($1,$2,'tally','Fixture only','bridge_local_http','{\"company\":\"Fixture Ltd\"}')", [conn,seed.business_id]);
  const receipt = { sourceId: "fixture-guid:allocation", voucherId: "fixture-guid", sourceVersion: "1", amount: 4000, date: "2026-10-10", party: "Fixture customer", billReference: "SALE-FIXTURE", cancelled: false };
  await db.query("insert into bridge_receipt_evidence(id,business_id,connection_id,company,source_id,voucher_id,source_version,evidence,evidence_hash) values($1,$2,$3,'Fixture Ltd',$4,$5,'1',$6,'fixture-hash')", [evidence,seed.business_id,conn,receipt.sourceId,receipt.voucherId,receipt]);
  const before = await one("select (select count(*) from sale_entries) sales,(select count(*) from inventory_movements) movements,(select count(*) from accounting_transactions) accounting");
  const args = [seed.business_id,evidence,visit,0,seed.actor,"Cash"];
  const apply = () => one("select bridge_apply_receipt($1,$2,$3,$4,$5,$6) result", args);
  assert.equal((await apply()).result.status, "applied");
  assert.equal((await apply()).result.status, "already_applied");
  const balance = await one("select total-paid-returned balance from sales_visits where id=$1", [visit]);
  assert.equal(Number(balance.balance), 6000);
  assert.equal(Number((await one("select count(*) n from sales_receipts where visit_id=$1", [visit])).n), 1);
  const after = await one("select (select count(*) from sale_entries) sales,(select count(*) from inventory_movements) movements,(select count(*) from accounting_transactions) accounting");
  assert.equal(after.sales,before.sales); assert.equal(after.movements,before.movements);
  assert.equal(Number(after.accounting)-Number(before.accounting),1);
  const changed = randomUUID();
  await db.query("insert into bridge_receipt_evidence(id,business_id,connection_id,company,source_id,voucher_id,source_version,evidence,evidence_hash) values($1,$2,$3,'Fixture Ltd',$4,$5,'2',$6,'changed-hash')", [changed,seed.business_id,conn,receipt.sourceId,receipt.voucherId,{...receipt,amount:5000,sourceVersion:"2"}]);
  const conflict = await one("select bridge_apply_receipt($1,$2,$3,1,$4,'Cash') result", [seed.business_id,changed,visit,seed.actor]);
  assert.equal(conflict.result.status,"conflict");
  assert.equal(Number((await one("select paid from sales_visits where id=$1",[visit])).paid),4000);
  await db.query("savepoint rejected");
  await assert.rejects(one("select bridge_apply_receipt($1,$2,$3,1,$4,'Cash')",[randomUUID(),evidence,visit,seed.actor]),/not_authorised/);
  await db.query("rollback to savepoint rejected");
  console.log("PASS: canonical ₹10,000 sale + ₹4,000 receipt = ₹6,000 outstanding; replay once; no new sale/stock; exactly one accounting payment; changed receipt conflict; cross-tenant rejection.");
} finally {
  await db.query("rollback");
  await db.end();
}

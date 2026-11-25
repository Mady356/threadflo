/** Fictional prerequisites for the O28/O43 Sales-UI journey on the full migration chain:
 * owner, business/group, one reviewed entity, two godowns, two customers, one worker,
 * one reviewed custom item. No Sales Order, Production Order, Job Issue or stock movement
 * is seeded — those are created through the rendered Sales/Production UI.
 * Loopback threadflo_production_fixture_sales_bridge_* only; refuses to run twice. */
import assert from "node:assert/strict";
import { Client } from "pg";
const url = new URL(process.env.THREADFLO_PRODUCTION_TEST_DATABASE_URL || "");
assert(url.hostname === "127.0.0.1" && /^\/threadflo_production_fixture_sales_bridge_[a-z0-9_]+$/.test(url.pathname));
const id = (n: number) => `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
async function main() {
  const db = new Client({ connectionString: url.toString() });
  await db.connect();
  try {
    assert.equal((await db.query("select (select count(*) from businesses)+(select count(*) from sales_orders)+(select count(*) from production_orders) n")).rows[0].n, "0", "already seeded");
    await db.query("begin");
    await db.query("insert into businesses(id,name) values($1,'Fictional Edit studio')", [id(2)]);
    await db.query("insert into business_groups(id,name,auth_business_id,is_demo) values($1,'Fictional Edit studio',$2,true)", [id(3), id(2)]);
    await db.query("insert into auth.users(id,email) values($1,'edit-fixture@example.invalid')", [id(1)]);
    await db.query("insert into users(id,name,role) values($1,'Fictional owner','owner')", [id(1)]);
    await db.query("insert into user_profiles(user_id,business_id,full_name,role) values($1,$2,'Fictional owner','owner')", [id(1), id(2)]);
    const review = { gstin: "27AAACF1234A1Z3", kind: "regular", reviewedOn: "2026-11-01",
      turnoverByYear: Object.fromEntries(Array.from({ length: 10 }, (_, i) => [2017 + i, 0])) };
    await db.query("insert into company_entities(id,business_group_id,name,legal_name,gstin,address,gst_registration_review,entity_type) values($1,$2,'Fictional Edit studio','Fictional Edit studio','27AAACF1234A1Z3','Fictional reviewed Maharashtra address',$3,'store')", [id(4), id(3), review]);
    await db.query("insert into inventory_locations(id,company_entity_id,business_group_id,name,location_type) values($1,$2,$4,'Main Godown','store'),($3,$2,$4,'Back Godown','warehouse')", [id(5), id(4), id(6), id(3)]);
    for (const [n, name] of [[10, "Fictional customer A"], [11, "Fictional customer B"]] as const)
      await db.query("insert into customers(id,business_group_id,name,phone,metadata) values($1,$2,$3,'','{}')", [id(n), id(3), name]);
    await db.query("insert into external_parties(id,business_group_id,name,party_type,metadata) values($1,$2,'Fictional Edit workshop','tailor','{\"workTypes\":[\"Stitching\"]}')", [id(12), id(3)]);
    await db.query("commit");
    console.log("PASS prerequisites: owner, entity, 2 godowns, 2 customers, 1 worker; 0 SO/PRD/JI/stock");
  } catch (e) { await db.query("rollback").catch(() => undefined); throw e; } finally { await db.end(); }
}
void main().catch(e => { console.error(e); process.exitCode = 1; });

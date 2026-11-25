/** Fictional prerequisite for the O28/O43 Edit check: two open Sales Orders with one
 * identical "Make" line each, on top of scripts/production-connected-seed.ts.
 * Loopback threadflo_production_isolated_* only; refuses to run twice. */
import assert from "node:assert/strict";
import { Client } from "pg";
const url = new URL(process.env.THREADFLO_PRODUCTION_TEST_DATABASE_URL || "");
assert(url.hostname === "127.0.0.1" && /^\/threadflo_production_isolated_[a-z0-9_]+$/.test(url.pathname));
const id = (n: number) => `77000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const user = "00000000-0000-4000-8000-000000000001", business = "00000000-0000-4000-8000-000000000002",
  group = "00000000-0000-4000-8000-000000000003", entity = id(4);
async function main() {
  const db = new Client({ connectionString: url.toString() });
  await db.connect();
  try {
    assert.equal((await db.query("select count(*)::int n from sales_orders")).rows[0].n, 0, "already seeded");
    await db.query("begin");
    const orders = [];
    for (const [n, ref, qty] of [[300, "SO-O28-A", 2], [310, "SO-O28-B", 3]] as const) {
      const customer = id(n + 1), line = id(n + 2);
      await db.query("insert into customers(id,name) values($1,$2)", [customer, `Fixture customer ${ref}`]);
      await db.query("update customers set business_group_id=$2 where id=$1", [customer, group]).catch(() => undefined);
      const document = { id: id(n), customer: { id: customer, name: `Fixture customer ${ref}` }, neededBy: "2026-12-05",
        lines: [{ id: line, name: "Custom kurta", code: "CK18", colour: "Navy", kind: "custom", fulfilment: "Make",
          quantity: qty, invoiced: 0, cancelled: 0, unit: "pcs", instructions: "Navy with gold border", instructionVersion: 1 }] };
      await db.query("insert into sales_orders(id,business_id,business_group_id,company_entity_id,customer_id,reference,revision,status,document,created_by) values($1,$2,$3,$4,$5,$6,1,'open',$7,$8)",
        [id(n), business, group, entity, customer, ref, document, user]);
      orders.push({ id: id(n), reference: ref });
    }
    await db.query("commit");
    console.log(JSON.stringify({ entity, orders }));
  } catch (e) { await db.query("rollback").catch(() => undefined); throw e; } finally { await db.end(); }
}
void main().catch(e => { console.error(e); process.exitCode = 1; });

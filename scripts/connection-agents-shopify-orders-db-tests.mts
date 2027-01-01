/**
 * Online orders and their sales, and pieces with karigars, on a throwaway Postgres cluster with every migration applied.
 * Sales are confirmed by the app's own database function. Made-up shop only.
 *
 *   PATH=/usr/lib/postgresql/16/bin:$PATH node --import tsx scripts/connection-agents-shopify-orders-db-tests.mts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { hashPayload } from "../lib/server/operational/authz";
import { saleTax } from "../lib/tax/sales";
import { paymentAllocation, visitTotals, type SalesVisit } from "../lib/threadflo/sales-visit";
import { PLATFORM, migrationFiles, migrationText, startCluster } from "./security-pg17-harness";

const cluster = await startCluster("threadflo_online_order_sales");
if (typeof cluster === "string") { console.log("SKIP " + cluster); process.exit(2); }
const db = cluster.client;
const q = async <T = Record<string, any>>(sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows as T[];
const one = async <T = Record<string, any>>(sql: string, params: unknown[] = []) => (await q<T>(sql, params))[0];
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, A = uuid(1), group = uuid(2), entity = uuid(3), godown = uuid(4), user = uuid(5), B = uuid(9), cap = uuid(10), rust = uuid(11), karigar = uuid(20);
const shop = "example-caps.myshopify.com", gid = (n: number) => `gid://shopify/Order/${n}`;
let passed = 0;
const check = async (name: string, run: () => Promise<void>) => { await run(); passed += 1; console.log("ok - " + name); };
const refused = (promise: Promise<unknown>, message: RegExp) => assert.rejects(promise, message);

const sale = (header: Record<string, string> = {}, pid = cap): SalesVisit => {
  const id = randomUUID(), at = "2026-12-30T05:00:00Z";
  return { id, revision: 0, status: "active", createdAt: at, updatedAt: at, operator: "Fixture", context: { buyingFor: "", age: "", occasion: "", budget: "" }, reactions: {}, requests: [], filters: { query: "", category: "", occasion: "", liked: false, maxPrice: "" }, view: "bill", scroll: 0,
    payments: [{ id: randomUUID(), mode: "UPI", amount: 749 }], noPurchaseReason: "", document: { id, form: "si", h: { company_entity_id: entity, godown, date: "2026-12-30", tax_inclusive: true, party: "", supply_mode: "pickup", seller_gstin: "27AAACF1234A1Z3", ...header }, conf: {}, history: [],
      lines: [{ id: randomUUID(), pid, name: "Trail Cap", code: "TC", qty: 1, unit: "pcs", rate: 749, handover: "Take now", pieceSize: "M", tax_profile: JSON.stringify({ ...profile, id: pid === cap ? uuid(50) : uuid(51) }) }] } } as SalesVisit;
};
const profile = { effectiveFrom: "2017-07-01", status: "approved", hsn: "650500", description: "Cotton cap", category: "cap", form: "other article", construction: "woven", fibre: "cotton", rule: "fixed", rate: 5, treatment: "standard", source: "manual", reference: "Made up", evidence: "Made up" };
const command = async (visit: SalesVisit, action: string, event: string = randomUUID(), revision = visit.revision) => {
  if (action === "confirm") { const { snapshot, issues } = saleTax(visit.document); assert.ok(snapshot, issues.join()); visit.document.taxSnapshot = snapshot; }
  const totals = visitTotals(visit), payments = paymentAllocation(visit.payments, totals.net).allocations.filter(one => one.amount > 0);
  const row = await one<{ r: any }>("select sales_visit_command($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,false) r", [A, group, user, visit.id, revision, event, action, visit,
    { requestHash: hashPayload({ id: visit.id, action }), payments, allowCredit: false }, { ...totals, lines: totals.lines.map(line => ({ ...line, settledAmount: line.amount })) }]);
  return row.r;
};
const order = (n: number, items = cap) => ({ online_order_id: gid(n), online_order_name: "#" + n, online_order_items: items });
const links = () => q("select external_order_id, order_name, visit_id from online_order_sales order by order_name");
const stock = async () => Number((await one("select coalesce(sum(quantity),0) n from inventory_units where product_id=$1 and status='in_stock'", [cap])).n);
const turn = (on: boolean) => q("select set_connection_agent($1,$2,'sale-not-recorded',$3,null)", [A, user, on]);

try {
  await db.query(PLATFORM);
  for (const file of await migrationFiles(true)) await db.query(await migrationText(file));
  await q("insert into businesses(id,name) values ($1,'Synthetic caps'),($2,'Other shop')", [A, B]);
  await q("insert into auth.users(id,email) values ($1,'owner@example.test')", [user]);
  await q("insert into business_groups(id,name,auth_business_id) values ($1,'Synthetic caps',$2)", [group, A]);
  await q("insert into company_entities(id,business_group_id,name) values ($1,$2,'Main shop')", [entity, group]);
  await q("insert into inventory_locations(id,company_entity_id,name,location_type) values ($1,$2,'Shop','store')", [godown, entity]);
  await q("insert into user_profiles(user_id,business_id,full_name,role) values ($1,$2,'Fixture owner','owner')", [user, A]);
  await q("insert into external_parties(id,business_group_id,name,party_type) values ($1,$2,'Ramesh','job_worker')", [karigar, group]);
  for (const [id, name] of [[cap, "Trail Cap"], [rust, "Trail Cap Rust"]]) await q("insert into products(id,business_group_id,sku,title,status,current_entity_id) values ($1,$2,$3,$4,'active',$5)", [id, group, name, name, entity]);
  for (const id of [cap, rust]) { const own = { ...profile, id: id === cap ? uuid(50) : uuid(51) }; await q("select append_item_tax_profile($1,$2,$3,null)", [group, id, own]); }
  await q("insert into inventory_units(product_id,company_entity_id,location_id,quantity,status,sku,metadata) values ($1,$2,$3,20,'in_stock','Trail Cap','{}')", [cap, entity, godown]);
  await q("insert into provider_connections(business_id,provider,account_id,access_ciphertext,granted_scope) values ($1,'shopify',$2,'v1:x','{read_products,read_orders}')", [A, shop]);
  await q("select record_channel_orders($1,$2,'2026-12-30T06:00:00Z',$3::jsonb)", [A, shop, JSON.stringify([1036, 1033, 1030].map(n => ({ id: gid(n), name: "#" + n, placedAt: "2026-12-27T05:00:00Z", updatedAt: "2026-12-29T06:00:00Z", cancelledAt: null, isTest: false,
    financialStatus: "PAID", fulfilmentStatus: "FULFILLED", currency: "INR", total: 749, outstanding: 0, paymentMethods: [], lines: [], linesComplete: true })))]);

  await check("while it is off, a sale is confirmed as today and nothing is kept, whatever the draft says", async () => {
    const before = await stock(), plain = sale(), marked = sale(order(1036));
    assert.equal((await command(plain, "confirm")).status, "confirmed");
    assert.equal((await command(marked, "confirm")).status, "confirmed");
    assert.equal(await stock(), before - 2);
    assert.deepEqual(await links(), []);
  });

  await turn(true);
  const first = sale(order(1036)), event = randomUUID();
  await check("only confirming the sale ties it to its order, and an ordinary sale is tied to none", async () => {
    const draft = await command(first, "save");
    assert.deepEqual(await links(), [], "a saved draft is not a sale");
    first.revision = draft.revision;
    assert.equal((await command(first, "confirm", event)).status, "confirmed");
    assert.deepEqual(await links(), [{ external_order_id: gid(1036), order_name: "#1036", visit_id: first.id }]);
    assert.equal((await command(first, "confirm", event)).status, "confirmed", "the same request again is the same sale");
    assert.equal((await command(sale(), "confirm")).status, "confirmed");
    assert.equal((await links()).length, 1);
  });

  await check("a second sale for the same order is refused whole: no sale, no stock, no money", async () => {
    const count = () => one("select (select count(*) from sale_entries)::int sales, (select count(*) from sales_receipts)::int receipts, (select count(*) from sales_visits)::int visits");
    const before = [await count(), await stock()];
    await refused(command(sale(order(1036)), "confirm"), /A sale is already recorded for online order #1036\. Nothing was recorded again\./);
    assert.deepEqual([await count(), await stock()], before);
  });

  await check("a cart that no longer holds the order's items, or an order nobody read, is an ordinary sale", async () => {
    await command(sale(order(1033, rust)), "confirm");
    await command(sale({ ...order(1033), online_order_items: "" }), "confirm");
    await command(sale(order(7777)), "confirm");
    assert.equal((await links()).length, 1);
  });

  await check("sold at the counter: an online order's sale is left out, by size, and only as far back as asked", async () => {
    const sold = async (since: string) => (await one("select counter_sales_of($1,$2,$3) r", [A, [cap, rust], since])).r;
    assert.deepEqual(await sold("2020-01-01"), [{ product: cap, size: "M", colour: null, pieces: 6 }], "two while it was off, one plain and three not tied to an order");
    assert.deepEqual(await sold("2999-01-01"), []);
    assert.deepEqual((await one("select counter_sales_of($1,$2,$3) r", [B, [cap], "2020-01-01"])).r, [], "another business");
  });

  await check("the link stays when Shopify is disconnected, so connecting again does not ask for the sale twice", async () => {
    await q("select forget_channel($1)", [A]);
    assert.equal((await links()).length, 1);
    await command(sale(order(1030)), "confirm");
    assert.equal((await links()).length, 1, "with no shop connected nothing new is tied");
  });

  await check("a piece of that sale taken back on the returns screen is known from the order, which is how a parcel that came back counts as checked in", async () => {
    const taken = () => q("select l.id, l.quantity::float8 quantity, l.returned::float8 returned from online_order_sales o join sales_visit_lines l on l.visit_id = o.visit_id where o.external_order_id = $1", [gid(1036)]);
    const [line] = await taken(), before = await stock();
    assert.deepEqual([line.quantity, line.returned], [1, 0]);
    const { revision } = await one("select revision from sales_visits where id=$1", [first.id]);
    await one("select sales_visit_command($1,$2,$3,$4,$5,$6,'return',$7,$8,'{}',false) r", [A, group, user, first.id, revision, randomUUID(), first,
      { requestHash: hashPayload({ id: first.id, action: "return" }), outcome: "Refund", refundMethod: "UPI", reason: "Came back", lines: [{ id: line.id, quantity: 1, condition: "Unworn, tags on", disposition: "Back to sale", checked: true }] }]);
    assert.deepEqual((await taken()).map(one => [one.quantity, one.returned]), [[1, 1]]);
    assert.equal(await stock(), before + 1);
  });

  await check("pieces with a karigar: by whom and when due, and an order typed by hand is counted as not known", async () => {
    const job = (n: number, workspace: object) => q("insert into production_jobs(id,business_group_id,company_entity_id,status,stage,workspace) values ($1,$2,$3,'pending','karigar',$4)", [uuid(n), group, entity, workspace]);
    const out = (over: object) => ({ entity, worker: karigar, due: "2026-12-31", status: "active", inputs: [], outputs: [], ...over });
    const held = async () => (await one("select pieces_with_karigars($1,$2,$3) r", [A, group, [cap, rust]])).r;
    assert.deepEqual(await held(), { unsaid: 0, held: [] });
    await job(30, out({ outputs: [{ id: "o", productId: cap, quantity: 5, returned: 2, lost: 1 }] }));
    await job(31, out({ status: "completed", outputs: [{ id: "o", productId: cap, quantity: 9, returned: 9 }] }));
    const words = { instructions: { text: "", version: 1, attachmentIds: [] } };
    const plan = (n: number, document: object) => q("insert into production_orders(id,business_id,business_group_id,company_entity_id,document,revision,created_by) values ($1,$2,$3,$4,$5,1,$6)", [uuid(n), A, group, entity, document, user]);
    await plan(40, { status: "planned", items: [{ id: "i1", productId: rust, quantity: 4, ...words }, { id: "i2", productId: cap, quantity: 6, ...words }] });
    await job(32, out({ due: "", receiptWorkflowVersion: 2, inputs: [{ orderGroupId: "g", orderItemId: "i1" }], orderGroups: [{ id: "g", orderId: uuid(40) }] }));
    const answer = await held();
    assert.equal(answer.unsaid, 0);
    assert.deepEqual(answer.held.sort((a: any, b: any) => a.pieces - b.pieces), [
      { product: cap, pieces: 2, with: [{ entity, name: "Ramesh", due: "2026-12-31" }] },
      { product: rust, pieces: 4, with: [{ entity, name: "Ramesh", due: null }] }], "the cap on that order has nothing out yet, so it is only planned");
    for (const [product, making] of [[cap, 2], [rust, 4]] as const) assert.equal(Number((await one("select sold_out_facts($1,$2,$3) r", [A, group, product])).r.making), making, "the same count as sold out pieces");
    await plan(41, { status: "planned", items: [{ id: "i1", description: "Ten caps", quantity: 10, ...words }] });
    assert.equal((await held()).unsaid, 1);
    assert.deepEqual((await one("select pieces_with_karigars($1,$2,$3) r", [B, uuid(99), [cap]])).r, { unsaid: 0, held: [] });
  });

  await check("nobody but the server can read or write any of it", async () => {
    for (const role of ["anon", "authenticated"]) for (const sql of ["select 1 from public.online_order_sales", `select public.pieces_with_karigars('${A}','${group}','{}')`, `select public.counter_sales_of('${A}','{}',now())`]) {
      await db.query(`set role ${role}`);
      try { await refused(db.query(sql), /permission denied/); } finally { await db.query("reset role"); }
    }
    assert.equal((await one("select relrowsecurity r from pg_class where oid='public.online_order_sales'::regclass")).r, true);
  });
  console.log(`\n${passed} checks passed`);
} finally {
  await cluster.stop();
}

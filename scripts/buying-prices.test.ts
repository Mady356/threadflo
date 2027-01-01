// What the shop paid reaches only the owner, managers and the people who enter purchases: in what a phone is sent, and
// in what the database answers to a person's own sign-in.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { costsFor, seesBuyingPrices, shopRecordsFor } from "../lib/buying-prices";
import { mapOperationalQueryToLocalData } from "../lib/operational/map-query";

const MAY = ["owner", "admin", "manager", "purchase", "accounts"], MAY_NOT = ["staff", "sales", "production", "warehouse", "viewer", "", undefined, null];
// One bill: 3 pieces at 43.21, taxable 129.63, with GST 136.11.
const PAID = /43\.21|129\.63|136\.11/;
const line = { rate: 43.21, qty: 3 };
const shop = () => ({
  products: [{ id: "item", title: "Maroon Kurta", price: 75, metadata: { business_product_code: "EX-01", colour: "Maroon", last_purchase_rate: 43.21, last_purchase_date: "2026-12-26", size: "L" } }],
  inventoryUnits: [{ id: "piece", product_id: "item", quantity: 1, status: "in_stock", cost_price: 43.21, selling_price: 75, metadata: { unit: "pcs", pieceColour: "Maroon", purchaseId: "bill", materialCostTotal: 43.21, parts: [{ allocatedCostTotal: 136.11, unit: "pcs" }] } }],
  purchases: [{ id: "bill", supplier_id: "mill", company_entity_id: "branch", invoice_number: "INV-1", invoice_date: "2026-12-26", status: "confirmed", subtotal: 129.63, tax_total: 6.48, total: 136.11, hsn_summary: { 620442: 129.63 }, raw_ocr_payload: { voucher_document: { lines: [line] } }, normalized_payload: { lines: [line] }, a_price_added_later: 43.21 }],
  purchaseLines: [{ id: "line", purchase_entry_id: "bill", product_id: "item", quantity: 3, unit: "pcs", hsn_code: "620442", gst_rate: 5, rate: 43.21, line_total: 129.63, tax_amount: 6.48, metadata: { rate: 43.21 } }],
  purchaseReturns: [{ id: "return", purchase_entry_id: "bill", quantity: 1, reason: "Damaged", total_amount: 43.21, tax_snapshot: { taxable: 43.21 }, metadata: { rate: 43.21 } }],
  jobIssueSlips: [{ id: "slip", job_id: "job", workspace_lines: [{ name: "Maroon Kurta", quantity: 1, cost_price: 43.21 }] }],
  saleEntries: [{ id: "sale", total: 78.75 }], saleLines: [{ id: "sold", selling_price: 75 }],
  accounting: [
    ...["purchase_entry", "purchase_return", "purchase_payment", "purchase_amount_adjustment", "inventory_movement", "godown_transfer", "finished_goods_tag", "anything_else"].map((related_entity_type) => ({ id: related_entity_type, related_entity_type, amount: 136.11, gst_fields: { gross: 129.63 } })),
    ...["sale_entry", "sales_return", "sales_order_advance", "production_job", "job_receive_record"].map((related_entity_type) => ({ id: related_entity_type, related_entity_type, amount: 78.75 })),
  ],
});

test("who sees buying prices", () => {
  for (const role of MAY) assert.equal(seesBuyingPrices(role), true, role);
  for (const role of MAY_NOT) assert.equal(seesBuyingPrices(role), false, String(role));
});

test("the people who buy are sent the shop's records exactly as they are", () => {
  for (const role of MAY) { const raw = shop(); assert.equal(shopRecordsFor(role, raw), raw); assert.equal(costsFor(role, raw), raw); }
});

test("everyone else is sent the same records without what was paid", () => {
  for (const role of MAY_NOT) {
    const raw = shop(), before = JSON.stringify(raw), sent = shopRecordsFor(role, raw), phone = JSON.stringify(mapOperationalQueryToLocalData(sent));
    assert.doesNotMatch(phone, PAID, String(role));
    assert.equal(JSON.stringify(raw), before, "the records themselves are not changed");
    // Still the same rows in the same shape, with everything a sale or a karigar job needs.
    for (const [name, rows] of Object.entries(raw)) if (name !== "accounting") assert.equal(sent[name as keyof typeof sent].length, rows.length, name);
    assert.deepEqual(Object.keys(sent.purchases[0]), Object.keys(raw.purchases[0]));
    assert.equal(sent.purchases[0].invoice_number, "INV-1");
    assert.equal(sent.purchases[0].total, null);
    assert.equal(sent.purchases[0].a_price_added_later, null, "a price column added later stays out until someone names it");
    assert.deepEqual(sent.purchaseLines[0], { ...raw.purchaseLines[0], rate: null, line_total: null, tax_amount: null, metadata: {} });
    assert.equal(sent.inventoryUnits[0].selling_price, 75);
    assert.deepEqual(sent.inventoryUnits[0].metadata, { unit: "pcs", pieceColour: "Maroon", purchaseId: "bill", parts: [{ unit: "pcs" }] } as never);
    assert.deepEqual(sent.products[0].metadata, { business_product_code: "EX-01", colour: "Maroon", last_purchase_date: "2026-12-26", size: "L" } as never);
    assert.deepEqual(sent.saleEntries, raw.saleEntries);
    assert.deepEqual(sent.accounting.map((row) => row.id), ["sale_entry", "sales_return", "sales_order_advance", "production_job", "job_receive_record"]);
  }
});

test("a karigar job, its pieces and its items carry no cost for Production staff", () => {
  const made = new Date("2026-12-26T06:00:00Z");
  const job = { job: { id: "job", worker: "karigar", rate: { rate: 200, status: "agreed" }, costSummary: { materials: 43.21, jobWork: 200, total: 243.21 } }, stocks: [{ id: "piece", quantity: 1, cost_price: 43.21, metadata: { unit: "pcs", jobWorkCostTotal: 200 } }], products: [{ id: "item", metadata: { last_purchase_rate: 43.21, business_product_code: "EX-01" } }], made, none: null };
  assert.deepEqual(costsFor("production", job), { job: { id: "job", worker: "karigar", rate: { rate: 200, status: "agreed" } }, stocks: [{ id: "piece", quantity: 1, metadata: { unit: "pcs" } }], products: [{ id: "item", metadata: { business_product_code: "EX-01" } }], made, none: null });
  assert.equal(costsFor("manager", job), job);
  assert.equal(costsFor("production", undefined), undefined);
});

test("the database gives the same answer to a person's own sign-in", async () => {
  const closed = ["purchase_entries", "purchase_line_items", "purchase_returns", "inventory_units", "products", "operational_idempotency_keys", "operational_mutation_log", "raw_data_events", "demo_operational_snapshots", "print_jobs", "sync_jobs"];
  const db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls; create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.person', true), '')::uuid $$;
    grant usage on schema auth to public; grant execute on function auth.uid() to public;
    create table public.user_profiles(user_id uuid unique, role text); alter table public.user_profiles enable row level security;
    ${[...closed, "accounting_transactions", "sale_entries"].map((name) => `create table public.${name}(id int, related_entity_type text); alter table public.${name} enable row level security;
      create policy member on public.${name} for select to authenticated using (true); grant select on public.${name} to anon, authenticated, service_role; insert into public.${name} values (1, 'purchase_entry'), (2, 'sale_entry');`).join("\n")}`);
  const sql = readFileSync("supabase/migrations/20261226130000_buying_prices_by_role.sql", "utf8");
  await db.exec(sql); await db.exec(sql);
  const people = new Map([...MAY, "sales", "production", "warehouse"].map((role, index) => [role, `00000000-0000-4000-8000-00000000000${index}`]));
  for (const [role, id] of people) await db.query("insert into public.user_profiles values ($1, $2)", [id, role]);
  const reads = async (as: string, user: string, table: string) => {
    await db.exec(`begin; set local role ${as}; set local test.person = '${user}';`);
    try { return (await db.query<{ id: number }>(`select id from public.${table} order by id`)).rows.map((row) => row.id); } finally { await db.exec("rollback"); }
  };
  for (const [role, id] of people) {
    const all = MAY.includes(role);
    for (const table of closed) assert.deepEqual(await reads("authenticated", id, table), all ? [1, 2] : [], `${role} reading ${table}`);
    assert.deepEqual(await reads("authenticated", id, "accounting_transactions"), all ? [1, 2] : [2], `${role} reading the accounts`);
    assert.deepEqual(await reads("authenticated", id, "sale_entries"), [1, 2], `${role} reading sales`);
  }
  assert.deepEqual(await reads("authenticated", "00000000-0000-4000-8000-0000000000ff", "purchase_entries"), [], "someone in no business");
  assert.deepEqual(await reads("service_role", "", "purchase_entries"), [1, 2], "the app's own server still reads everything");
  await assert.rejects(db.exec("begin; set local role anon; select public.sees_buying_prices();"), /permission denied/);
  await db.exec("rollback");
  await db.close();
});

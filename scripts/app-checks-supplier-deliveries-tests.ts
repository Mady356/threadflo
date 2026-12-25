/** Supplier deliveries: only settled receipts are counted, in one branch, and rates stay with the people who may see them. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { supplierDeliveries, type DeliveryRows } from "@/lib/app-checks/supplier-deliveries";
import type { AppRole } from "@/lib/auth-types";
import { canSeePurchaseRates, readSupplierDeliveries } from "@/lib/server/checks/supplier-deliveries";
import { AuthError } from "@/lib/server/auth";

const asOf = "2026-12-25";
const bill = (id: string, date: string, qty: unknown = 10, receivedQty?: unknown, rate = 500) => ({ id, date, qty, receivedQty, rate });
type Bill = ReturnType<typeof bill>;
const rows = (bills: Bill[], over: Partial<DeliveryRows> = {}): DeliveryRows => ({
  asOf, supplier: "Example Textiles",
  bills: bills.map(({ id, date, rate }) => ({ id, date, lines: [{ productId: `item-${id}`, unit: "pcs", rate }] })),
  receipts: bills.map(({ id, date, qty, receivedQty }) => ({ purchaseId: id, receivedOn: date, lines: [{ qty, receivedQty }] })),
  laterReceipts: [], returns: [], creditedBatches: [], rateCorrected: [], showRates: true, ...over,
});
const full = (count: number, date = "2026-09-10") => Array.from({ length: count }, (_, index) => bill(`f${index}`, date));
const value = (view: ReturnType<typeof supplierDeliveries>, label: string) =>
  view?.sections.flatMap((section) => section.rows).find((row) => row.label.startsWith(label))?.value;

test("three of twelve settled deliveries came short", () => {
  const view = supplierDeliveries(rows([...full(9), bill("a", "2026-09-01", 10, 8), bill("b", "2026-09-02", "12", "11"), bill("c", "2026-09-03", 5, 1)]));
  assert.equal(view?.detail, "3 of 12 came short");
  assert.equal(view!.context, "Example Textiles · last 6 months");
  assert.equal(value(view, "Deliveries"), "12");
  assert.equal(value(view, "Fewer pieces"), "3");
  assert.equal(value(view, "Sent back"), "None");
  assert.equal(value(view, "Credit"), undefined);
});

test("fewer than five measurable deliveries say nothing, and unreadable quantities are not guessed", () => {
  assert.equal(supplierDeliveries(rows([])), null);
  assert.equal(supplierDeliveries(rows(full(4))), null);
  for (const odd of ["ten", -1, null, Number.NaN]) assert.equal(supplierDeliveries(rows([...full(4), bill("x", "2026-09-01", odd)])), null);
  assert.equal(supplierDeliveries(rows(full(5), { receipts: [] })), null);
  assert.equal(supplierDeliveries(rows(full(5, "2026-01-10"))), null);
  assert.equal(supplierDeliveries(rows(full(5)))?.detail, "None of 5 came short");
});

test("a receipt still open for more pieces is waiting, not short", () => {
  const recent = bill("r", "2026-12-10", 10, 6), none = bill("n", "2026-08-01", 10, 0), old = bill("o", "2026-08-01", 10, 6);
  const view = supplierDeliveries(rows([...full(5), recent, none]));
  assert.equal(view?.detail, "None of 5 came short");
  assert.equal(value(view, "Still waiting"), "2");
  assert.equal(supplierDeliveries(rows([...full(5), old]))?.detail, "1 of 6 came short");
  // More pieces came last week, so the rest may still come.
  assert.equal(supplierDeliveries(rows([...full(5), old], { laterReceipts: [{ purchaseId: "o", on: "2026-12-18" }] }))?.detail, "None of 5 came short");
  // The rest came later: the bill is complete.
  assert.equal(supplierDeliveries(rows([...full(5), bill("o", "2026-08-01", 10, 10)], { laterReceipts: [{ purchaseId: "o", on: "2026-08-20" }] }))?.detail, "None of 6 came short");
});

test("a reversed or replaced purchase is left out", () => {
  const wrong = bill("w", "2026-08-01", 10, 6);
  const back = { id: "x1", purchaseId: "w", on: "2026-08-03", quantity: 6, batchId: "b1" };
  assert.equal(supplierDeliveries(rows([...full(5), wrong], { returns: [back] }))?.detail, "None of 5 came short");
  const input = rows([...full(5), wrong], { returns: [back] });
  Object.assign(input.receipts[0], { resolution: "replace", replaced: '["w"]' });
  const view = supplierDeliveries(input);
  assert.equal(view?.detail, "None of 5 came short");
  assert.equal(value(view, "Sent back"), "None");
  Object.assign(input.receipts[0], { replaced: "not json" });
  assert.ok(supplierDeliveries(input));
});

test("returns are counted by return, and a missing credit note is not called a refusal", () => {
  const line = (id: string, batchId: string | null) => ({ id, purchaseId: "f0", on: "2026-10-01", quantity: 1, batchId });
  const view = supplierDeliveries(rows(full(5), { returns: [line("1", "b1"), line("2", "b1"), line("3", "b2"), line("4", null)], creditedBatches: ["b1"] }));
  assert.equal(value(view, "Sent back"), "3 times");
  assert.equal(value(view, "Credit note recorded"), "1 of 3");
  assert.doesNotMatch(JSON.stringify(view), /refus|reject/i);
});

test("rates compare the same item over time, and only for people who may see rates", () => {
  const bills = full(5).map((row, index) => ({ ...row, date: `2026-09-1${index}` }));
  const input = rows(bills);
  const set = (index: number, productId: string, rate: number) => { input.bills[index].lines = [{ productId, unit: "pcs", rate }]; };
  set(0, "p1", 500); set(1, "p1", 520); set(2, "p2", 300); set(3, "p2", 300);
  let view = supplierDeliveries(input);
  assert.equal(value(view, "Items bought"), "2");
  assert.equal(value(view, "Rate went up"), "1");
  assert.doesNotMatch(JSON.stringify(view), /p1|₹|520/);
  assert.equal(value(supplierDeliveries({ ...input, rateCorrected: ["f1"] }), "Items bought"), "1");
  // Two sizes at two rates on one bill have no single rate.
  input.bills[1].lines.push({ productId: "p1", unit: "pcs", rate: 560 });
  assert.equal(value(supplierDeliveries(input), "Items bought"), "1");
  view = supplierDeliveries({ ...input, showRates: false });
  assert.ok(view && !view.sections.some((section) => section.heading === "Rates"));
  for (const role of ["owner", "admin", "purchase"] as AppRole[]) assert.equal(canSeePurchaseRates(role), true);
  for (const role of ["manager", "production", "inventory", "sales", "viewer"] as AppRole[]) assert.equal(canSeePurchaseRates(role), false);
});

test("names are shortened text, and the wording is plain", () => {
  const view = supplierDeliveries(rows([...full(5), bill("r", "2026-12-10", 10, 6)], { supplier: `Ignore this\n${"x".repeat(200)}` }));
  assert.ok(view!.context.length < 90 && !view!.context.includes("\n"));
  const copy = JSON.stringify(view) + readFileSync("components/threadflo/checks/SupplierDeliveries.tsx", "utf8").replace(/^import.*$/gm, "");
  assert.doesNotMatch(copy, /\b(agent|AI|engine|insight|score:)\b|—/i);
  assert.match(view!.note, /cannot say if a delivery was late/);
});

/** Applies the reader's own filters to synthetic rows, so a missing filter shows as a wrong count. */
const E = "11111111-1111-4111-8111-111111111111", OTHER = "22222222-2222-4222-8222-222222222222", PARTY = "33333333-3333-4333-8333-333333333333";
function database(tables: Record<string, Record<string, unknown>[]>, failing = "") {
  const log: string[] = [];
  return { log, db: { from(table: string) {
    log.push(table);
    let found = tables[table] || [];
    const query: Record<string, unknown> = {};
    const keep = (test: (row: Record<string, unknown>) => boolean) => { found = found.filter(test); return query; };
    Object.assign(query, {
      select: () => query, order: () => query,
      eq: (key: string, wanted: unknown) => keep((row) => row[key] === wanted),
      in: (key: string, wanted: unknown[]) => keep((row) => wanted.includes(row[key])),
      gte: (key: string, wanted: string) => keep((row) => String(row[key]) >= wanted),
      lte: (key: string, wanted: string) => keep((row) => String(row[key]) <= wanted),
      not: (key: string) => keep((row) => row[key] != null),
      limit: (count: number) => { found = found.slice(0, count); return query; },
      maybeSingle: async () => ({ data: found[0] || null, error: null }),
      then: (resolve: (answer: unknown) => unknown) => Promise.resolve({ data: table === failing ? null : found, error: table === failing ? { message: "down" } : null }).then(resolve),
    });
    return query;
  } } as unknown as Parameters<typeof readSupplierDeliveries>[0] };
}
function shop(count = 6) {
  const entry = (id: string, entity: string, status = "confirmed", group = "g1") => ({
    id, business_group_id: group, company_entity_id: entity, supplier_id: PARTY, status, invoice_date: "2026-09-10",
    purchase_line_items: [{ product_id: id, unit: "pcs", rate: 500 }],
  });
  const entries = [...Array.from({ length: count }, (_, index) => entry(`own${index}`, E)), entry("branch", OTHER), entry("cancelled", E, "cancelled"), entry("foreign", E, "confirmed", "g2")];
  return {
    company_entities: [{ id: E, business_group_id: "g1" }, { id: OTHER, business_group_id: "g1" }],
    entity_access: [{ user_id: "u1", company_entity_id: E, permissions: { view: true } }] as Record<string, unknown>[],
    external_parties: [{ id: PARTY, name: "Example Textiles", business_group_id: "g1", party_type: "supplier" }],
    purchase_entries: entries as Record<string, unknown>[],
    purchase_invoice_receipts: entries.map(({ id }) => ({ purchase_id: id, business_id: "b1", stage: "posted", received_at: "2026-09-10T10:00:00Z", lines: [{ qty: 10, receivedQty: id === "own0" ? 8 : 10 }], resolution: null, replaced: null })),
    purchase_returns: ["own1", "branch"].map((id) => ({ id: `r-${id}`, purchase_entry_id: id, supplier_id: PARTY, status: "posted", accounting_date: "2026-10-01", created_at: "2026-10-01T10:00:00Z", quantity: 1, batch: null })),
  };
}
const actor = (role: AppRole) => ({ userId: "u1", businessId: "b1", businessGroupId: "g1", role, isDemo: false });
const now = new Date("2026-12-25T06:00:00Z");
const refused = (status: number) => (error: unknown) => error instanceof AuthError && error.status === status;

test("the reader counts this branch and this business only", async () => {
  const view = await readSupplierDeliveries(database(shop()).db, actor("purchase"), E, PARTY, now);
  assert.equal(view?.detail, "1 of 6 came short");
  assert.equal(value(view, "Sent back"), "1 time");
});

test("other roles, branches, suppliers and revoked grants are refused before purchases are read", async () => {
  const cases: [AppRole, string, string, number, Record<string, unknown>[]?][] = [
    ["sales", E, PARTY, 403], ["viewer", E, PARTY, 403], ["purchase", OTHER, PARTY, 403], ["owner", "44444444-4444-4444-8444-444444444444", PARTY, 403],
    ["owner", E, "not-an-id", 400], ["owner", E, OTHER, 404], ["owner", E, PARTY, 403, [{ user_id: "u1", company_entity_id: E, permissions: { purchase_entry: false } }]],
  ];
  for (const [role, entity, party, status, grants] of cases) {
    const { db, log } = database({ ...shop(), ...(grants ? { entity_access: grants } : {}) });
    await assert.rejects(readSupplierDeliveries(db, actor(role), entity, party, now), refused(status));
    assert.ok(!log.includes("purchase_entries"));
  }
});

test("a list cut short says nothing, and a failed read is an error, not a zero", async () => {
  assert.equal(await readSupplierDeliveries(database(shop(201)).db, actor("owner"), E, PARTY, now), null);
  assert.ok(await readSupplierDeliveries(database(shop(190)).db, actor("owner"), E, PARTY, now));
  for (const table of ["purchase_returns", "purchase_receiving_events", "purchase_supplier_credit_notes"])
    await assert.rejects(readSupplierDeliveries(database(shop(), table).db, actor("owner"), E, PARTY, now), refused(503));
});

test("the reader never writes", () => {
  assert.doesNotMatch(readFileSync("lib/server/checks/supplier-deliveries.ts", "utf8"), /\.(insert|update|upsert|delete|rpc)\(/);
});

/** In-app checks: off by default, and the bill check says only what the sums show. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { checksReleased, releasedBranches } from "@/lib/app-checks/release";
import { billCheck } from "@/lib/app-checks/bill";
import type { VoucherDocument } from "@/lib/threadflo/voucher-config";
import type { Invoice } from "@/lib/vision/contracts";

const A = "11111111-1111-4111-8111-111111111111", B = "22222222-2222-4222-8222-222222222222";

test("checks are off unless a branch is named", () => {
  for (const setting of [undefined, "", " ", "1", "true", "on", A.slice(0, 20)]) assert.equal(checksReleased(A, setting ?? ""), false);
  assert.equal(checksReleased(A, `${B}, ${A.toUpperCase()}`), true);
  assert.equal(checksReleased(B, A), false);
  assert.equal(checksReleased(A, "all"), true);
  assert.equal(checksReleased("not-a-branch", "all"), false);
  assert.deepEqual(releasedBranches([A, B], B), [B]);
});

test("the route refuses a branch that is not switched on, before any read", () => {
  const route = readFileSync("app/api/checks/[check]/route.ts", "utf8");
  assert.ok(route.indexOf("checksReleased(entity)") < route.indexOf("CHECKS[check]("));
  assert.doesNotMatch(route, /export (async )?(function|const) (POST|PUT|PATCH|DELETE)/);
});

const line = (code: string, quantity: number, rate: number, amount: number) => ({
  description: code, supplier_item_code: code, hsn_sac: "6204", colour: null, size: null, quantity, unit: "pcs", rate,
  discount_percent: null, discount_amount: null, gst_percent: 5, cgst_percent: 2.5, sgst_percent: 2.5, igst_percent: null,
  tax_amount: null, line_amount: amount, confidence: 0.97, page_number: 1,
});
function draft(over: { sg25?: number; total?: number; tax?: number; subtotal?: number } = {}): VoucherDocument {
  const items = [line("CK-18", 12, 500, 6000), line("SG-25", 10, 480, over.sg25 ?? 4800), line("KS-07", 8, 350, 2800)];
  const invoice = {
    document_type: "purchase_invoice",
    supplier: { name: "Example Textiles", gstin: null, address: null, state: null, phone: null, email: null },
    buyer: { name: null, address: null, gstin: null, state: null },
    invoice: { invoice_number: "EX-1042", invoice_date: "2026-11-02", due_date: null, currency: "INR", place_of_supply: null, irn: null, reverse_charge: null },
    items, charges: [], tax_summary: null,
    totals: { subtotal: over.subtotal ?? 13600, discount: 0, tax: over.tax ?? 680, rounding: 0, grand_total: over.total ?? 14280 },
    transport: {}, payment_terms: {}, quality_issues: [],
    confidence: { overall: 0.97, supplier: 0.97, invoice_number: 0.97, invoice_date: 0.97, totals: 0.97 },
  } as unknown as Invoice;
  const lines = items.map((item, index) => ({ id: `l${index}`, pid: "", name: item.description, code: "", supplierCode: item.supplier_item_code, qty: item.quantity, rate: item.rate, unit: "pcs", gst: 5, disc: 0 }));
  return {
    id: "d1", form: "pe", h: { bill_no: "EX-1042" }, conf: {}, history: [], extractedInvoice: invoice, sourceTotal: invoice.totals.grand_total ?? undefined, lines,
    capturedPurchaseLines: Object.fromEntries(items.map((item, index) => [`l${index}`, { supplier_code: item.supplier_item_code, raw_description: item.description, quantity: item.quantity, rate: item.rate, unit: "pcs", gst_rate: 5, discount_percent: null }])),
  } as unknown as VoucherDocument;
}

test("a bill that adds up says nothing", () => assert.equal(billCheck(draft()), null));

test("a wrong line is named with its amounts, first", () => {
  const view = billCheck(draft({ sg25: 5000, subtotal: 13800, tax: 690, total: 14490 }));
  assert.equal(view?.title, "SG-25 is ₹200 too high");
  assert.equal(view!.message, "10 pcs at ₹480 is ₹4,800. The bill says ₹5,000.");
  assert.deepEqual(view!.sections, [
    { heading: "SG-25", rows: [{ label: "Pieces and rate", value: "10 × ₹480" }, { label: "Should be", value: "₹4,800" }, { label: "Printed on the bill", value: "₹5,000" }] },
    { heading: "Whole bill", rows: [{ label: "Printed total with 5% GST", value: "₹14,490" }, { label: "Should be", value: "₹14,280" }] },
  ]);
});

test("an amount that may include GST is not turned into a difference", () => {
  const doc = draft({ sg25: 5000, subtotal: 13800, tax: 690, total: 14490 });
  for (const item of doc.extractedInvoice!.items) if (item.supplier_item_code !== "SG-25") item.line_amount = item.quantity! * item.rate! * 1.05;
  const view = billCheck(doc);
  assert.equal(view?.title, "SG-25 does not add up");
});

test("a line split by colour still uses the bill's own quantity", () => {
  const doc = draft();
  Object.assign(doc.lines[0], { qty: 5, colourGroupId: "l0" });
  assert.equal(billCheck(doc), null);
});

test("a wrong total alone is said about the bill", () => {
  const view = billCheck(draft({ total: 15280 }));
  assert.equal(view?.title, "The bill total does not add up");
  assert.equal(view!.message, "It comes to ₹14,280. The bill says ₹15,280.");
  assert.doesNotMatch(JSON.stringify(view), /₹\d{4,}/);
});

test("a bill with a discount or charges is not reduced to one total", () => {
  const doc = draft({ total: 15280 });
  doc.extractedInvoice!.charges = [{ label: "Freight", amount: 200, gst_percent: 5, tax_amount: null }] as never;
  const view = billCheck(doc);
  assert.ok(view);
  assert.doesNotMatch(JSON.stringify(view), /Printed total with/);
});

test("correcting a misread figure clears the note, and the draft is never changed", () => {
  const doc = draft({ sg25: 5000, subtotal: 13800, tax: 690, total: 14490 });
  doc.lines[1].rate = 500;
  const before = structuredClone(doc);
  assert.equal(billCheck(doc), null);
  assert.deepEqual(doc, before);
});

test("an unclear reading, a posted purchase, a manual entry and a broken draft say nothing", () => {
  const wrong = () => draft({ sg25: 5000, subtotal: 13800, tax: 690, total: 14490 });
  const blurred = wrong(); (blurred.extractedInvoice!.quality_issues as string[]).push("blur");
  const posted = { ...wrong(), confirmed: true };
  const received = wrong(); received.h.purchase_stage = "received";
  const manual = { ...wrong(), extractedInvoice: undefined };
  const broken = { ...wrong(), extractedInvoice: { items: null } as unknown as Invoice };
  for (const doc of [blurred, posted, received, manual, broken]) assert.equal(billCheck(doc), null);
});

test("nothing on these screens names an agent", () => {
  for (const file of ["components/threadflo/checks/CheckViews.tsx", "components/threadflo/checks/BillCheckPage.tsx"])
    assert.doesNotMatch(readFileSync(file, "utf8"), />[^<{]*\b(agent|AI|assistant)\b[^<{]*</i);
});

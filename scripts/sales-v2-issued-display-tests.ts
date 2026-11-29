import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  orderInvoiceDocumentValues,
  issuedReceiptEvents,
  issuedInvoiceNote,
  originalIssuePayment,
  verifiedOrderFunding,
  issuedQuantityText,
  issuedProductCount,
  originalIssueCredit,
  fullCreditFollowup,
  issuedOrderDelivery,
  issuedCorrection,
  issuedOrderAdvanceRemaining,
} from "../lib/threadflo/sales-issued-display";
import { salesVisitShareAdapter } from "../lib/share/adapters/sales-visit";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url),
  { invoice, correctedInvoice } = require("./fixtures/sales-issued.cjs");
const { issuedOrder } = require("./fixtures/sales-issued-order.cjs");
const partial = issuedOrder("first"),
  originalPartial = structuredClone(partial);
const sameProduct = partial.record.document.document.lines[0];
assert.equal(
  issuedProductCount([
    sameProduct,
    {
      ...sameProduct,
      id: "different-rate",
      rate: 123,
      disc: 5,
      handover: "Collect later",
    },
  ]),
  1,
);
assert.equal(
  issuedProductCount([
    sameProduct,
    { ...sameProduct, id: "other-product", pid: "actual-other-product" },
  ]),
  2,
);
assert.equal(
  issuedProductCount([
    { ...sameProduct, pid: "", id: "custom-a" },
    { ...sameProduct, pid: "", id: "custom-b" },
  ]),
  2,
);
assert.equal(
  issuedOrderAdvanceRemaining(
    partial.record,
    partial.page,
    partial.advancePage,
    partial.page,
    partial.advancePage,
  ),
  1000,
);
for (const mutate of [
  (p: typeof partial) => {
    p.advancePage.order.customer = {
      ...p.advancePage.order.customer,
      id: "75000000-0000-4000-8000-000000099999",
    };
  },
  (p: typeof partial) => {
    p.advancePage.events[1].amount = 2001;
  },
  (p: typeof partial) => {
    p.advancePage.next = 40;
  },
  (p: typeof partial) => {
    p.page.next = 40;
  },
  (p: typeof partial) => {
    p.advancePage.remaining = 1001;
  },
]) {
  const candidate = structuredClone(originalPartial);
  mutate(candidate);
  assert.throws(() =>
    issuedOrderAdvanceRemaining(
      candidate.record,
      candidate.page,
      candidate.advancePage,
      candidate.page,
      candidate.advancePage,
    ),
  );
}
const changedInvoice = structuredClone(partial.page);
changedInvoice.snapshot = "d".repeat(32);
assert.throws(() =>
  issuedOrderAdvanceRemaining(
    partial.record,
    partial.page,
    partial.advancePage,
    changedInvoice,
    partial.advancePage,
  ),
);
const changedAdvance = structuredClone(partial.advancePage);
changedAdvance.snapshot = "d".repeat(32);
assert.throws(() =>
  issuedOrderAdvanceRemaining(
    partial.record,
    partial.page,
    partial.advancePage,
    partial.page,
    changedAdvance,
  ),
);
assert.deepEqual(
  partial,
  originalPartial,
  "Advance display never changes original invoice or order source",
);
const many = structuredClone(partial.advancePage);
many.events = [
  ...Array.from({ length: 44 }, (_, index) => ({
    ...many.events[0],
    id: `75000000-0000-4000-8000-${String(90000 + index).padStart(12, "0")}`,
    amount: index === 43 ? 2957 : 1,
    recordedAt: `2026-11-20T10:00:${String(index).padStart(2, "0")}Z`,
    remainingAfter: index === 43 ? 3000 : index + 1,
  })),
  many.events[1],
];
const firstAdvancePage = {
  ...many,
  events: many.events.slice(0, 40),
  next: 40,
};
assert.equal(
  issuedOrderAdvanceRemaining(
    partial.record,
    partial.page,
    many,
    partial.page,
    firstAdvancePage,
  ),
  1000,
  "A complete45-event ledger is validated as bounded40/5pages, not rejected or truncated",
);
const duplicateLedger = structuredClone(many);
duplicateLedger.events[40].id = duplicateLedger.events[0].id;
assert.throws(
  () =>
    issuedOrderAdvanceRemaining(
      partial.record,
      partial.page,
      duplicateLedger,
      partial.page,
      firstAdvancePage,
    ),
  /changed|verified|ledger/,
);
for (const mode of ["combined", "first", "last"]) {
  const { record, page } = issuedOrder(mode),
    before = structuredClone(record),
    funding = verifiedOrderFunding(record, page);
  if (mode === "combined") {
    assert.equal(orderInvoiceDocumentValues(record, page), null, "An unlinked payment retains the full invoice record");
    const posted = issuedOrder(mode, { originalReceipt: true }).record;
    assert.deepEqual(orderInvoiceDocumentValues(posted, page)?.itemRows, [
      { label: "Ready-made · 3 pcs", amount: 2730 },
      { label: "Custom · 2 pcs", amount: 8000 },
    ]);
    const legacy = structuredClone(posted);
    legacy.document.document.lines[0].qty = String(legacy.document.document.lines[0].qty);
    assert.deepEqual(orderInvoiceDocumentValues(legacy, page), orderInvoiceDocumentValues(posted, page));
    legacy.document.document.lines[0].qty = true;
    assert.equal(orderInvoiceDocumentValues(legacy, page), null);
    const unresolved = structuredClone(posted);
    unresolved.document.document.lines[0].sourceSalesOrderLineId = "missing";
    assert.equal(orderInvoiceDocumentValues(unresolved, page), null);
  }
  assert(funding);
  assert.equal(funding!.advance, page.invoices.at(-1).invoiceAdvance);
  assert.equal(funding!.settled, record.total);
  assert.deepEqual(record, before);
  assert.equal(
    issuedOrderDelivery(record, page),
    mode === "combined"
      ? "deliver together"
      : mode === "first"
        ? "first partial"
        : "last partial",
  );
  assert.equal(
    issuedOrderDelivery(record, { ...page, next: 40 }),
    "partial delivery",
    "Incomplete history cannot imply first/last",
  );
  record.receipts[1].amount++;
  assert.equal(
    verifiedOrderFunding(record, page),
    null,
    "An extra allocated rupee cannot be masked as new cash",
  );
}
const source = invoice(2),
  original = structuredClone(source),
  events = issuedReceiptEvents(source);
assert.equal(issuedQuantityText(source), "40 pcs");
const units = invoice();
units.document.document.lines[0].unit = "metres";
units.document.document.lines[0].qty = 2.5;
units.document.document.lines[1].unit = "KGS";
units.document.document.lines[1].qty = 1.5;
assert.equal(issuedQuantityText(units), "2.5 m · 1.5 kg");
units.document.document.lines[0].unit = "";
assert.equal(issuedQuantityText(units), "2 invoice lines");
assert.equal(
  originalIssueCredit(source),
  20000,
  "Later collection cannot rewrite original credit",
);
assert.equal(
  originalIssueCredit(issuedOrder("combined").record),
  null,
  "Prior advance must not become invented credit liability",
);
assert.deepEqual(
  events.map((e) => e.document?.reference),
  ["RC-8202", "RC-8201", "RC-8198"],
);
assert.equal(events[2].amount, 12000);
assert.equal(events[2].rows.length, 2);
assert.equal(
  originalIssuePayment(source),
  12000,
  "Current paid32000 must not replace actual12000 received at issue",
);
assert.equal(
  issuedInvoiceNote(source),
  "3 payment records · invoice unchanged",
);
assert.equal(
  issuedInvoiceNote(invoice(0, true)),
  "Full-credit invoice · no payment on issue",
);
assert.equal(
  issuedInvoiceNote(invoice(1, true)),
  "Full-credit origin · 1 later receipt",
);
assert.equal(fullCreditFollowup(invoice(1, true))?.reference, "RC-8203");
for (const stage of [0, 1, 2]) {
  const corrected = correctedInvoice(stage),
    unchanged = invoice(stage);
  assert.deepEqual(
    corrected.document.document,
    unchanged.document.document,
    "A linked adjustment must not rewrite the original invoice or tax snapshot",
  );
  assert.equal(issuedCorrection(corrected)?.reference, "ADJ-0312");
  assert.equal(
    issuedInvoiceNote(corrected),
    stage === 0
      ? "ADJ-0312 · ₹100 price correction"
      : stage === 1
        ? "ADJ-0312 ₹100 · 2 receipts · invoice unchanged"
        : "3 receipts · ADJ-0312 ₹100 · invoice unchanged",
  );
  if (stage === 2) {
    assert.equal(issuedReceiptEvents(corrected)[0].amount, 11900);
    assert.equal(corrected.paid, 31900);
    assert.equal(corrected.balance_due, 0);
  }
}
const invalidCorrection = correctedInvoice();
invalidCorrection.amountCorrections[0].reference = "";
assert.equal(
  issuedCorrection(invalidCorrection),
  null,
  "No invented ADJ number",
);
assert.equal(
  issuedInvoiceNote(invalidCorrection),
  "Invoice issued · customer linked",
);
assert.equal(
  fullCreditFollowup(invoice()),
  null,
  "Positive issue receipt is not full credit",
);
assert.equal(
  fullCreditFollowup(invoice(2)),
  null,
  "Multiple receipts retain normal collection access",
);
const fullLegacy = invoice(1, true);
fullLegacy.collections = [];
assert.equal(
  fullCreditFollowup(fullLegacy),
  null,
  "Missing receipt source must not imply a receipt document",
);
const bad = invoice();
bad.collections[0].snapshot.methods[0].amount = 9000;
assert.equal(issuedReceiptEvents(bad)[0].document, undefined);
const wrong = invoice();
wrong.collections[0].snapshot.invoice = "DIFFERENT-SI";
assert.equal(issuedReceiptEvents(wrong)[0].document, undefined);
const legacy = invoice();
legacy.collections = [];
assert.equal(issuedReceiptEvents(legacy)[0].document, undefined);
assert.equal(originalIssuePayment(legacy), 12000);
legacy.document.payments = [{ mode: "Cash", amount: 33000 }];
assert.equal(
  originalIssuePayment(legacy),
  null,
  "Unknown historical cash change cannot become invented net money",
);
const saved = invoice();
delete saved.invoice_number;
assert.equal(salesVisitShareAdapter(saved).title, "Share sale");
assert.equal(salesVisitShareAdapter(saved).subtitle?.[0], "SI-2056");
assert.equal(issuedReceiptEvents(saved)[0].document?.reference, "RC-8198");
delete saved.document.document.h.issued_invoice_number;
const adapter = salesVisitShareAdapter(saved);
assert.equal(adapter.subtitle?.[0], "Invoice");
assert(!JSON.stringify(adapter).includes("SAL-"));
assert.deepEqual(
  source,
  original,
  "Read-only display must not mutate persisted sources",
);
// Source contract for the exact native Retail-only instance: a Wholesale
// recovery must fall through to the channel-aware actual-product caption.
assert.match(
  readFileSync(new URL("../components/threadflo/sales/IssuedInvoiceRecord.tsx", import.meta.url), "utf8"),
  /postIssue\s*&&\s*!wholesale\s*&&\s*stockRecoveryContext\s*&&/,
  "The native Retail stock-recovery caption cannot label a Wholesale invoice",
);
console.log(
  "Issued source/method reconciliation, immutable at-issue amounts, legacy neutral numbering and no mutation PASS",
);

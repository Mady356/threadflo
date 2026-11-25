import assert from "node:assert/strict";
import {
  validSalesReturnDocument,
  type SalesReturnDocument,
} from "../lib/threadflo/sales-return-documents";
import {
  validSalesExchangeLink,
  type SalesExchangeLink,
} from "../lib/threadflo/sales-exchange-links";
const id = (n: number) =>
  `98000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const source: SalesReturnDocument = {
  event_id: id(1),
  visit_id: id(2),
  reference: "SR/2627/000001",
  accounting_date: "2026-11-24",
  amount: 1050,
  outcome: "Refund",
  created_at: "2026-11-24T01:00:00Z",
  snapshot: {
    invoice: "SI-actual",
    customer: "Fictional customer",
    locationId: id(3),
    location: "Actual saved location",
    reason: "Returned unworn",
    lines: [
      {
        resolutionId: id(4),
        returnId: id(5),
        lineId: id(6),
        name: "Saved kurta",
        code: "Original-code",
        colour: "Blue",
        size: "M",
        unit: "pcs",
        quantity: 1,
        amount: 1050,
        condition: "Sellable",
        disposition: "Back to sale",
      },
    ],
  },
};
assert(validSalesReturnDocument(source, id(2)));
for (const bad of [
  null,
  {},
  { ...source, visit_id: id(99) },
  { ...source, amount: NaN },
  { ...source, amount: 1000 },
  { ...source, snapshot: null },
  { ...source, snapshot: { ...source.snapshot, lines: [null] } },
  {
    ...source,
    snapshot: {
      ...source.snapshot,
      lines: [source.snapshot.lines[0], source.snapshot.lines[0]],
    },
  },
  { ...source, accounting_date: "2026-02-31" },
  {
    ...source,
    snapshot: {
      ...source.snapshot,
      lines: [{ ...source.snapshot.lines[0], condition: "Imagined" }],
    },
  },
]) {
  assert.doesNotThrow(() => validSalesReturnDocument(bad, id(2)));
  assert.equal(validSalesReturnDocument(bad, id(2)), false);
}
const link: SalesExchangeLink = {
  operationId: id(7),
  date: "2026-11-24T01:00:00Z",
  originalVisitId: id(2),
  returnEventId: id(1),
  returnReference: source.reference,
  returnDocument: source,
  replacementVisitId: id(8),
  replacementInvoice: "SI-real",
  replacementTotal: 1950,
  customer: source.snapshot.customer,
  replacementLines: [
    {
      lineId: id(9),
      name: "Actual replacement",
      code: "OTHER",
      colour: "Red",
      size: "M",
      quantity: 1,
      unit: "pcs",
      amount: 1950,
    },
  ],
  payments: [{ id: id(10), method: "UPI", amount: 900, reference: null }],
};
assert(validSalesExchangeLink(link, id(2)));
assert(validSalesExchangeLink(link, id(8)));
assert(
  validSalesExchangeLink(
    { ...link, returnDocument: null, returnReference: null },
    id(8),
  ),
  "Historical source has no invented SR reference",
);
for (const bad of [
  null,
  {},
  { ...link, returnDocument: null },
  { ...link, returnEventId: id(99) },
  { ...link, replacementVisitId: id(2) },
  { ...link, payments: [{ ...link.payments[0], method: "Return credit" }] },
  { ...link, payments: [{ ...link.payments[0], amount: 1951 }] },
  { ...link, replacementLines: [null] },
  { ...link, payments: [null] },
  { ...link, payments: [link.payments[0], link.payments[0]] },
]) {
  assert.doesNotThrow(() => validSalesExchangeLink(bad, id(2)));
  assert.equal(validSalesExchangeLink(bad, id(2)), false);
}
assert.equal(validSalesExchangeLink(link, id(99)), false);
console.log(
  "PASS aftercare source contracts: exact original/replacement/SR event scope, immutable line values and real cash only; malformed, duplicate, foreign and unproven document/payment data fail closed.",
);

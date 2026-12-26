import assert from "node:assert/strict";
import type { SalesReturnDocument } from "../lib/threadflo/sales-return-documents";
import { validSalesReturnDocument } from "../lib/threadflo/sales-return-documents";
import {
  returnSourcePresentation,
  validReturnSourcePage,
} from "../lib/threadflo/sales-return-source-display";
import { validCorrectionRefundState } from "../lib/threadflo/sales-correction-display";
import type { RefundState } from "../lib/threadflo/sales-refunds";
const id = (n: number) =>
  `75000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const document: SalesReturnDocument = {
  event_id: id(1),
  visit_id: id(2),
  reference: "SR-1125",
  accounting_date: "2026-11-20",
  amount: 1050,
  outcome: "Refund",
  created_at: "2026-11-20T12:00:00Z",
  snapshot: {
    invoice: "SI-1125",
    customer: "Aditi Sharma",
    locationId: id(3),
    location: "Main Godown",
    reason: "Recorded reason",
    lines: [
      {
        resolutionId: id(4),
        returnId: id(5),
        lineId: id(6),
        name: "Cotton kurta",
        code: "CK18",
        unit: "pcs",
        colour: "Navy",
        size: "M",
        quantity: 1,
        amount: 1050,
        condition: "Unworn, tags on",
        disposition: "Back to sale",
      },
    ],
  },
};
const ledger: RefundState = {
  next: null,
  payables: [
    {
      id: document.event_id,
      visit_id: document.visit_id,
      amount: 1050,
      paid: 0,
      remaining: 1050,
      planned_method: "Cash",
      revision: 1,
      accounting_date: "2026-11-20",
      created_at: "2026-11-20T12:00:00Z",
    },
  ],
  payments: [],
};
assert(validSalesReturnDocument(document, document.visit_id));
assert(
  validReturnSourcePage(
    { available: true, documents: [document], next: null },
    document.visit_id,
    0,
  ),
);
for (const bad of [
  null,
  {},
  { available: true, documents: [null], next: null },
  { available: true, documents: [document, document], next: null },
  { available: true, documents: [document], next: 30 },
]) {
  assert.doesNotThrow(() => validReturnSourcePage(bad, document.visit_id, 30));
  assert.equal(validReturnSourcePage(bad, document.visit_id, 30), false);
}
assert.equal(
  returnSourcePresentation(document, ledger).title,
  "SR-1125 · 1 Cotton kurta returned",
);
assert.equal(
  returnSourcePresentation(document, ledger).summary,
  "Good to sell · Main Godown · ₹1,050 refund due",
);
assert.equal(
  returnSourcePresentation(document, null).summary,
  "Main Godown · Refund history unavailable",
);
const held = {
  ...document,
  snapshot: {
    ...document.snapshot,
    lines: [
      {
        ...document.snapshot.lines[0],
        condition: "Damaged",
        disposition: "Hold for check" as const,
      },
    ],
  },
};
assert.equal(
  returnSourcePresentation(held, ledger).summary,
  "Not fit to sell · kept aside · ₹1,050 refund due",
);
const unwornHeld = {
  ...held,
  snapshot: {
    ...held.snapshot,
    lines: [{ ...held.snapshot.lines[0], condition: "Unworn, tags on" }],
  },
};
assert.equal(
  returnSourcePresentation(unwornHeld, ledger).summary,
  "Kept aside · not for sale · ₹1,050 refund due",
);
for (const method of ["Cash", "UPI", "Bank transfer"] as const) {
  const paid: RefundState = {
    ...ledger,
    payables: [{ ...ledger.payables[0], paid: 1050, remaining: 0 }],
    payments: [
      {
        id: id(7),
        payable: document.event_id,
        amount: 1050,
        method,
        reference: "",
        documentReference: "RF-1125",
        date: "2026-11-20",
        created_at: "2026-11-20T12:01:00Z",
      },
    ],
  };
  assert(validCorrectionRefundState(paid, document.visit_id));
  assert.equal(
    returnSourcePresentation(document, paid).summary,
    "Main Godown · Refund paid ₹1,050",
  );
  assert.deepEqual(returnSourcePresentation(document, paid).payments, [
    "RF-1125 · " + (method === "Bank transfer" ? "Bank" : method),
  ]);
  assert.deepEqual(
    returnSourcePresentation(document, {
      ...paid,
      payments: [{ ...paid.payments[0], documentReference: null }],
    }).payments,
    [method === "Bank transfer" ? "Bank" : method],
  );
  assert.deepEqual(
    returnSourcePresentation(document, {
      ...paid,
      payments: [{ ...paid.payments[0], payable: id(99) }],
    }).payments,
    [],
  );
}
assert(
  !validCorrectionRefundState(
    { ...ledger, payables: [{ ...ledger.payables[0], visit_id: id(99) }] },
    document.visit_id,
  ),
);
assert(
  !validCorrectionRefundState(
    { ...ledger, payables: [{ ...ledger.payables[0], paid: 1050 }] },
    document.visit_id,
  ),
);
assert(
  !validSalesReturnDocument(
    { ...document, snapshot: { ...document.snapshot, lines: [null] } },
    document.visit_id,
  ),
);
assert.equal(validSalesReturnDocument(document, id(99)), false);
const unknown = {
  ...document,
  snapshot: {
    ...document.snapshot,
    lines: [
      { ...document.snapshot.lines[0], name: null, code: null, unit: null },
    ],
  },
};
assert.equal(
  returnSourcePresentation(unknown, ledger).title,
  "SR-1125 · 1 item returned",
);
assert(
  !/RF-|Cash|UPI|Bank/.test(
    JSON.stringify(returnSourcePresentation(document, null)),
  ),
);
console.log(
  "PASS source return records: actual immutable SR, scoped original event/refund ledger, actual optional RF/external references, held/saleable/unknown names; malformed and cross-visit source fail closed.",
);

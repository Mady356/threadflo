import assert from "node:assert/strict";
import {
  receiptDisplay,
  receiptNavigation,
} from "../lib/threadflo/sales-receipt-display";
import type { CollectionDocument } from "../lib/threadflo/sales-visit";
const c = {
  amount: 12000,
  due_before: 32000,
  due_after: 20000,
  snapshot: {
    origin: "invoice_issue",
    location: "Main Godown",
    methods: [
      { mode: "UPI", amount: 10000, reference: "Actual UPI reference" },
      {
        mode: "Bank transfer",
        amount: 2000,
        reference: "Actual Bank reference",
      },
    ],
  },
} as CollectionDocument;
const original = structuredClone(c),
  split = receiptDisplay(c);
assert.equal(split.method, "Split methods");
assert.equal(split.details, "UPI ₹10,000 · Bank ₹2,000");
assert.equal(split.initial, true);
assert.equal(
  split.footer,
  "Two payment methods recorded in one receipt event on invoice issue.",
);
const later = {
  ...c,
  snapshot: {
    ...c.snapshot,
    origin: undefined,
    methods: [{ mode: "Cash", amount: 12000, reference: "" }],
  },
};
assert.equal(receiptDisplay(later).details, "Cash counted · Main Godown");
assert.equal(receiptDisplay(later).initial, false);
const credit = {
  ...later,
  event_id: "receipt-event",
  actual_received_total: 12000,
  snapshot: { ...later.snapshot, invoice: "SI-2057" },
};
const source = {
  invoice_number: "SI-2057",
  total: 32000,
  adjusted: 0,
  returned: 0,
  document: { document: { h: { sale_type: "Wholesale" } } },
  collections: [credit],
};
assert.equal(receiptNavigation(credit, source).linkedInvoice, true);
assert.match(
  receiptNavigation(credit, source).footer,
  /fully-credit invoice SI-2057/,
);
const final = {
  ...credit,
  due_before: 12000,
  due_after: 0,
  actual_received_total: 32000,
};
assert.match(
  receiptNavigation(final, source).footer,
  /Final collection settles/,
);
assert.equal(
  receiptNavigation(final, { ...source, adjusted: 100 }).linkedInvoice,
  false,
);
assert.equal(receiptNavigation(credit).linkedInvoice, false);
assert.equal(
  receiptNavigation(credit, { ...source, invoice_number: "SI-other" })
    .linkedInvoice,
  false,
);
assert.equal(
  receiptNavigation(credit, { ...source, collections: [] }).linkedInvoice,
  false,
);
assert.equal(receiptNavigation(c).linkedInvoice, true);
for (const methods of [
  [],
  [{ mode: "Return credit", amount: 12000, reference: "" }],
  [{ mode: "Cash", amount: 11900, reference: "" }],
  [{ mode: "UPI", amount: NaN, reference: "" }],
])
  assert.throws(() =>
    receiptDisplay({ ...c, snapshot: { ...c.snapshot, methods } }),
  );
assert.deepEqual(c, original);
console.log(
  "PASS receipt source display: actual split methods/amounts, initial checkout origin, no inferred current balance, no credit-as-cash, strict amount conservation, immutable snapshot.",
);

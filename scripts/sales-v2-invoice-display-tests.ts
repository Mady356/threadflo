import assert from "node:assert/strict";
import {
  invoiceDate,
  invoiceLineDisplay,
  invoicePaymentStatus,
  invoiceReceipts,
  receiptEvents,
  receiptLabel,
} from "../lib/threadflo/sales-invoice-display";
import type { VisitRecord, Receipt } from "../lib/threadflo/sales-visit";

const receipt = (
  id: string,
  mode: string,
  amount: number,
  event_id?: string,
): Receipt => ({
  id,
  mode,
  amount,
  event_id,
  created_at: "2026-11-20T10:00:00Z",
  status: "staff_recorded",
});
const rows = [
  receipt("upi", "UPI", 10000, "one-event"),
  receipt("bank", "Bank transfer", 2000, "one-event"),
  receipt("advance", "Advance applied", 3000),
  receipt("credit", "Return credit", 1050),
  receipt("refund", "Refund", 50),
  receipt("unknown", "Legacy unknown", 1),
];
const before = structuredClone(rows),
  parts = invoiceReceipts({ receipts: rows });
assert.equal(
  parts.received.reduce((sum, row) => sum + row.amount, 0),
  12000,
);
assert.equal(
  parts.applied.reduce((sum, row) => sum + row.amount, 0),
  4050,
);
assert.equal(parts.refunds.length, 1);
assert.equal(parts.other[0].mode, "Legacy unknown");
assert.match(receiptLabel(rows[2]), /^Applied · Advance applied$/);
assert.match(receiptLabel(rows[3]), /^Applied/);
assert.match(receiptLabel(rows[5]), /^Recorded/);
const events = receiptEvents(parts.received);
assert.equal(
  events.length,
  1,
  "Split methods under one stored event stay one actual receipt event",
);
assert.equal(events[0].amount, 12000);
assert.equal(
  receiptEvents([
    receipt("a", "Cash", 0.1, "one"),
    receipt("b", "UPI", 0.2, "one"),
  ])[0].amount,
  0.3,
  "Receipt sums retain paise precision",
);
assert.equal(
  receiptEvents(rows.slice(2, 4)).length,
  2,
  "No event ID never merges unrelated receipts",
);
assert.deepEqual(rows, before, "Presentation does not modify source receipts");
const record = {
  total: 32000,
  paid: 12000,
  returned: 0,
  adjusted: 100,
  balance_due: 19900,
} as VisitRecord;
assert.equal(invoicePaymentStatus(record), "Partially paid");
assert.equal(
  invoicePaymentStatus({ ...record, paid: 31900, balance_due: 0 }),
  "Settled",
);
assert.equal(
  invoicePaymentStatus({ ...record, adjusted: 0, paid: 32000, balance_due: 0 }),
  "Paid",
);
assert.equal(
  invoicePaymentStatus({ ...record, paid: 0, balance_due: 32000 }),
  "Unpaid",
);
assert.equal(
  invoicePaymentStatus({
    ...record,
    total: 2100,
    paid: 1050,
    returned: 1050,
    adjusted: 0,
    balance_due: 0,
    receipts: [
      receipt("original", "UPI", 2100),
      receipt("refund", "Refund", 1050),
    ],
  }),
  "Paid",
  "A fully paid original remains Paid after a physical return; a refund is not another receipt",
);
assert.equal(
  invoicePaymentStatus({
    ...record,
    total: 2100,
    paid: 2100,
    adjusted: 100,
    balance_due: 0,
    receipts: [receipt("original", "UPI", 2100)],
  }),
  "Paid",
  "The original paid evidence is unchanged by a later ADJ",
);
assert.equal(
  invoicePaymentStatus({
    ...record,
    total: 2100,
    paid: 1050,
    returned: 1050,
    adjusted: 0,
    balance_due: 0,
    receipts: [receipt("partial", "UPI", 1050)],
  }),
  "Settled",
  "An underpaid invoice cleared by a return is not relabelled fully paid",
);
assert.equal(
  invoicePaymentStatus({
    ...record,
    total: 1950,
    paid: 900,
    returned: 0,
    adjusted: 0,
    balance_due: 0,
    receipts: [
      receipt("top-up", "UPI", 900),
      receipt("applied", "Return credit", 1050),
    ],
  }),
  "Paid",
  "Accepted applied credit covers an invoice without becoming newly received cash",
);
assert.equal(invoiceDate("2026-11-20"), invoiceDate("2026-11-20T10:00:00Z"));
assert.equal(invoiceDate("not recorded"), "not recorded");
assert.equal(invoiceDate(undefined), "");
const document = {
  h: { discount_ch: 600 },
  taxSnapshot: {
    inclusive: true,
    lines: [{ id: "issued-line", gross: 2000000, amount: 1963190 }],
  },
};
const invoice = {
  document: { document },
  lines: [{ id: "issued-line", total: 19631.9 }],
} as unknown as VisitRecord;
const line = {
  id: "issued-line",
  pid: "fictional-product",
  code: "CK-F1",
  name: "Issued kurta",
  qty: 20,
  rate: 999999,
  disc: 0,
};
assert.deepEqual(
  invoiceLineDisplay(invoice, line),
  { amount: 20000, beforeBillDiscount: true },
  "Reads saved gross, not an edited/current rate, before showing a separate bill discount",
);
assert.deepEqual(
  invoiceLineDisplay(
    {
      ...invoice,
      document: {
        ...invoice.document,
        document: {
          ...invoice.document.document,
          h: { discount_ch: 600, freight: 100 },
        },
      },
    },
    line,
  ),
  { amount: 19631.9, beforeBillDiscount: false },
  "Settled fallback with charges must not imply another bill-discount deduction",
);
assert.deepEqual(
  invoiceLineDisplay(
    {
      ...invoice,
      lines: [],
      document: {
        ...invoice.document,
        document: { ...invoice.document.document, taxSnapshot: undefined },
      },
    },
    line,
  ),
  { amount: undefined, beforeBillDiscount: false },
  "Missing original does not synthesize an amount from a rate",
);
console.log(
  "PASS issued-invoice projection: real split cash only, separate advance/credit/refund, unknown methods never Cash, source event grouping, immutable receipts and authoritative corrected due.",
);

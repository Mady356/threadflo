import assert from "node:assert/strict";
import { salesVisitForDisplay } from "../lib/threadflo/sales-visit-display";
import type { VisitRecord } from "../lib/threadflo/sales-visit";
const source = {
  id: "source",
  revision: 2,
  status: "confirmed",
  created_at: "2026-01-01T10:00:00Z",
  updated_at: "2026-11-23T10:00:00Z",
  total: 2100,
  paid: 2100,
  document: {
    id: "source",
    document: {
      h: { issued_invoice_number: "ORIGINAL", party: "customer" },
      lines: [{ id: "line", qty: 2, rate: 1050 }],
      taxSnapshot: { original: "unchanged" },
    },
  },
} as unknown as VisitRecord;
const before = JSON.stringify(source),
  display = salesVisitForDisplay(source);
assert.equal(display.filters.liked, false);
assert.equal(display.operator, "");
assert.equal(display.createdAt, source.created_at);
assert.equal(display.revision, 2);
assert.equal(display.status, "confirmed");
assert.equal(display.document, source.document.document);
assert.deepEqual(
  display.payments,
  [],
  "Missing editable payment draft is not inferred from recorded cash",
);
assert.equal(JSON.stringify(source), before);
assert.throws(
  () =>
    salesVisitForDisplay({
      ...source,
      document: { ...source.document, id: "other" },
    }),
  /could not be read/,
);
assert.throws(
  () =>
    salesVisitForDisplay({
      ...source,
      document: {
        ...source.document,
        document: { ...source.document.document, lines: null },
      },
    } as unknown as VisitRecord),
  /could not be read/,
);
const complete = {
  ...source,
  document: {
    ...display,
    operator: "Original staff",
    filters: { ...display.filters, liked: true, query: "kept" },
    payments: [{ id: "actual", mode: "UPI", amount: 2100 }],
  },
} as VisitRecord;
assert.deepEqual(
  salesVisitForDisplay(complete).payments,
  complete.document.payments,
);
assert.equal(salesVisitForDisplay(complete).filters.liked, true);
console.log(
  "PASS incomplete issued source display uses only browsing defaults, original time/operator/money/tax/history untouched, complete saved UI fields preserved and mismatched/corrupt source rejected.",
);

import assert from "node:assert/strict";
import { createRequire } from "node:module";
import {
  customerCustodyRecord,
  customerCustodyIntent,
  customerCustodyDraft,
  custodyDate,
  custodyInvoiceSummary,
} from "../lib/threadflo/sales-custody-display";
const require = createRequire(import.meta.url);
const { id, entity, location } = require("./fixtures/design-fidelity.cjs");
const { source } = require("./fixtures/sales-return-source.cjs");
const scope = { business: id(400), entity, id: id(401) };
const unfinished = {
  id: id(430),
  customer: { id: "", name: "", phone: "" },
  garment: "",
  instructions: "",
  quote: "",
  location: "",
};
assert.equal(customerCustodyDraft(unfinished, id(431)).serviceLineId, id(431));
for (const malformed of [
  "broken",
  { ...unfinished, customer: [] },
  { ...unfinished, garment: {} },
  { ...unfinished, quote: null },
  { ...unfinished, referenceAssets: ["foreign"] },
  { ...unfinished, serviceLineId: "bad" },
])
  assert.throws(
    () => customerCustodyDraft(malformed, id(431)),
    /saved garment intake is damaged/,
  );
const saved = {
  version: 1,
  custody: {
    id: scope.id,
    business_id: scope.business,
    company_entity_id: entity,
    order_id: id(402),
    service_line_id: id(403),
    customer_id: id(980),
    location_id: location,
    garment: "Blue silk blouse",
    instructions: "Shorten sleeves",
    quote: 999,
    stage: "ready",
    revision: 3,
  },
  customer: { id: id(980), name: "Meera Shah", phone: "0000006641" },
  reference: "SO-2071",
  events: [{ id: id(404), action: "intake", at: "2026-11-22T23:59:00Z" }],
  invoice: { visitId: id(23000), reference: "SI-1131" },
  referenceAssets: [],
};
const immutable = JSON.stringify(saved);
const custody = customerCustodyRecord(saved, scope);
assert.throws(
  () =>
    customerCustodyRecord(
      { ...saved, custody: { ...saved.custody, quote: null } },
      scope,
    ),
  /does not match/,
);
assert.equal(JSON.stringify(saved), immutable);
assert.throws(
  () => customerCustodyRecord(saved, { ...scope, entity: id(999) }),
  /does not match/,
);
assert.throws(
  () =>
    customerCustodyRecord(
      { ...saved, events: [...saved.events, ...saved.events] },
      scope,
    ),
  /does not match/,
);
assert.throws(
  () => customerCustodyRecord({ ...saved, referenceAssets: ["bad"] }, scope),
  /does not match/,
);
assert.throws(
  () =>
    customerCustodyRecord(
      { ...saved, customer: { ...saved.customer, id: id(99) } },
      scope,
    ),
  /does not match/,
);
assert.equal(
  custodyDate(saved.events[0].at),
  "23 Nov",
  // 23:59 UTC on 22 Nov is 05:29 IST on 23 Nov: the business day, on any device (12 Dec 2026 decision).
  "Use the business (India) day, not the UTC or device day",
);
const request = {
  entity,
  id: scope.id,
  operation: id(405),
  request: { action: "handover", revision: 3, confirmed: true },
};
assert.deepEqual(
  customerCustodyIntent(request, { entity, id: scope.id }),
  request,
);
assert.throws(
  () => customerCustodyIntent(request, { entity, id: id(9) }),
  /original service request/,
);
assert.throws(
  () =>
    customerCustodyIntent(
      { ...request, operation: "not-a-uuid" },
      { entity, id: scope.id },
    ),
  /original service request/,
);
const record = source();
record.invoice_number = "SI-1131";
record.total = 1200;
record.paid = 1200;
record.receipts[0].amount = 1200;
record.document.document.lines = [
  {
    ...record.document.document.lines[0],
    qty: 1,
    serviceOnly: true,
    sourceCustodyId: scope.id,
  },
];
assert.deepEqual(
  custodyInvoiceSummary(record, custody),
  { total: 1200, status: "paid" },
  "Issued value is not the quote",
);
record.balance_due = 700;
record.paid = 500;
record.receipts[0].amount = 500;
assert.deepEqual(custodyInvoiceSummary(record, custody), {
  total: 1200,
  status: "partially paid",
});
assert.throws(
  () =>
    custodyInvoiceSummary({ ...record, invoice_number: "SI-OTHER" }, custody),
  /does not match/,
);
record.document.document.lines[0].sourceCustodyId = id(999);
assert.throws(() => custodyInvoiceSummary(record, custody), /does not match/);
console.log(
  "PASS custody display: scope, immutable source, request identity, UTC dates, real issued values and partial payment status",
);

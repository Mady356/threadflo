import assert from "node:assert/strict";
import { salesAccountCreditHref } from "../lib/threadflo/sales-account-navigation";
const id = (n: number) =>
  `75000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const entity = id(1),
  customer = id(2),
  visit = id(3),
  event = id(4),
  grant = id(5);
const source = {
  event_id: event,
  visit_id: visit,
  customer_id: customer,
  reference: "SC-FICTIONAL-1",
  accounting_date: "2026-11-20",
  amount: 1050,
  remaining: 1050,
  source_kind: "return",
  created_at: "2026-11-20T10:00:00Z",
  snapshot: {
    invoice: "SI-FICTIONAL-1",
    returnReference: "SR-FICTIONAL-1",
    customer: "Fictional customer",
    lines: [
      {
        name: "Fictional garment",
        code: "CK18",
        colour: "Navy",
        size: "M",
        quantity: 1,
        unit: "pcs",
      },
    ],
    grants: [{ id: grant, kind: "return", amount: 1050 }],
  },
};
const history = {
  version: 1,
  documentVersion: 1,
  entity,
  customer,
  visit: null,
  available: 1050,
  documents: [source],
  allocations: [],
  next: null,
};
const generic = `/sales/customer-account?${new URLSearchParams({ entity, customer })}`,
  linked = generic + `&from=${visit}&view=source`;
const original = JSON.stringify(history);
assert.equal(salesAccountCreditHref(history, 1050, customer, entity), linked);
for (const bad of [
  null,
  {},
  { ...history, next: 30 },
  { ...history, entity: id(9) },
  { ...history, customer: id(9) },
  { ...history, available: 1000 },
  { ...history, documents: [] },
  {
    ...history,
    documents: [source, { ...source, event_id: id(6), visit_id: id(7) }],
  },
  { ...history, documents: [{ ...source, remaining: 1000 }] },
  {
    ...history,
    documents: [
      { ...source, snapshot: { ...source.snapshot, returnReference: null } },
    ],
  },
  {
    ...history,
    documents: [
      { ...source, snapshot: { ...source.snapshot, returnReference: " " } },
    ],
  },
  {
    ...history,
    documents: [
      {
        ...source,
        source_kind: "adjustment",
        snapshot: {
          ...source.snapshot,
          grants: [{ id: grant, kind: "adjustment", amount: 1050 }],
        },
      },
    ],
  },
  {
    ...history,
    allocations: [
      {
        event_id: id(7),
        grant_id: grant,
        document_event_id: event,
        reference: "SC-FICTIONAL-1",
        source_visit_id: id(8),
        target_visit_id: id(9),
        target_invoice: "SI-FICTIONAL-2",
        amount: 1,
        date: "2026-11-21",
        created_at: "2026-11-21T10:00:00Z",
        items: [],
      },
    ],
  },
  {
    ...history,
    allocations: [
      {
        event_id: id(7),
        grant_id: id(9),
        document_event_id: event,
        reference: "SC-FICTIONAL-1",
        source_visit_id: visit,
        target_visit_id: id(8),
        target_invoice: "SI-FICTIONAL-2",
        amount: 1,
        date: "2026-11-21",
        created_at: "2026-11-21T10:00:00Z",
        items: [],
      },
    ],
  },
])
  assert.equal(salesAccountCreditHref(bad, 1050, customer, entity), generic);
for (const amount of [0, -1, NaN, Infinity, 1050.001, 1000])
  assert.equal(
    salesAccountCreditHref(history, amount, customer, entity),
    generic,
  );
assert.equal(salesAccountCreditHref(history, 1050, "bad", entity), null);
assert.equal(salesAccountCreditHref(history, 1050, customer, "bad"), null);
assert.equal(
  JSON.stringify(history),
  original,
  "Navigation never mutates saved credit history",
);
console.log(
  "PASS exact source credit navigation only for complete strict same-customer/entity genuine single-return SC/SR/grant and reconciled paise; paged, multi-source, malformed, foreign, unknown or changed balances retain generic account; no writes/receipts/references invented.",
);

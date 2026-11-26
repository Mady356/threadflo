import assert from "node:assert/strict";
import {
  customerSaleTarget,
  customerContinuationNeedsParking,
  customerContinuationContact,
  salesVisitRoute,
} from "../lib/threadflo/sales-customer-continuation";
import type { SalesVisit } from "../lib/threadflo/sales-visit";
const customer = "97000000-0000-4000-8000-000000000001",
  entity = "97000000-0000-4000-8000-000000000002";
const continued = new URL(
  salesVisitRoute(
    entity,
    new URLSearchParams({ customer, entity, startNew: "1" }).toString(),
  ),
  "http://localhost",
);
assert.equal(continued.searchParams.get("visit"), entity);
assert.equal(continued.searchParams.get("customer"), customer);
assert.equal(continued.searchParams.get("entity"), entity);
assert.equal(continued.searchParams.get("startNew"), "1");
assert.equal(
  new URL(
    salesVisitRoute(entity, "resumeDraft=original&resumeName=Customer"),
    "http://localhost",
  ).searchParams.get("resumeDraft"),
  "original",
);
assert.deepEqual(customerSaleTarget(customer, entity, entity), {
  customer,
  entity,
});
assert.equal(customerSaleTarget(null, entity, entity), null);
for (const [c, e, a] of [
  [customer, entity, customer],
  [customer, null, entity],
  ["bad", entity, entity],
])
  assert.throws(() => customerSaleTarget(c, e, a!));
const empty = {
  document: { lines: [] },
  payments: [],
} as unknown as SalesVisit;
assert.equal(customerContinuationNeedsParking(empty), false);
for (const change of [
  { document: { lines: [{}] } },
  { payments: [{}] },
  { credits: [{}] },
  { advanceAllocations: [{}] },
])
  assert.equal(
    customerContinuationNeedsParking({ ...empty, ...change } as SalesVisit),
    true,
  );
const contact = { id: customer, name: "Actual customer", phone: "" };
assert.deepEqual(
  customerContinuationContact({ customer: contact }, customer),
  contact,
);
for (const bad of [
  null,
  {},
  { customer: { ...contact, id: entity } },
  { customer: { ...contact, name: "" } },
  { customer: { ...contact, phone: { invented: true } } },
])
  assert.throws(() => customerContinuationContact(bad, customer));
assert.deepEqual(
  customerContinuationContact(
    {
      customer: {
        ...contact,
        credit: 1050,
        payments: [{ amount: 999 }],
        consent: true,
      },
    },
    customer,
  ),
  contact,
  "Only exact authorised contact fields attach, never money or permission from URL/profile extras",
);
console.log(
  "PASS customer-account sale continuation: exact store/customer scope, preserve any meaningful current draft before starting, strict actual contact only; no injected payment/credit/consent.",
);

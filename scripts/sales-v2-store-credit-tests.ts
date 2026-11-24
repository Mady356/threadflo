import assert from "node:assert/strict";
import {
  appendStoreCreditHistory,
  readCreditGrants,
  readStoreCreditHistory,
  selectStoreCredit,
  storeCreditAllocationActivity,
  verifiedStoreCreditSettlement,
} from "../lib/threadflo/sales-store-credit";
const id = (n: number) =>
  `76000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const scope = { entity: id(1), customer: id(2) };
const item = {
  name: "Cotton kurta",
  code: "CK18",
  colour: "Navy",
  size: "M",
  quantity: 1,
  unit: "pcs",
};
const grant = {
  id: id(5),
  kind: "return" as const,
  remaining: 1050,
  source_id: id(3),
  reference: "SI-1125",
  created_at: "2026-11-18T10:00:00Z",
  documentReference: "SC-1125",
  documentEvent: id(4),
};
const document = {
  event_id: id(4),
  visit_id: id(3),
  customer_id: id(2),
  reference: "SC-1125",
  accounting_date: "2026-11-18",
  amount: 1050,
  remaining: 1050,
  source_kind: "return",
  snapshot: {
    invoice: "SI-1125",
    returnReference: "SR-1125",
    customer: "Aditi Sharma",
    lines: [item],
    grants: [{ id: id(5), kind: "return", amount: 1050 }],
  },
  created_at: grant.created_at,
};
const allocation = {
  event_id: id(6),
  grant_id: id(5),
  document_event_id: id(4),
  reference: "SC-1125",
  source_visit_id: id(3),
  target_visit_id: id(7),
  target_invoice: "SI-1140",
  amount: 1050,
  date: "2026-11-18",
  created_at: "2026-11-18T11:00:00Z",
  items: [{ ...item, name: "Festive kurta", colour: "Rust" }],
};
const packet = {
  version: 1,
  documentVersion: 1,
  ...scope,
  visit: null,
  available: 1050,
  documents: [document],
  allocations: [],
  next: null,
};
assert.equal(
  readStoreCreditHistory(packet, scope).documents[0].reference,
  "SC-1125",
);
assert.equal(
  readStoreCreditHistory(
    {
      ...packet,
      documents: [
        {
          ...document,
          snapshot: { ...document.snapshot, invoice: null, customer: null },
        },
      ],
    },
    scope,
  ).documents[0].snapshot.invoice,
  null,
);
for (const change of [
  { documentVersion: undefined },
  { customer: id(90) },
  { entity: id(90) },
  { visit: id(90) },
  { available: -1 },
  { available: 1.001 },
  {
    documents: [
      {
        ...document,
        snapshot: {
          ...document.snapshot,
          grants: [{ id: id(5), kind: "return", amount: 1049 }],
        },
      },
    ],
  },
  { allocations: [allocation, allocation] },
]) {
  assert.throws(() => readStoreCreditHistory({ ...packet, ...change }, scope));
}
const second = { ...allocation, grant_id: id(8), amount: 200 };
assert.equal(
  readStoreCreditHistory(
    { ...packet, allocations: [allocation, second] },
    scope,
  ).allocations.length,
  2,
  "one target event can allocate two exact grants from the same document",
);
const firstPage = readStoreCreditHistory(
  { ...packet, allocations: [allocation], next: 30 },
  scope,
);
const later = readStoreCreditHistory(
  { ...packet, available: 0, documents: [], allocations: [second], next: null },
  scope,
  30,
);
assert.equal(appendStoreCreditHistory(firstPage, later).allocations.length, 2);
assert.equal(storeCreditAllocationActivity([allocation, second]).length, 1);
assert.equal(
  storeCreditAllocationActivity([allocation, second])[0].amount,
  1250,
);
assert.equal(
  storeCreditAllocationActivity([allocation, { ...second, event_id: id(40) }])
    .length,
  2,
);
assert.throws(() =>
  appendStoreCreditHistory(firstPage, { ...later, customer: id(90) }),
);
assert.deepEqual(readCreditGrants({ version: 1, credits: [grant] }), [grant]);
assert.deepEqual(
  readCreditGrants({
    version: 1,
    credits: [
      { ...grant, documentReference: undefined, documentEvent: undefined },
    ],
  })[0].reference,
  "SI-1125",
  "legacy actual reference stays usable without an invented SC number",
);
assert.throws(() => readCreditGrants({ credits: [grant] }));
const payments = [{ id: id(10), mode: "UPI", amount: 1950 }];
const before = structuredClone(payments);
assert.deepEqual(selectStoreCredit([grant], 1050, 1950), [
  { id: id(5), kind: "return", amount: 1050 },
]);
assert.deepEqual(
  payments,
  before,
  "draft credit allocation cannot alter any actual tender",
);
assert.throws(() => selectStoreCredit([grant], 1050.001, 1950));
assert.throws(() => selectStoreCredit([grant], 1051, 1950));
assert.throws(() => selectStoreCredit([grant], 1050, 900));
assert.deepEqual(
  selectStoreCredit(
    [
      { ...grant, remaining: 0.1 },
      { ...grant, id: id(11), remaining: 0.2 },
    ],
    0.3,
    0.3,
  ).map((g) => g.amount),
  [0.1, 0.2],
);
const issued = {
  id: id(7),
  returned: 0,
  total: 1950,
  paid: 1950,
  customer_id: id(2),
  document: {
    document: {
      h: { company_entity_id: id(1), party: id(2), sale_type: "Retail" },
    },
  },
  receipts: [
    { mode: "UPI", amount: 900 },
    { mode: "Return credit", amount: 1050 },
  ],
} as unknown as import("../lib/threadflo/sales-visit").VisitRecord;
const targetHistory = readStoreCreditHistory(
  {
    ...packet,
    visit: id(7),
    documents: [],
    allocations: [allocation],
    available: 0,
  },
  { ...scope, visit: id(7) },
);
assert.equal(verifiedStoreCreditSettlement(issued, targetHistory)?.total, 1950);
assert.equal(
  verifiedStoreCreditSettlement({ ...issued, returned: 1 }, targetHistory),
  null,
);
assert.equal(
  verifiedStoreCreditSettlement({ ...issued, adjusted: 1 }, targetHistory),
  null,
);
assert.equal(
  verifiedStoreCreditSettlement(issued, {
    ...targetHistory,
    allocations: [{ ...allocation, amount: 1049 }],
  }),
  null,
);
assert.equal(
  verifiedStoreCreditSettlement(issued, { ...targetHistory, entity: id(99) }),
  null,
);
assert.equal(
  verifiedStoreCreditSettlement(issued, { ...targetHistory, next: 30 }),
  null,
);
assert.equal(
  verifiedStoreCreditSettlement(
    {
      ...issued,
      receipts: [
        ...issued.receipts!,
        {
          id: id(98),
          mode: "Advance",
          amount: 0,
          status: "staff_recorded",
          created_at: grant.created_at,
        },
      ],
    },
    targetHistory,
  ),
  null,
);
console.log(
  "Store-credit strict scope, genuine document references, grant-level paging and paise-only draft allocations PASS",
);

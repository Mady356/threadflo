import assert from "node:assert/strict";
import {
  validSourceMatches,
  readReceivedSourcePage,
  type SalesSourceMatch,
} from "../lib/threadflo/sales-source-match";
import type { SalesOrder } from "../lib/threadflo/sales-order";
const id = (n: number) =>
  `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const order: SalesOrder = {
  id: id(1),
  entity: id(2),
  reference: "SO-2048",
  revision: 1,
  status: "open",
  customer: { id: id(3), name: "Fictional", phone: "" },
  neededBy: "",
  lines: [
    {
      id: id(4),
      kind: "custom",
      name: "Request",
      code: "REF-1",
      colour: "",
      quantity: 1,
      unit: "pcs",
      estimatedRate: 1,
      fulfilment: "Source",
      instructions: "Saved reference",
      instructionVersion: 1,
      invoiced: 0,
      cancelled: 0,
    },
  ],
};
const row: SalesSourceMatch = {
  id: id(5),
  lineId: id(4),
  stockId: id(6),
  purchaseId: id(7),
  purchaseLineId: id(8),
  source: {
    id: id(4),
    name: "Original request",
    code: "REF-ORIGINAL",
    instructions: "Immutable original",
    quantity: 1,
    unit: "pcs",
  },
};
assert(validSourceMatches([row], order));
for (const bad of [
  null,
  [null],
  [row, row],
  [{ ...row, lineId: id(9) }],
  [{ ...row, purchaseId: "guess" }],
  [{ ...row, source: { ...row.source, id: id(9) } }],
  [{ ...row, source: { ...row.source, quantity: -1 } }],
])
  assert(!validSourceMatches(bad, order));
assert(
  !validSourceMatches([row], {
    ...order,
    lines: [{ ...order.lines[0], fulfilment: "Make" }],
  }),
);
const piece = {
  id: id(20),
  product_id: id(21),
  location_id: id(22),
  quantity: 1,
  colour: "Maroon",
  revision: 0,
  name: "Actual article",
  code: "EX-1",
  barcode: null,
};
assert.equal(
  readReceivedSourcePage({
    version: 1,
    pieces: [piece],
    hasMore: true,
    nextCursor: piece.id,
  }).next,
  piece.id,
);
for (const bad of [
  null,
  {},
  { version: 1, pieces: [piece], hasMore: true, nextCursor: id(19) },
  { version: 1, pieces: [piece, piece], hasMore: false },
  { version: 1, pieces: [{ ...piece, quantity: 0 }], hasMore: false },
  { version: 1, pieces: [{ ...piece, revision: 0.5 }], hasMore: false },
  { version: 1, pieces: [{ ...piece, product_id: "foreign" }], hasMore: false },
])
  assert.throws(() => readReceivedSourcePage(bad));
assert.throws(() =>
  readReceivedSourcePage(
    { version: 1, pieces: [piece], hasMore: false },
    id(20),
  ),
);
assert.equal(
  readReceivedSourcePage(
    { version: 1, pieces: [{ ...piece, quantity: 0 }], hasMore: false },
    undefined,
    true,
  ).pieces[0].quantity,
  0,
);
assert.throws(() =>
  readReceivedSourcePage(
    { version: 1, pieces: [piece], hasMore: false },
    undefined,
    true,
  ),
);
console.log(
  "PASS strict actual Purchase-source identity and candidate paging: no generic-allocation provenance, foreign/malformed/duplicate/non-monotonic/zero-stock rows fail closed; immutable source unchanged.",
);

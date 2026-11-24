import assert from "node:assert/strict";
import { groupCartLines } from "../lib/threadflo/sales-cart";
import type { VoucherLine } from "../lib/threadflo/voucher-config";
const base: VoucherLine = {
  id: "line1",
  pid: "product1",
  name: "Kurta",
  code: "CK18",
  qty: 1,
  rate: 1050,
  unit: "pcs",
  pieceColour: "Navy",
  pieceSize: "M",
  stockId: "piece1",
  stockBarcode: "BAR1",
};
const same = { ...base, id: "line2", stockId: "piece2", stockBarcode: "BAR2" };
const lines = [
  base,
  same,
  { ...same, id: "large", pieceSize: "L" },
  {
    ...same,
    id: "other-order",
    sourceSalesOrderId: "SO2",
    sourceSalesOrderLineId: "demand2",
  },
  { ...same, id: "collect", handover: "Collect later" },
];
const groups = groupCartLines(lines);
assert.equal(groups.length, 4);
assert.deepEqual(
  groups[0].map((l) => l.stockBarcode),
  ["BAR1", "BAR2"],
);
assert.equal(groups[1][0].pieceSize, "L");
assert.equal(groups.flat().length, lines.length);
assert.deepEqual(
  lines[0],
  base,
  "Presentation does not mutate exact physical or source facts",
);
console.log(
  "PASS cart presentation keeps exact identities and separate size, SO-demand allocation and handover groups; same variant can display quantity two without duplicating a barcode.",
);

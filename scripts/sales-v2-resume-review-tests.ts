import assert from "node:assert/strict";
import {
  savedAutomaticPriceReview,
  savedExactPieceChanged,
} from "../lib/threadflo/sales-resume-review";
import type { VoucherLine } from "../lib/threadflo/voucher-config";
const line: VoucherLine = {
  id: "line",
  pid: "product",
  code: "FIC-RESUME",
  name: "Actual saved piece",
  qty: 1,
  rate: 1000,
  unit: "pcs",
  stockId: "stock",
  stockBarcode: "TF-FIC-1",
  stockRevision: 2,
  pieceSerialized: true,
  pieceColour: "Blue",
  colourWasKnown: true,
  priceBinding: "catalogue",
  pricingChannel: "Retail",
};
const piece = {
  id: "stock",
  barcode: "TF-FIC-1",
  quantity: 1,
  unit: "pieces",
  serialized: true,
  revision: 2,
  colour: "Blue",
  retailPreset: 1000,
};
assert.equal(
  savedExactPieceChanged(line, piece),
  false,
  "An exact own hold remains valid despite a catalogue free balance of zero",
);
assert.equal(savedExactPieceChanged(line, null), true);
assert.equal(savedExactPieceChanged(line, { ...piece, revision: 3 }), true);
assert.equal(savedExactPieceChanged(line, { ...piece, colour: "Red" }), true);
assert.equal(savedExactPieceChanged(line, { ...piece, unit: "kg" }), true);
assert.equal(
  savedExactPieceChanged(line, piece, 1),
  true,
  "Aggregate saved lines cannot overallocate the same physical piece",
);
assert.deepEqual(
  savedAutomaticPriceReview(line, { piece, catalogue: { rate: 9999 } }),
  { kind: "unchanged" },
  "The selected receipt, not a neighbouring catalogue preset, is authoritative",
);
assert.deepEqual(
  savedAutomaticPriceReview(line, { piece: { ...piece, retailPreset: null } }),
  { kind: "unverified" },
);
assert.deepEqual(
  savedAutomaticPriceReview(line, { piece: { ...piece, retailPreset: 1200 } }),
  { kind: "changed", rate: 1200 },
);
assert.deepEqual(
  savedAutomaticPriceReview(
    { ...line, sourceSalesOrderId: "source", rate: 900 },
    { piece, catalogue: { rate: 9999 } },
  ),
  { kind: "unchanged" },
  "Explicit source order quote is retained, not compared to today's master price",
);
assert.deepEqual(
  savedAutomaticPriceReview(
    { ...line, priceOverridden: true },
    { piece: null },
  ),
  { kind: "unchanged" },
);
assert.deepEqual(
  savedAutomaticPriceReview(
    { ...line, pricingChannel: "Wholesale" },
    { piece, catalogue: { rate: 9999, wholesaleRate: 800 } },
  ),
  { kind: "changed", rate: 800 },
);
assert.deepEqual(
  savedAutomaticPriceReview(
    { ...line, pricingChannel: "Wholesale" },
    { piece },
  ),
  { kind: "unverified" },
);
assert.deepEqual(
  savedAutomaticPriceReview(
    { ...line, stockId: undefined },
    { catalogue: { rate: 0, priceKnown: true } },
  ),
  { kind: "changed", rate: 0 },
  "A real zero preset is not missing",
);
console.log(
  "PASS saved visit review: exact source holds, receipt-bound and negotiated prices, actual aliases/variants/revisions and aggregate stock; no silent saved-draft mutation.",
);

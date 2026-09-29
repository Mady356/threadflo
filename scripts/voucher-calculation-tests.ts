import assert from "node:assert/strict";
import { calculate, type VoucherDocument } from "../lib/threadflo/voucher-config";

const purchase: VoucherDocument = {
  id: "gst-example",
  form: "pe",
  h: { freight: 1100, packing: 0, other_ch: 0, discount_ch: 6070, reverse: false },
  lines: [
    { id: "line-1", pid: "product-1", name: "Garment 1", code: "G1", qty: 11, rate: 9900, disc: 0, gst: 5 },
    { id: "line-2", pid: "product-2", name: "Garment 2", code: "G2", qty: 1, rate: 12500, disc: 0, gst: 5 },
  ],
  conf: {},
  history: [],
};

const interstate = calculate(purchase, true);
assert.equal(interstate.gross, 121400);
assert.equal(interstate.goodsTaxable, 121400);
assert.equal(interstate.charges, -4970);
assert.equal(interstate.taxable, 116430);
assert.equal(interstate.igst, 5821.5);
assert.equal(interstate.cgst, 0);
assert.equal(interstate.sgst, 0);
assert.equal(interstate.net, 122252);
assert.equal(interstate.round, 0.5);

const intrastate = calculate(purchase, false);
assert.equal(intrastate.taxable, 116430);
assert.equal(intrastate.cgst, 2910.75);
assert.equal(intrastate.sgst, 2910.75);
assert.equal(intrastate.igst, 0);
assert.equal(intrastate.net, 122252);

const lineDiscountOnly = calculate({
  ...purchase,
  h: { freight: 0, discount_ch: 0, reverse: false },
  lines: [{ id: "line-1", pid: "product-1", name: "Garment", code: "G1", qty: 4, rate: 4500, disc: 10, gst: 5 }],
}, true);
assert.equal(lineDiscountOnly.goodsTaxable, 16200);
assert.equal(lineDiscountOnly.taxable, 16200);
assert.equal(lineDiscountOnly.igst, 810);
assert.equal(lineDiscountOnly.net, 17010);

const reverseCharge = calculate({ ...purchase, h: { ...purchase.h, reverse: true } }, true);
assert.equal(reverseCharge.taxable, 116430);
assert.equal(reverseCharge.igst, 0);
assert.equal(reverseCharge.net, 116430);

console.log("Voucher GST calculation tests passed");

import assert from "node:assert/strict";
import { draftTotal, editedText, openReceipt, openReceiptText } from "@/lib/threadflo/purchase-worklist";

const header = { supplier_name: "Example Textiles", bill_no: "EX-1042", vchr: "PUR-1042" };
const row = (lines: unknown, h: unknown = header) => ({ purchase_id: "p1", header: h, lines });

const partial = openReceipt(row([{ qty: 12, receivedQty: 10, unit: "pcs" }, { qty: 18, receivedQty: 18, unit: "pcs" }]));
assert(partial);
assert.equal(partial.reference, "PUR-1042");
assert.equal(openReceiptText(partial), "28 of 30 received · 2 pcs to arrive");

// Nothing left to arrive, including older lines that never stored a received quantity.
assert.equal(openReceipt(row([{ qty: 12, receivedQty: 12 }, { qty: 8 }, { qty: 4, receivedQty: "" }])), null);
// Zero received is not the same as "not stored".
assert.equal(openReceiptText(openReceipt(row([{ qty: 5, receivedQty: 0 }]))!), "0 of 5 received · 5 pcs to arrive");
// Units are never added together, and a complete unit is not mentioned.
assert.equal(openReceiptText(openReceipt(row([{ qty: 10, receivedQty: 7.5, unit: "m" }, { qty: 3, receivedQty: 3, unit: "pcs" }]))!), "7.5 of 10 m received · 2.5 m to arrive");
// A broken quantity or a missing purchase is left out, never guessed.
assert.equal(openReceipt(row([{ qty: "x", receivedQty: 1 }])), null);
assert.equal(openReceipt(row(null)), null);
assert.equal(openReceipt({ ...row([{ qty: 2, receivedQty: 1 }]), purchase_id: null }), null);
assert.equal(openReceipt(row([{ qty: 2, receivedQty: 1 }], { vchr: "Auto on confirmation", bill_no: "B-7" }))!.reference, "B-7");

const now = new Date(2026, 11, 24, 0, 30).getTime();
assert.equal(editedText(now - 60_000, now), "edited today");
assert.equal(editedText(new Date(2026, 11, 23, 23, 50).getTime(), now), "edited yesterday", "Yesterday is a calendar day, not 24 hours");
assert.equal(editedText(new Date(2026, 10, 16, 12).getTime(), now), "edited 16 Nov");
// A draft shows an amount only when every line is filled in; the printed total wins.
const draft = (lines: object[], extra: object = {}) => ({ id: "d", form: "pe", conf: {}, history: [], h: { tax_treatment: "cgst_sgst" }, lines, ...extra }) as any;
assert.equal(draftTotal(draft([{ qty: 12, rate: 500, gst: 5 }])), 6300);
assert.equal(draftTotal(draft([{ qty: 12, rate: 500, gst: 5 }], { sourceTotal: 6301 })), 6301);
assert.equal(draftTotal(draft([{ qty: 12, rate: 500, gst: 5 }, { qty: 8, rate: "", gst: 5 }])), undefined);
assert.equal(draftTotal(draft([{ qty: 12, rate: 500, gst: "" }])), undefined);
assert.equal(draftTotal(draft([])), undefined);
console.log("PASS purchases to receive: totals per unit, complete purchases left out, draft amounts, edited dates");

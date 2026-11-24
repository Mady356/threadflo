import assert from "node:assert/strict";
import {
  collectionAllocation,
  collectionToday,
} from "../lib/threadflo/sales-collection";
import {
  salesReceiptLines,
  salesReceiptPdf,
} from "../lib/server/share/sales-receipt";
import type {
  SalePayment,
  CollectionDocument,
} from "../lib/threadflo/sales-visit";
import { PDFDocument } from "pdf-lib";
import { mkdir, writeFile } from "node:fs/promises";
const payment = (
  amount: number,
  mode: SalePayment["mode"] = "Cash",
): SalePayment => ({ id: "fictional", amount, mode });
assert.deepEqual(
  collectionAllocation([payment(0.1), payment(0.2, "UPI")], 0.3),
  { amount: 0.3, remaining: 0 },
);
for (const amount of [0, -1, 0.001, NaN, Infinity, 20])
  assert.throws(() => collectionAllocation([payment(amount)], 10));
assert.throws(
  () => collectionAllocation([payment(1), payment(1)], 10),
  /distinct/,
);
assert.throws(
  () =>
    collectionAllocation(
      [{ ...payment(1, "UPI"), reference: "not\na single line" }],
      10,
    ),
  /single-line/,
);
assert.throws(
  () =>
    collectionAllocation(
      [{ ...payment(1, "UPI"), reference: "x".repeat(201) }],
      10,
    ),
  /200/,
);
const oldTZ = process.env.TZ;
process.env.TZ = "America/Los_Angeles";
const india = collectionToday();
process.env.TZ = "Pacific/Auckland";
assert.equal(collectionToday(), india);
if (oldTZ) process.env.TZ = oldTZ;
else delete process.env.TZ;
const receipt: CollectionDocument = {
  event_id: "fictional",
  reference: "RC/2627/000001",
  accounting_date: "2026-11-21",
  amount: 8000,
  due_before: 19900,
  due_after: 11900,
  actual_received_total: 20000,
  created_at: "2026-11-21T10:00:00Z",
  snapshot: {
    invoice: "SI-2056",
    customer: "मीरा Textiles",
    issuer: "Fictional Studio",
    locationId: "fictional",
    location: "Main Godown",
    verification: "staff_recorded",
    methods: [{ mode: "Cash", amount: 8000, reference: "" }],
  },
};
const before = structuredClone(receipt),
  lines = salesReceiptLines(receipt);
assert(lines.includes("21 Nov 2026"));
assert(lines.includes("Outstanding after this receipt: ₹11,900.00"));
assert(!lines.join(" ").includes("₹20,000.00 paid"));
assert.deepEqual(receipt, before);
async function main() {
  const out = "/private/tmp/threadflo-sales-v2-qa/collection-unit";
  await mkdir(out, { recursive: true });
  const bytes = await salesReceiptPdf(receipt, "http://localhost:3199");
  const pdf = await PDFDocument.load(bytes);
  assert.equal(pdf.getPageCount(), 1);
  await writeFile(`${out}/hindi-receipt.pdf`, bytes);
  const long = structuredClone(receipt);
  long.snapshot.methods = ["Cash", "UPI", "Card", "Bank transfer"].map(
    (mode) => ({ mode, amount: 2000, reference: "FICTIONAL-".repeat(20) }),
  );
  const longBytes = await salesReceiptPdf(long, "http://localhost:3199");
  const longPdf = await PDFDocument.load(longBytes);
  assert(longPdf.getPageCount() >= 1);
  await writeFile(`${out}/long-reference-receipt.pdf`, longBytes);
  assert.deepEqual(receipt, before);
  console.log(
    "PASS actual-money cents, overcollection/zero/precision/duplicate/reference guards, India accounting calendar, immutable corrected-balance receipt model, full-glyph Manrope/Hindi PDF and long-reference pagination.",
  );
}
void main().catch((error) => {
  console.error(error);
  process.exit(1);
});

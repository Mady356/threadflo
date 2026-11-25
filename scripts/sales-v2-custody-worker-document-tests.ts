import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { PDFDocument } from "pdf-lib";
import type { CustomerCustodyRecord } from "../lib/threadflo/sales-custody-display";
import { custodyWorkerReceipt, custodyWorkerReceiptRows, custodyWorkerReceiptUrl } from "../lib/threadflo/sales-custody-worker-receipt";
import { customerCustodyWorkerPdf } from "../lib/server/share/customer-custody";

const id = (n: number) => `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const event = "9d180e09-8916-45c9-97ca-02ee40a65a99", at = "2026-11-24T10:15:12.000Z";
const reference = `JI/${event.replaceAll("-", "").slice(0, 16).toUpperCase()}`;
const saved: CustomerCustodyRecord = {
  version: 1,
  custody: { id: id(1), business_id: id(2), company_entity_id: id(3), order_id: id(1),
    service_line_id: id(4), customer_id: id(5), location_id: id(6), garment: "Later current garment text",
    instructions: "Later current text", quote: 1200, stage: "ready", revision: 3 },
  customer: { id: id(5), name: "Later master name", phone: "0000006641" },
  reference: "SO/ACTUAL-ORIGINAL", invoice: null,
  events: [{ id: event, action: "issue", at, issueReference: reference, issueReceiptId: event }],
  issueReceipt: { id: event, reference, sourceType: "customer_custody", createdAt: at,
    snapshot: { version: 1, sourceType: "customer_custody", ownership: "customer", eventId: event,
      custodyId: id(1), custodyRevision: 2, orderId: id(1), orderReference: "SO/ACTUAL-ORIGINAL",
      serviceLineId: id(4), garment: "Customer blue silk blouse", instructions: "Shorten sleeves",
      quantity: 1, unit: "piece", customer: { id: id(5), name: "मीरा Shah", phone: "0000006641" },
      karigar: { id: id(7), name: "Fictional tailor" }, location: { id: id(6), name: "Original Main Godown" },
      issuedBy: id(8), issuedAt: at } },
};
async function main() {
  const before = structuredClone(saved), receipt = custodyWorkerReceipt(saved), rows = custodyWorkerReceiptRows(receipt);
  assert.equal(receipt.garment, "Customer blue silk blouse");
  assert.equal(receipt.customer.name, "मीरा Shah");
  assert.equal(receipt.location.name, "Original Main Godown");
  assert.equal(receipt.reference, reference);
  assert.equal(rows.find(r => r.text.includes("Customer blue"))?.text, "Customer blue silk blouse · 1 piece");
  assert(!JSON.stringify(rows).includes("1200"), "Custody quote is not a worker rate/payment");
  assert(!JSON.stringify(rows).includes("0000006641"), "Worker copy does not disclose an unnecessary customer phone");
  assert(!JSON.stringify(rows).includes("Later"), "No mutable/current-master fallback");
  assert.equal(custodyWorkerReceiptUrl(saved), `/api/sales/custody/${id(1)}/worker-receipt?entity=${id(3)}&event=${event}`);
  const bad = (change: (r: CustomerCustodyRecord) => void) => {
    const r = structuredClone(saved); change(r); assert.throws(() => custodyWorkerReceipt(r), /original.*unavailable/);
  };
  bad(r => { r.issueReceipt = null; });
  bad(r => { r.issueReceipt!.reference = "JI-FIGMA-SAMPLE"; });
  bad(r => { r.issueReceipt!.snapshot.custodyId = id(90); });
  bad(r => { r.issueReceipt!.snapshot.orderId = id(90); });
  bad(r => { r.issueReceipt!.snapshot.serviceLineId = id(90); });
  bad(r => { r.issueReceipt!.snapshot.ownership = "merchant"; });
  bad(r => { r.issueReceipt!.snapshot.quantity = 0.5; });
  bad(r => { r.issueReceipt!.snapshot.quantity = 2; });
  bad(r => { r.issueReceipt!.snapshot.unit = "service"; });
  bad(r => { r.issueReceipt!.snapshot.issuedAt = "2026-11-25T10:15:12Z"; });
  bad(r => { r.issueReceipt!.snapshot.custodyRevision = 4; });
  bad(r => { r.issueReceipt!.snapshot.customer = { id: id(90), name: "Foreign" }; });
  bad(r => { r.issueReceipt!.snapshot.karigar = { id: id(7), name: "" }; });
  bad(r => { r.events = []; });
  bad(r => { r.events[0].issueReference = "JI/OTHER"; });
  bad(r => { r.events[0].at = "2026-11-25T10:15:12Z"; });
  const bytes = await customerCustodyWorkerPdf(receipt, "http://localhost:3199");
  const pdf = await PDFDocument.load(bytes);
  assert.equal(pdf.getPageCount(), 1);
  assert.deepEqual(pdf.getPages()[0].getSize(), { width: 420, height: 595 });
  assert.equal(pdf.getCreationDate()?.toISOString(), at);
  assert.equal(pdf.getTitle(), `Customer-property worker receipt ${reference}`);
  const out = "/private/tmp/threadflo-sales-v2-qa/custody-worker-document";
  await mkdir(out, { recursive: true });
  await writeFile(`${out}/worker-receipt.pdf`, bytes);
  const long = { ...receipt, instructions: "Preserve original customer-owned garment and shorten sleeves. ".repeat(145) };
  const longBytes = await customerCustodyWorkerPdf(long, "http://localhost:3199");
  assert((await PDFDocument.load(longBytes)).getPageCount() > 1, "Long original instructions paginate");
  await writeFile(`${out}/worker-receipt-long.pdf`, longBytes);
  await assert.rejects(customerCustodyWorkerPdf({ ...receipt, garment: "Unsupported 🦖" }, "http://localhost:3199"), /additional document font/);
  assert.deepEqual(saved, before);
  console.log("PASS immutable customer-property JI identity/source/date/one-whole-garment guards, no quote/master/phone fallback, full-font Hindi A5 PDF and source-preserving pagination. No database writes.");
}
void main().catch(e => { console.error(e); process.exit(1); });

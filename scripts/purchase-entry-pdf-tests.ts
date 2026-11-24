import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { purchaseEntryPdf } from "../lib/threadflo/purchase-entry-pdf";
import type { VoucherDocument } from "../lib/threadflo/voucher-config";
import { calculate } from "../lib/threadflo/voucher-config";

async function main() {
  const bytes = async (path: string) =>
    new Uint8Array(await readFile(path)).buffer;
  const [manrope, indic, medium] = await Promise.all([
    bytes("public/fonts/threadflo/Manrope-PDF-Regular.ttf"),
    bytes("public/fonts/threadflo/TiroDevanagariHindi-Regular.ttf"),
    bytes("public/fonts/threadflo/Manrope-PDF-Medium.ttf"),
  ]);
  const doc: VoucherDocument = {
    id: "pdf-fixture",
    recordId: "pdf-fixture",
    confirmed: true,
    form: "pe",
    h: {
      vchr: "PUR-1042",
      supplier_name: "Example Textiles",
      supplier_address: "12 Market Road, Kolkata",
      supplier_phone: "98••• •••45",
      supplier_gstin: "As reviewed in supplier details",
      buyer_name: "Example Studio",
      buyer_address: "Business address from store profile",
      buyer_phone: "Phone from store profile",
      buyer_gstin: "GSTIN from store profile",
      bill_no: "EX-1042",
      date: "2026-11-02",
      entry_date: "2026-11-02",
      pos: "West Bengal",
      tax_treatment: "cgst_sgst",
      reverse: false,
      received_at_name: "Main Godown",
      payment_terms: "30 days",
      due_date: "2026-12-02",
    },
    lines: [
      {
        id: "a",
        pid: "p1",
        code: "ET-CK-18",
        name: "Cotton kurta",
        supplierCode: "CK-18",
        qty: 12,
        unit: "pcs",
        rate: 500,
        disc: 0,
        hsn: "6206",
        gst: 5,
        receiptPartitions: JSON.stringify([
          { id: "m", colour: "Navy", size: "M", quantity: 8, location: "main" },
          { id: "l", colour: "Navy", size: "L", quantity: 4, location: "main" },
        ]),
      },
      {
        id: "b",
        pid: "p2",
        code: "ET-KS-07-White-6Y",
        name: "Kids shirt",
        supplierCode: "KS-07",
        qty: 8,
        unit: "pcs",
        rate: 350,
        disc: 0,
        hsn: "6205",
        gst: 5,
        receiptPartitions: JSON.stringify([
          {
            id: "k",
            colour: "White",
            size: "6Y",
            quantity: 8,
            location: "main",
          },
        ]),
      },
    ],
    conf: {},
    history: [],
  };
  const output = "docs/implementation/evidence/purchase/runtime";
  await mkdir(output, { recursive: true });
  const pdf = await purchaseEntryPdf(doc, manrope, indic, medium);
  await writeFile(`${output}/purchase-entry-D01.pdf`, pdf);
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const read = async (data: Uint8Array) => {
    const result = await pdfjs.getDocument({
      data: new Uint8Array(data),
      useSystemFonts: true,
    }).promise;
    const texts = [];
    const entries: Array<{ text: string; x: number; y: number; width: number; size: number; page: number }> = [];
    for (let i = 1; i <= result.numPages; i++) {
      const page = await result.getPage(i),
        content = await page.getTextContent();
      assert.deepEqual(page.view, [0, 0, 595, 842], "A4 document geometry");
      for (const item of content.items) {
        if ("str" in item) {
          assert(
            item.transform[4] >= 25 && item.transform[4] <= 566,
            "Text stays within A4 horizontal bounds",
          );
          assert(
            item.transform[5] > 15 && item.transform[5] < 824,
            "Text stays within A4 vertical bounds",
          );
          texts.push(item.str);
          if (item.str.trim()) entries.push({ text: item.str, x: item.transform[4], y: item.transform[5], width: item.width, size: item.height, page: i });
        }
      }
    }
    return { pages: result.numPages, text: texts.join(" "), entries };
  };
  const rendered = await read(pdf);
  assert.equal(rendered.pages, 1);
  for (const value of [
    "Purchase entry",
    "EX-1042",
    "CK-18",
    "KS-07",
    "6206",
    "6205",
    "9,240.00",
    "No supplier invoice attached",
    "No product photographs attached",
  ])
    assert(rendered.text.includes(value), value);
  assert(
    rendered.text.includes("6,300.00") && rendered.text.includes("2,940.00"),
    "Item amounts include the actual source GST",
  );
  const prepared = rendered.entries.find((entry) => entry.text.startsWith('Prepared by:')),
    received = rendered.entries.find((entry) => entry.text.startsWith('Received by:')),
    approved = rendered.entries.find((entry) => entry.text.startsWith('Approved by:')),
    disclaimer = rendered.entries.find((entry) => entry.text.startsWith('Threadflo-generated')),
    pageCount = rendered.entries.find((entry) => entry.text.includes('Page 1 of 1'));
  assert(prepared && received && approved && disclaimer && pageCount, 'Signoff and actual page-count footer are retained');
  assert.equal(prepared.y, received.y);
  assert.equal(prepared.y, approved.y);
  assert.equal(received.x - prepared.x, 101, 'Signatures keep the compact source column spacing');
  assert.equal(approved.x - received.x, 101);
  assert.equal(prepared.size, 9, 'Signoff uses legible source typography');
  assert(prepared.y > disclaimer.y && Math.abs(pageCount.y - disclaimer.y) <= 1,
    'Actual final-page count sits with the disclaimer below the signoffs');
  assert(!rendered.text.includes('Sample data'), 'Real generated documents do not imply illustrative evidence');
  assert(!rendered.text.includes('Added product photographs'), 'Absent item photographs are not described as added attachments');
  const summaryTaxable = rendered.entries.find((entry) => entry.text === "₹6,000");
  assert(summaryTaxable, "D01 summary uses compact whole rupees");
  const summaryRow = rendered.entries.filter((entry) => entry.y === summaryTaxable.y);
  assert.deepEqual(summaryRow.map((entry) => entry.text), ["6206", "₹6,000", "₹150", "₹150", "₹300"]);
  assert(summaryRow.every((entry) => entry.size === 9), "D01 summary body typography");
  assert(Math.max(...summaryRow.map((entry) => entry.x + entry.width)) <= 216,
    "D01 five-column HSN summary retains the approved compact geometry");
  for (let i = 1; i < summaryRow.length; i++) {
    assert(summaryRow[i].x >= summaryRow[i - 1].x + summaryRow[i - 1].width + 4,
      "Tax summary columns keep separate readable values");
  }
  const fractional = structuredClone(doc);
  fractional.lines = [{ ...doc.lines[0], qty: 1, rate: 123.45, receiptPartitions: undefined }];
  const fractionalText = (await read(await purchaseEntryPdf(fractional, manrope, indic, medium))).text;
  assert(fractionalText.includes("₹123.45") && fractionalText.includes("₹3.09"),
    "Compact HSN formatting preserves paise rather than rounding financial values to rupees");
  const freight=structuredClone(doc);Object.assign(freight.h,{tax_treatment:'igst',freight:1100,freight_gst:5,discount_percent:5,round_off:0.5});freight.lines[0]={...freight.lines[0],qty:11,rate:9900,receiptPartitions:undefined};freight.lines[1]={...freight.lines[1],qty:1,rate:12500,receiptPartitions:undefined};
  const freightText=(await read(await purchaseEntryPdf(freight,manrope,indic,medium))).text;
  for(const amount of ['1,100.00','6,070.00','1,16,430.00','5,821.50','1,22,252.00'])assert(freightText.includes(amount),`Independent freight/discount/GST: ${amount}`);
  const long = structuredClone(doc);
  long.h.supplier_name = "Long supplier name ".repeat(12);
  long.h.remarks = "Long remarks preserved. ".repeat(25);
  long.lines = Array.from({ length: 70 }, (_, i) => ({
    ...doc.lines[i % 2],
    id: `row-${i}`,
    name: `${i + 1} Long item name `.repeat(5),
    supplierCode: `SOURCE-ARTICLE-${i}`,
    qty: 1,
    rate: 123.45,
    receiptPartitions: undefined,
  }));
  long.h.reverse = false;
  const many = await purchaseEntryPdf(long, manrope, indic, medium);
  await writeFile(`${output}/purchase-entry-pagination.pdf`, many);
  const parsed = await read(many);
  assert(parsed.pages > 2);
  assert(
    parsed.text.replace(/[\s-]/g, "").includes("SOURCEARTICLE69"),
    "Last original article is retained even when the PDF extractor separates hyphens",
  );
  assert(
    parsed.text.includes(
      calculate(long, false).net.toLocaleString("en-IN", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }),
    ),
  );
  console.log(
    `PASS approved A4 PDF, source articles, GST-inclusive amounts, manual/source distinction, long wrapping and ${parsed.pages}-page pagination. Render these files for visual inspection.`,
  );
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

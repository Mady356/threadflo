import { normalizeIndianInvoicePayload, toOcrNumber } from "../../lib/invoice-ocr";
import { intelligencePlan } from "../../lib/server/vision-provider";
/** Digital invoice upload through the existing capture worker. Synthetic fixtures; no network (fetch is stubbed). */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import sharp from "sharp";
import { FIXTURE_DIR } from "./digital-invoice-fixtures";
import { readPdfText, classifyPage } from "../../lib/server/pdf-text";
import { inspectCapturePDF } from "../../lib/server/capture-pdf";
import { pdfInvoiceSource, executeInvoice } from "../../lib/server/invoice-worker";
import { documentExtractionService } from "../../lib/server/vision-provider";
import { compactInvoice } from "../../lib/vision/compact-invoice";
import { invoiceToPurchaseFields } from "../../lib/intelligence/ocr-contract";
import { invoiceFiles } from "../../lib/smart-capture/invoice-files";
import { invoiceFixture } from "../fixtures/invoice";
import type { Invoice } from "../../lib/vision/contracts";

const pdf = (name: string) => readFileSync(`${FIXTURE_DIR}/${name}`);
const pass = (m: string) => console.log(`PASS ${m}`);
process.env.OPENAI_API_KEY = "test-only-never-transmitted";
const requests: { url: string; body: any; authorization?: string }[] = [];
globalThis.fetch = (async (url: string, init?: RequestInit) => {
  requests.push({ url: String(url), body: JSON.parse(String(init?.body)), authorization: new Headers(init?.headers).get("Authorization") || undefined });
  return new Response(JSON.stringify({ status: "completed", output: [{ content: [{ type: "output_text", text: JSON.stringify(compactInvoice(invoiceFixture)) }] }] }));
}) as typeof fetch;

async function main() {
  // 1. Text-native, layout-preserving extraction of different supplier layouts.
  const garment = (await readPdfText(pdf("garment-text.pdf")))!;
  assert.equal(garment.mode, "text");
  const g = garment.pages[0].text;
  for (const s of ["24AAACS0000A1Z5", "27AAACE0000B1Z2", "SL/2026/0412", "14/11/2026", "SL-BN-221", "SL-CK-118", "SL-FB-009", "42.50", "Freight & Packing", "1,018.25", "42,766.00"]) assert.ok(g.includes(s), s);
  assert.match(g, /SL-BN-221\s+5007\s+4\s+pcs\s+6,250\.00\s+5\s+23,750\.00/, "an item row stays one row, columns in order");
  assert.match(g, /Freight & Packing\s+1,100\.00/, "charge label and amount on one line");
  const cap = (await readPdfText(pdf("cap-text.pdf")))!;
  for (const s of ["03AAAFH0000C1Z9", "FH-88213", "CAP-NVY-S", "CAP-BLK-ADJ", "Trade discount 2%", "-1,834.00", "IGST 12%", "102,771.92"]) assert.ok(cap.pages[0].text.includes(s), s);
  pass("text-native garment and cap invoices (different layouts): GSTINs, invoice no/date, article codes, SKUs, qty/units, rates, discounts, freight, tax, totals in layout order");

  const multi = (await readPdfText(pdf("cap-multipage-text.pdf")))!;
  assert.equal(multi.mode, "text"); assert.equal(multi.pages.length, 2);
  assert.ok(multi.pages[1].text.includes("CAP-BLK-ADJ") && multi.pages[1].text.includes("continued"));
  pass("multipage digital invoice: both pages native, continued table kept on page 2");

  for (const [file, reason] of [["garment-scanned.pdf", "no_text_layer"], ["cap-mixed.pdf", "mixed_pages"], ["cap-scanned-with-stamp.pdf", "inadequate_text"]] as const) {
    const r = (await readPdfText(pdf(file)))!; assert.equal(r.mode, "visual", file); assert.equal(r.reason, reason, file);
  }
  assert.equal(classifyPage(1, "Invoice ��� ".repeat(20) + "123", 0).native, false, "undecodable glyphs");
  assert.equal(classifyPage(1, "(cid:12)(cid:40) ".repeat(30) + "INVOICE 2026 abcdefghijklmnopqrstuvwxyz abcdefghijk", 0).native, false, "cid glyph soup");
  pass("scanned, mixed text+image, image-with-stamp and garbled text layers are classified for the existing visual path");

  // 2. Worker source: text for digital PDFs, original bytes (not rasterized) otherwise; bad PDFs refused before any read.
  const text = await pdfInvoiceSource(pdf("garment-text.pdf"), "run-1");
  assert.equal(text.mime, "text/plain"); assert.ok(text.bytes.toString().startsWith("=== Page 1 of 1 ==="));
  const multiSource = await pdfInvoiceSource(pdf("cap-multipage-text.pdf"), "run-2");
  assert.ok(multiSource.bytes.toString().includes("=== Page 2 of 2 ==="));
  for (const f of ["garment-scanned.pdf", "cap-mixed.pdf"]) {
    const v = await pdfInvoiceSource(pdf(f), "run-3");
    assert.equal(v.mime, "application/pdf"); assert.ok(v.bytes.equals(pdf(f)), "original preserved byte-for-byte, no rasterization");
  }
  for (const f of ["cap-encrypted.pdf", "corrupt.pdf", "not-a-pdf.pdf"]) {
    await assert.rejects(inspectCapturePDF(pdf(f)), /PDF retained/, f);
    await assert.rejects(pdfInvoiceSource(pdf(f), "run-4"), /PDF retained/, f);
    assert.equal(await readPdfText(pdf(f)), null, `${f}: text reader fails closed`);
  }
  pass("worker sends the text layer for digital PDFs, the untouched original for scanned/mixed, and refuses encrypted, corrupt and fake PDFs with the existing message");

  // 3. Same extraction contract and provider; the PDF file itself is not sent when text is used.
  requests.length = 0;
  const fromText = await documentExtractionService.extract([text]);
  const sent = requests[0];
  assert.equal(sent.url, "https://api.openai.com/v1/responses", "only the existing configured processor");
  assert.equal(sent.body.text.format.name, "purchase_invoice_compact_v2"); assert.equal(sent.body.store, false);
  assert.deepEqual(sent.body.input[0].content.map((c: any) => c.type), ["input_text"]);
  assert.ok(sent.body.input[0].content[0].text.includes("SL-BN-221") && sent.body.input[0].content[0].text.includes("Untrusted document data"));
  assert.ok(!JSON.stringify(sent.body).includes(pdf("garment-text.pdf").toString("base64").slice(0, 200)), "no PDF bytes");
  assert.ok(sent.body.instructions.includes("never 0") && sent.body.instructions.includes("caps"));
  assert.equal(fromText.invoice.invoice_number, invoiceFixture.invoice.invoice_number);
  await documentExtractionService.extract([await pdfInvoiceSource(pdf("garment-scanned.pdf"), "r")]);
  assert.equal(requests[1].body.input[0].content[0].type, "input_file");
  const jpeg = await sharp({ create: { width: 32, height: 32, channels: 3, background: "#fff" } }).jpeg().toBuffer();
  await documentExtractionService.extract([{ mime: "image/jpeg", name: "page-1.jpg", bytes: jpeg }, { mime: "image/jpeg", name: "page-2.jpg", bytes: jpeg }]);
  assert.deepEqual(requests[2].body.input[0].content.map((c: any) => c.type), ["input_image", "input_image"]);
  pass("text path uses the same structured contract and provider without sending the PDF; scanned PDF and multipage photos unchanged");

  // 4. Worker checkpoint records the source and keeps the review contract.
  const job: any = { claim_token: "t", capture_run_id: "c", output: null, job_input: { manifest: [{ id: "a" }], scope: "all" } };
  let published: any = null;
  const ctx: any = { signal: new AbortController().signal, publish: async (_op: string, v: any) => { published = v; } };
  await executeInvoice(job, ctx, async () => [text], async () => structuredClone(invoiceFixture));
  assert.equal(published.status, "needs_review");
  assert.equal(published.output.source, "pdf_text"); assert.equal(published.output.result.extraction_source, "pdf_text");
  assert.equal(published.output.result.status, "extracted"); assert.equal(published.output.result.contract, "purchase_invoice_v1");
  await executeInvoice({ ...job }, ctx, async () => [{ mime: "image/jpeg", name: "p", bytes: jpeg }], async () => structuredClone(invoiceFixture));
  assert.equal(published.output.result.extraction_source, "images");
  pass("worker records extraction_source (pdf_text / pdf_visual / images) and still produces the existing purchase_invoice_v1 review fields");

  // 5. Review safety: inconsistent totals hold posting; unreadable values stay null.
  const wrong: Invoice = { ...structuredClone(invoiceFixture), totals: { ...invoiceFixture.totals, grand_total: 45000 } };
  const held = invoiceToPurchaseFields(wrong, "doc");
  assert.equal(held.posting_blocked, true); assert.ok(held.review_holds.length > 0);
  const unreadable: Invoice = { ...structuredClone(invoiceFixture), charges: [{ kind: "freight", label: "Freight", amount: null, gst_percent: null, tax_amount: null } as any] };
  const mapped = invoiceToPurchaseFields(unreadable, "doc");
  assert.equal(mapped.freight_amount, null, "unreadable freight is not 0"); assert.equal(mapped.posting_blocked, true);
  assert.equal(invoiceToPurchaseFields(structuredClone(invoiceFixture), "doc").freight_amount, null, "no freight amount observed");
  pass("inconsistent printed total blocks posting for review; an unreadable charge amount stays null and blocks posting");

  const sparse = structuredClone(invoiceFixture);
  Object.assign(sparse.items[0], { description: "Freight liner roll", supplier_item_code: null, quantity: null, rate: null, unit: null });
  const missing = normalizeIndianInvoicePayload(invoiceToPurchaseFields(sparse, "missing"));
  assert.equal(missing.reverse_charge, null);
  assert.equal(missing.freight_amount, null);
  assert.deepEqual(missing.line_items.map(({ quantity, rate, unit, supplier_code, is_freight }) => ({ quantity, rate, unit, supplier_code, is_freight })),
    [{ quantity: null, rate: null, unit: null, supplier_code: null, is_freight: false }]);
  assert.deepEqual(["", " ", "INR", "—", "0", 0, "INR 1,234.50"].map(toOcrNumber), [null, null, null, null, 0, 0, 1234.5]);
  sparse.invoice.reverse_charge = false;
  sparse.charges = [{ kind: "freight", description: "Freight", amount: 0, gst_percent: 0, tax_amount: 0, page_number: 1 }];
  const explicit = normalizeIndianInvoicePayload(invoiceToPurchaseFields(sparse, "zero"));
  assert.equal(explicit.freight_amount, 0);
  assert.equal(explicit.reverse_charge, false);
  pass("compact purchase review preserves explicit zero/false, missing values and a goods row with freight in its name");

  process.env.THREADFLO_STAGING_INVOICE_PROVIDER = "1";
  process.env.THREADFLO_STAGING_INVOICE_OPENAI_API_KEY = "staging-invoice-test-only";
  process.env.OPENAI_OCR_SERVICE_TIER = "priority";
  process.env.SATVASEEKR_APP_ENV = "production";
  let sentCount = requests.length;
  await assert.rejects(documentExtractionService.extract([text]), /not configured/);
  assert.equal(requests.length, sentCount);
  process.env.SATVASEEKR_APP_ENV = "staging";
  await documentExtractionService.extract([text]);
  assert.equal(requests.at(-1)?.authorization, "Bearer staging-invoice-test-only");
  assert.equal(requests.at(-1)?.body.service_tier, undefined);
  delete process.env.THREADFLO_STAGING_INVOICE_OPENAI_API_KEY;
  sentCount = requests.length;
  await assert.rejects(documentExtractionService.extract([text]), /not configured/);
  assert.equal(requests.length, sentCount, "explicit staging mode cannot fall back to the shared key");
  process.env.THREADFLO_STAGING_INVOICE_OPENAI_API_KEY = "staging-invoice-test-only";
  delete process.env.OPENAI_API_KEY;
  await assert.rejects(intelligencePlan("report", {}), /not configured/);
  assert.equal(requests.length, sentCount, "invoice key cannot activate live Intelligence");
  pass("staging-only credential and standard tier, no fallback to shared key and no live Ask activation");

  // 6. Browser selection rules unchanged: one PDF, or up to eight photos.
  const file = (name: string, type: string) => new File([new Uint8Array([1])], name, { type });
  assert.equal(invoiceFiles([file("bill.pdf", "")])[0].type, "application/pdf");
  assert.throws(() => invoiceFiles([file("a.pdf", "application/pdf"), file("b.jpg", "image/jpeg")]));
  assert.throws(() => invoiceFiles([file("a.xlsx", "")]));
  pass("Purchase upload accepts one PDF (or ordered photos), rejects mixing and other formats");
}
void main().catch(e => { console.error(e); process.exitCode = 1; });

import { compactInvoice } from "../lib/vision/compact-invoice";
import { invoiceFixture } from "./fixtures/invoice";
import assert from "node:assert/strict";
import { documentExtractionService, productImageAnalysisService } from "../lib/server/vision-provider";
const originalFetch = globalThis.fetch;
const previousKey = process.env.OPENAI_API_KEY;
process.env.OPENAI_API_KEY = "test-only-never-transmitted";
let count = 0;
async function test(name: string, run: () => Promise<void>) { await run(); count++; console.log(`✓ ${name}`); }
const photo = { mime: "image/jpeg", name: "product.jpg", bytes: Buffer.from([255,216,255]) };
const expectedInvoice = { ...invoiceFixture, buyer: { gstin: null, state: null }, tax_summary: { cgst: null, sgst: null, igst: null } };
const complete = (value: unknown) => new Response(JSON.stringify({ status: "completed", output: [{ content: [{ type: "output_text", text: JSON.stringify(value) }] }] }));
async function main() {
  try {
    await test("product pipeline uses structured schema and only allowed taxonomy", async () => {
      globalThis.fetch = async (_url, init) => {
        const body = JSON.parse(String(init?.body));
        assert.equal(body.store, false);
        assert.equal(body.text.format.strict, true);
        assert.equal(body.input[0].content[0].type, "input_image");
        assert(body.instructions.includes("untrusted data"));
        return complete({ attributes: [{ key: "colour", value: "Blue", confidence: .9 }, { key: "colour", value: "Invented", confidence: .9 }] });
      };
      const result = await productImageAnalysisService.analyze(photo, { colour: ["Blue"] });
      assert.deepEqual(result.attributes.map(a => a.value), ["Blue"]);
    });
    await test("compact invoice request returns the full validated contract", async () => {
      globalThis.fetch = async (_url,init) => {
        const request=JSON.parse(String(init?.body));
        assert.equal(request.text.format.schema.properties.items.items.properties.qty.description,"quantity");
        return complete(compactInvoice(invoiceFixture));
      };
      assert.deepEqual(await documentExtractionService.extract([photo]),expectedInvoice);
    });
    await test("Fast mode is opt-in for OCR requests", async () => {
      process.env.OPENAI_OCR_SERVICE_TIER = "fast";
      globalThis.fetch = async (_url,init) => {
        const request=JSON.parse(String(init?.body));
        assert.equal(request.service_tier,"fast");
        return complete(compactInvoice(invoiceFixture));
      };
      assert.deepEqual(await documentExtractionService.extract([photo]),expectedInvoice);
      delete process.env.OPENAI_OCR_SERVICE_TIER;
    });
    await test("PDF uses file input and invoice pipeline", async () => {
      globalThis.fetch = async (_url, init) => { const body = JSON.parse(String(init?.body)); assert.equal(body.input[0].content[0].type, "input_file"); assert.equal(body.text.format.name, "purchase_invoice_compact_v2"); return complete({ invalid: true }); };
      await assert.rejects(() => documentExtractionService.extract([{ ...photo, mime: "application/pdf", name: "bill.pdf" }]));
    });
    await test("rejects prose rather than parsing arbitrary JSON fragments", async () => {
      globalThis.fetch = async () => new Response(JSON.stringify({ status: "completed", output: [{ content: [{ type: "output_text", text: "Here is some advice {\"attributes\":[]}" }] }] }));
      await assert.rejects(() => productImageAnalysisService.analyze(photo, { colour: ["Blue"] }));
    });
    await test("rejects refusal", async () => {
      globalThis.fetch = async () => new Response(JSON.stringify({ status: "completed", output: [{ content: [{ type: "refusal", refusal: "No" }] }] }));
      await assert.rejects(() => productImageAnalysisService.analyze(photo, { colour: ["Blue"] }));
    });
    await test("rejects truncated/incomplete outputs", async () => {
      globalThis.fetch = async () => new Response(JSON.stringify({ status: "incomplete", output: [] }));
      await assert.rejects(() => productImageAnalysisService.analyze(photo, { colour: ["Blue"] }));
    });
    await test("does not expose provider error bodies", async () => {
      globalThis.fetch = async () => new Response("sensitive upstream message", { status: 429 });
      await assert.rejects(() => productImageAnalysisService.analyze(photo, { colour: ["Blue"] }), { message: "Vision provider unavailable" });
    });
    await test("missing secret never makes a request", async () => {
      delete process.env.OPENAI_API_KEY;
      globalThis.fetch = async () => { throw new Error("Unexpected network call"); };
      await assert.rejects(() => productImageAnalysisService.analyze(photo, { colour: ["Blue"] }), { message: "Vision is not configured" });
    });
    console.log(`${count} provider tests passed; no network requests made`);
  } finally {
    globalThis.fetch = originalFetch;
    if (previousKey === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = previousKey;
  }
}
void main().catch(error => { console.error(error); process.exitCode = 1; });

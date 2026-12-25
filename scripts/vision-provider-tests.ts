import sharp from 'sharp';
import {emptyInvoiceTransport} from '../lib/vision/contracts';
import { compactInvoice } from "../lib/vision/compact-invoice";
import { invoiceFixture } from "./fixtures/invoice";
import assert from "node:assert/strict";
import { documentExtractionService, productImageAnalysisService } from "../lib/server/vision-provider";
const originalFetch = globalThis.fetch;
const previousKey = process.env.OPENAI_API_KEY;
const previousTier = process.env.OPENAI_OCR_SERVICE_TIER;
process.env.OPENAI_API_KEY = "test-only-never-transmitted";
let count = 0;
async function test(name: string, run: () => Promise<void>) { await run(); count++; console.log(`✓ ${name}`); }
const photo:{mime:string;name:string;bytes:Buffer} = { mime: "image/jpeg", name: "product.jpg", bytes: Buffer.alloc(0) };
const expectedInvoice = {...invoiceFixture,supplier:{email:null,...invoiceFixture.supplier},invoice:{place_of_supply:null,irn:null,reverse_charge:null,...invoiceFixture.invoice},buyer:{gstin:null,state:null,name:null,address:null,...invoiceFixture.buyer},transport:{...emptyInvoiceTransport,freight_payer:null,...invoiceFixture.transport},remarks:invoiceFixture.remarks??null,charges:invoiceFixture.charges||[],tax_summary:invoiceFixture.tax_summary||{cgst:null,sgst:null,igst:null}};
const complete = (value: unknown) => new Response(JSON.stringify({ status: "completed", output: [{ content: [{ type: "output_text", text: JSON.stringify(value) }] }] }));
async function main() {
  try {
    // Valid synthetic JPEG, generated in memory. No customer photo or external request.
    photo.bytes=await sharp({create:{width:64,height:64,channels:3,background:'#2266cc'}}).jpeg().toBuffer();
    await test("product pixels use only the allowed taxonomy without a provider request", async () => {
      globalThis.fetch=async()=>{throw Error('Unexpected external request');};
      const result=await productImageAnalysisService.analyze(photo,{colour:['blue']});
      assert.deepEqual(result.attributes.map(a=>a.value),['blue']);
      assert.deepEqual((await productImageAnalysisService.analyze(photo,{colour:['red']})).attributes,[]);
    });
    await test("invalid product image is rejected",async()=>{
      await assert.rejects(()=>productImageAnalysisService.analyze({...photo,bytes:Buffer.from([255,216,255])},{colour:['blue']}));
    });
    await test("compact invoice request returns the full validated contract", async () => {
      globalThis.fetch = async (_url,init) => {
        const request=JSON.parse(String(init?.body));
        assert.equal(request.store,false);assert.equal(request.text.format.strict,true);assert.equal(request.input[0].content[0].type,"input_image");assert.ok(request.instructions.includes("untrusted data"));
        assert.equal(request.text.format.schema.properties.items.items.properties.qty.description,"quantity");
        return complete(compactInvoice(invoiceFixture));
      };
      assert.deepEqual(await documentExtractionService.extract([photo]),expectedInvoice);
    });
    await test("a retiring or missing model setting reads with the current one; an explicit current one is kept", async () => {
      const seen:unknown[]=[];
      globalThis.fetch=async(_url,init)=>{const request=JSON.parse(String(init?.body));seen.push([request.model,request.reasoning?.effort??null]);return complete(compactInvoice(invoiceFixture));};
      const before=[process.env.OPENAI_VISION_MODEL,process.env.OPENAI_OCR_MODEL];
      for(const [vision,ocr] of [["",""],["","gpt-4.1-mini"],["gpt-4o-2024-08-06","gpt-6.2-sol"],["gpt-5.4-mini",""]]){process.env.OPENAI_VISION_MODEL=vision;process.env.OPENAI_OCR_MODEL=ocr;await documentExtractionService.extract([photo]);}
      ["OPENAI_VISION_MODEL","OPENAI_OCR_MODEL"].forEach((name,i)=>{if(before[i]===undefined)delete process.env[name];else process.env[name]=before[i];});
      assert.deepEqual(seen,[["gpt-6.1-terra","low"],["gpt-6.1-terra","low"],["gpt-6.2-sol","low"],["gpt-5.4-mini",null]]);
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
      await assert.rejects(() => documentExtractionService.extract([photo]));
    });
    await test("rejects refusal", async () => {
      globalThis.fetch = async () => new Response(JSON.stringify({ status: "completed", output: [{ content: [{ type: "refusal", refusal: "No" }] }] }));
      await assert.rejects(() => documentExtractionService.extract([photo]));
    });
    await test("rejects truncated/incomplete outputs", async () => {
      globalThis.fetch = async () => new Response(JSON.stringify({ status: "incomplete", output: [] }));
      await assert.rejects(() => documentExtractionService.extract([photo]));
    });
    await test("does not expose provider error bodies", async () => {
      globalThis.fetch = async () => new Response("sensitive upstream message", { status: 429 });
      await assert.rejects(() => documentExtractionService.extract([photo]), { message: "Vision provider unavailable" });
    });
    await test("missing secret never makes a request", async () => {
      delete process.env.OPENAI_API_KEY;
      globalThis.fetch = async () => { throw new Error("Unexpected network call"); };
      await assert.rejects(() => documentExtractionService.extract([photo]), { message: "Vision is not configured" });
    });
    console.log(`${count} provider tests passed; no network requests made`);
  } finally {
    globalThis.fetch = originalFetch;
    if(previousTier===undefined)delete process.env.OPENAI_OCR_SERVICE_TIER;else process.env.OPENAI_OCR_SERVICE_TIER=previousTier;
    if (previousKey === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = previousKey;
  }
}
void main().catch(error => { console.error(error); process.exitCode = 1; });

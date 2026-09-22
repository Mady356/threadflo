import assert from "node:assert/strict";
import { boundedBody, documentFor, storeDocument, type VisionContext } from "../lib/server/vision-storage";
const noDatabase = {} as VisionContext;
let count = 0;
async function test(name: string, run: () => Promise<void>) { await run(); count++; console.log(`✓ ${name}`); }
async function main() {
  await test("streaming body limit rejects chunked requests without Content-Length", async () => {
    const request = new Request("https://example.test", { method: "POST", body: "abcdef" });
    await assert.rejects(() => boundedBody(request, 3), /too large/);
  });
  await test("bounded JSON preserves valid content", async () => {
    const request = new Request("https://example.test", { method: "POST", body: '{"id":"test"}' });
    assert.deepEqual(await (await boundedBody(request, 100)).json(), { id: "test" });
  });
  await test("rejects spoofed image MIME before storage", async () => {
    await assert.rejects(() => storeDocument(noDatabase, [new File(["<script>bad</script>"], "photo.jpg", { type: "image/jpeg" })], "purchase_invoice"), /JPEG/);
  });
  const photo = () => new File([new Uint8Array([255,216,255,1,2,3])], "page.jpg", { type: "image/jpeg" });
  await test("rejects duplicate page content", async () => {
    await assert.rejects(() => storeDocument(noDatabase, [photo(), photo()], "purchase_invoice"), /appears twice/);
  });
  await test("rejects protected PDFs", async () => {
    await assert.rejects(() => storeDocument(noDatabase, [new File(["%PDF-1.7 /Encrypt"], "locked.pdf", { type: "application/pdf" })], "purchase_invoice"), /protected/);
  });
  await test("product pipeline rejects invoice PDF", async () => {
    await assert.rejects(() => storeDocument(noDatabase, [new File(["%PDF-1.7"], "invoice.pdf", { type: "application/pdf" })], "product_photo"), /JPEG/);
  });
  await test("maximum page limit enforced server-side", async () => {
    await assert.rejects(() => storeDocument(noDatabase, Array.from({ length: 9 }, photo), "purchase_invoice"), /Choose/);
  });
  await test("document lookup always includes authenticated business scope", async () => {
    const filters: Array<[string, string]> = [];
    const query = { select: () => query, eq: (field: string, value: string) => { filters.push([field, value]); return query; }, single: async () => ({ data: null, error: { code: "not_found" } }) };
    const context = { businessId: "business-a", db: { from: () => query } } as unknown as VisionContext;
    await assert.rejects(() => documentFor(context, "00000000-0000-0000-0000-000000000001"), /not found/);
    assert(filters.some(([key, value]) => key === "business_id" && value === "business-a"));
  });
  console.log(`${count} storage boundary tests passed; no database/network used`);
}
void main().catch(error => { console.error(error); process.exitCode = 1; });

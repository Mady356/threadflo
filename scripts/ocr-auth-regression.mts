import assert from "node:assert/strict";
import { POST as readInvoice } from "../app/api/invoices/read/route";
import { POST as confirmInvoice } from "../app/api/invoices/confirm/route";
import { POST as ocrInvoice } from "../app/api/ocr/invoice/route";
import { POST as ocrDocument } from "../app/api/ocr/document/route";
import { POST as ocrPhoto } from "../app/api/ocr/product-photo/route";
import { GET as ocrStatus } from "../app/api/ocr/status/route";
import { POST as ocr } from "../app/api/ocr/route";

process.env.OPENAI_API_KEY = "sk-test-not-a-real-key";

const invoiceBody = new FormData();
invoiceBody.set("file", new File([new Uint8Array([1, 2, 3])], "invoice.pdf", { type: "application/pdf" }));

const handlers = [
  ["POST /api/invoices/read", () => readInvoice(new Request("http://localhost/api/invoices/read", { method: "POST", body: "x" }))],
  ["POST /api/invoices/confirm", () => confirmInvoice(new Request("http://localhost/api/invoices/confirm", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }))],
  ["POST /api/ocr/invoice", () => ocrInvoice(new Request("http://localhost/api/ocr/invoice", { method: "POST", body: invoiceBody }))],
  ["POST /api/ocr/document", () => ocrDocument(new Request("http://localhost/api/ocr/document", { method: "POST", body: "x" }))],
  ["POST /api/ocr/product-photo", () => ocrPhoto(new Request("http://localhost/api/ocr/product-photo", { method: "POST", body: "x" }))],
  ["GET /api/ocr/status", () => ocrStatus()],
  ["POST /api/ocr", () => ocr(new Request("http://localhost/api/ocr", { method: "POST", headers: { "content-type": "application/json" }, body: "{\"kind\":\"invoice\"}" }))],
] as const;

for (const [name, call] of handlers) {
  const response = await call();
  assert.ok([401, 503].includes(response.status), `${name} returned ${response.status}`);
  const body = await response.text();
  assert.equal(/supplier_name|gstin|invoice_number/i.test(body), false, name);
}
console.log("ocr-auth: ok");

import assert from "node:assert/strict";
import { readFile, rm } from "node:fs/promises";
import path from "node:path";
import { sniffedMime } from "../lib/server/invoice-upload";
import { readJsonResponse } from "../lib/threadflo/upload-file";

const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);

assert.equal(sniffedMime(jpeg), "image/jpeg");
assert.equal(sniffedMime(Buffer.from("%PDF-1.4")), "application/pdf");
assert.equal(sniffedMime(Buffer.from("hello")), null);

async function main() {
  const empty = new Response("", { status: 500 });
  await assert.rejects(() => readJsonResponse(empty), /could not be saved/);
  const parsed = await readJsonResponse(new Response(JSON.stringify({ url: "/uploads/a.jpg" }), { status: 200 }));
  assert.equal(parsed.url, "/uploads/a.jpg");

  const { POST } = await import("../app/api/uploads/route");
  const form = new FormData();
  form.set("file", new File([jpeg], "invoice.jpg", { type: "image/jpeg" }));
  const response = await POST(new Request("http://localhost/api/uploads", { method: "POST", body: form }));
  const body = await response.json() as { url?: string; error?: string };
  assert.equal(response.status, 200, body.error);
  assert.match(body.url || "", /^\/uploads\/.+\.jpg$/);
  const saved = await readFile(path.join(process.cwd(), "public", body.url!));
  assert.equal(saved[0], 0xff);
  await rm(path.join(process.cwd(), "public", body.url!));

  const missing = await POST(new Request("http://localhost/api/uploads", { method: "POST", body: new FormData() }));
  const missingBody = await missing.json() as { error?: string };
  assert.equal(missing.status, 400);
  assert.match(missingBody.error || "", /No file uploaded/);
  console.log("upload pipeline tests passed");
}

void main();

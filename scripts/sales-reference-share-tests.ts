import assert from "node:assert/strict";
import { salesVisitShareAdapter } from "../lib/share/adapters/sales-visit";
import type { VisitRecord } from "../lib/threadflo/sales-visit";

async function main() {
  const url = "/api/sales/media?id=20000000-0000-4000-8000-000000000001";
  const record = { id: "sale", invoice_number: "SAL/1", document: { document: { h: { customer_name: "Fixture" } } }, lines: [
    { id: "one", snapshot: { code: "K1", name: "Kurta", service: "Hem", reference: url } },
    { id: "two", snapshot: { code: "K2", name: "Other", reference: "https://untrusted.invalid/file" } },
  ] } as unknown as VisitRecord;
  const adapter = salesVisitShareAdapter(record);
  assert.equal(adapter.options.find(o => o.id === "references")?.assets?.length, 1);
  const original = globalThis.fetch;
  let calls = 0;
  try {
    globalThis.fetch = async (input) => { assert.equal(input, url); calls++; return new Response("%PDF-fixture", { headers: { "Content-Type": "application/pdf" } }); };
    const result = await adapter.prepare({ optionId: "references", assetIds: ["one"] } as any, new AbortController().signal);
    assert.equal(calls, 1);
    assert.equal(result.files.length, 1);
    assert.match(result.files[0].name, /Item1_K1_reference\.pdf$/);
    assert.equal(result.files[0].type, "application/pdf");
    const empty = await adapter.prepare({ optionId: "references", assetIds: ["two"] } as any, new AbortController().signal);
    assert.equal(empty.files.length, 0);
    assert.equal(calls, 1);
    globalThis.fetch = async () => new Response("denied", { status: 403 });
    await assert.rejects(adapter.prepare({ optionId: "references", assetIds: ["one"] } as any, new AbortController().signal), /could not be loaded/);
  } finally { globalThis.fetch = original; }
  console.log("PASS selected alteration reference sharing: private URL only, item-labelled PDF, excluded files not fetched, authorization failure surfaced");
}
main().catch(error => { console.error(error); process.exitCode = 1; });

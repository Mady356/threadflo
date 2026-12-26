import assert from "node:assert/strict";
import test from "node:test";
import { invoiceFixture } from "../fixtures/invoice";
import { facts, fromCsv, score, toCsv } from "./score";

test("a sheet survives a round trip, and only real mistakes count", () => {
  const rows = facts("one, bill.jpg", { ...invoiceFixture, supplier: { ...invoiceFixture.supplier, name: '=SUM("x")' } });
  const back = fromCsv(toCsv(rows).replaceAll("\n", "\r\n"));
  assert.equal(back.length, rows.length); assert.equal(back[0].file, "one, bill.jpg"); assert.equal(back[0].read, `'=SUM("x")`);
  const right = (field: string, value: string) => { back.find((r) => r.field === field)!.right = value; };
  right("Bill total", "₹17,010.00"); right("Bill number", "rt/9217"); // the same thing, written differently
  right("Item 1 quantity", "40"); right("Supplier GSTIN", "-");
  const out = score(back);
  assert.match(out, /Bills: 1\. Read with no mistake at all: 0\./); assert.match(out, /Bill total +1 of 1/); assert.match(out, /Item quantity +0 of 1/); assert.match(out, /Supplier GSTIN +0 of 1/);
  assert.match(out, /Everything +10 of 12 \(83%\)/); assert.ok(!out.includes("17,010") && !out.includes("SUM"));
});

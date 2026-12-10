import { test } from "node:test";
import assert from "node:assert/strict";
import { csvHeaders, parseCashFile } from "../lib/intelligence/cash-reconciliation/import-format.ts";
const bank = (row) => csvHeaders.bank + "\r\n" + row;
test("keeps quoted account names and exact paise, including credits without settlement references", () => {
  const [row] = parseCashFile(
    "bank",
    "\uFEFF" + bank('"Bank, A","Courier ""A""",001,,2024-02-29,999999999999999.99') + "\r\n",
  );
  assert.equal(row.bank, "Bank, A");
  assert.equal(row.provider, 'Courier "A"');
  assert.equal(row.credit, "99999999999999999");
  assert.equal(row.record, "001");
  assert.equal(row.reference, "");
});
test("rejects invalid sources, quoting, amounts, dates and oversized imports", () => {
  for (const line of [
    "a,b,c,d,2026-02-29,1",
    "a,b,c,d,2026-01-01,-1",
    "a,b,c,d,2026-01-01,1.009",
    'a,"broken,c,d,2026-01-01,1',
    "a,b,,d,2026-01-01,1",
    "a,b,c,d,2026-01-01,0",
  ]) {
    assert.throws(() => parseCashFile("bank", bank(line)));
  }
  assert.throws(() => parseCashFile("cod", csvHeaders.cod + "\na,b,id,ref,2026-01-01,ord,10,11"));
  assert.throws(() => parseCashFile("bank", bank("a,b,c,d,2026-01-01,1\n".repeat(201))));
  assert.throws(() => parseCashFile("bank", "x".repeat(131073)));
});

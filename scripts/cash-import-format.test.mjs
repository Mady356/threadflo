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

test("parses the synthetic courier allocation report without promoting a planned payout", async () => {
  const { readFile } = await import("node:fs/promises");
  const csv = await readFile(new URL("./research/fixtures/logistics/reports/cod-remittance.csv", import.meta.url), "utf8");
  const accounts = { bank: "Demo INR account", provider: "Demo courier" };
  const [paid, pending] = parseCashFile("cod_allocations", csv, accounts);
  assert.deepEqual(
    [paid.shipment, paid.allocation, paid.collected, paid.awaiting, paid.deduction, paid.remittanceAmount, paid.status, paid.reference, paid.line],
    ["900000000001", "SYN-COD-ALLOC-01", "150000", "50000", "2000", "98000", "completed", "SYN-UTR-01", 2],
  );
  assert.deepEqual(
    [pending.shipment, pending.allocation, pending.awaiting, pending.remittanceAmount, pending.status, pending.date, pending.reference, pending.line],
    [paid.shipment, "SYN-COD-ALLOC-02", "50000", "30000", "pending", null, null, 3],
  );
  assert.throws(() => parseCashFile("cod_allocations", csv));
  assert.throws(() => parseCashFile("cod_allocations", csv.replace("SYN-COD-ALLOC-02", ""), accounts));
  const [unknown] = parseCashFile("cod_allocations", csvHeaders.cod_allocations +
    "\nALLOC,AWB,1500,1500,,REM,20,,,,", accounts);
  assert.deepEqual([unknown.awaiting, unknown.remittanceAmount, unknown.status], [null, null, null]);
});

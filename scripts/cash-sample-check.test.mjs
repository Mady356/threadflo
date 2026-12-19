import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { analyzeSample, parseCsv } from "./cash-sample-check.ts";

const dir = new URL("./research/fixtures/logistics/palitu-sample/", import.meta.url);
const read = async (name) => ({ name, text: await readFile(new URL(name, dir), "utf8") });
const accounts = { bank: "Synthetic INR", provider: "Synthetic courier" };
const load = async () => JSON.parse((await read("mapping.json")).text);

test("maps two overlapping exports and one bank credit without reading personal columns", async () => {
  const map = await load();
  const a = analyzeSample([await read("courier-export-1.csv"), await read("courier-export-2.csv")], await read("bank-credit.csv"), map, accounts);
  assert.deepEqual(a.parseErrors, []);
  assert.deepEqual(a.files[0].ignored, ["Order ID", "Customer Name", "Customer Phone", "Delivery Address"]);
  assert.deepEqual([a.bank.credits, a.bank.skipped], [1, 1]);
  assert.ok(!a.normalized.couriers.join().includes("Test Buyer") && !a.normalized.bank.includes("TEST BUYER"));
  assert.deepEqual(a.transitions.map(t => [t.allocation, t.change]), [
    ["SYN-PAY-01", "repeated, shipment balance restated"],
    ["SYN-PAY-02", "pending → completed"],
    ["SYN-PAY-03", "repeated unchanged"],
    ["SYN-PAY-04", "new in later export"],
  ]);
  assert.deepEqual(a.payouts.find(p => p.remittance === "SYN-REM-02"), {
    remittance: "SYN-REM-02", reference: "SYN-UTR-0102", expected: "30000", credited: "30000", result: "matches",
  });
  // ₹1,500 collected once across three installments; balance from the latest completion (11 Nov).
  assert.deepEqual(a.shipments[0], { shipment: "900000000101", installments: 3, collected: "150000", balance: "20000" });
  assert.deepEqual(a.findings, []);
});

test("flags a repeated file, a shared bank reference and a reused allocation ID", async () => {
  const map = await load();
  const one = await read("courier-export-1.csv");
  const repeated = analyzeSample([one, { ...one, name: "copy.csv" }], await read("bank-credit.csv"), map, accounts);
  assert.equal(repeated.findings.filter(f => f.kind === "repeated_file").length, 1);
  assert.ok(repeated.transitions.every(t => t.change === "repeated unchanged"));

  const shared = analyzeSample([one, await read("courier-export-2-shared-utr.csv")], await read("bank-credit-shared-utr.csv"), map, accounts);
  assert.deepEqual(shared.findings.map(f => [f.kind, f.ids]), [["ambiguous_reference", ["SYN-UTR-0102", "SYN-REM-02", "SYN-REM-04"]]]);
  assert.deepEqual(shared.payouts.filter(p => p.reference === "SYN-UTR-0102").map(p => p.result), ["reference shared, needs review", "reference shared, needs review"]);

  const reused = { name: "reused.csv", text: one.text.replace("SYN-PAY-03,900000000102", "SYN-PAY-01,900000000102") };
  const r = analyzeSample([one, reused], await read("bank-credit.csv"), map, accounts);
  assert.ok(r.findings.some(f => f.kind === "ambiguous_allocation" && f.ids[0] === "SYN-PAY-01"));
});

test("reports missing required columns and keeps importer validation", async () => {
  const map = await load();
  const one = await read("courier-export-1.csv");
  const noAwb = { name: "no-awb.csv", text: one.text.replace("Payout ID,AWB,", "Payout ID,Waybill,") };
  const a = analyzeSample([noAwb, one], await read("bank-credit.csv"), map, accounts);
  assert.deepEqual(a.files[0].missing, ["AWB Number"]);
  assert.match(a.parseErrors[0], /no-awb\.csv: Row 2: Allocation ID, AWB and remittance number are required/);
  assert.deepEqual(parseCsv('a,"b,""c"""\r\n\r\n1,"2\n3"\n'), [["a", 'b,"c"'], ["1", "2\n3"]]);
});

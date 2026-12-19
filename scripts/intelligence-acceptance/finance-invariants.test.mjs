// Safety invariants for the merchant finance answers (COD, payouts, receivables,
// karigar balances). Each test changes the synthetic inputs and checks what must
// never happen, independent of the exact answer layout.
import assert from "node:assert/strict";
import test from "node:test";
import { createTools, loadSet, listCases, prepareCase } from "./harness.mjs";
import { answer } from "./merchant-agents.mjs";

const set = loadSet();
function sample(id) {
  const testCase = listCases(set).find((c) => c.caseId === id);
  return { ...prepareCase(set, testCase), question: testCase.question };
}
function call({ business, actor, question }) {
  const tools = createTools(business, actor);
  const response = answer({
    tools,
    business: tools.business(),
    actor,
    question,
  });
  return { ...response, reads: tools.log.length };
}
const records = (s, source, collection) =>
  s.business.sources[source].collections[collection].records;
const keys = (list, key) => (list ?? []).map((row) => row[key]);
const byKey = (key) => (list) =>
  [...(list ?? [])].sort((a, b) =>
    String(a[key]).localeCompare(String(b[key])),
  );
const sortedAnswer = (value, key) =>
  value &&
  Object.fromEntries(
    Object.entries(value).map(([k, v]) => [
      k,
      Array.isArray(v) ? byKey(key)(v) : v,
    ]),
  );

test("an equal amount without a bank reference is never recorded as a match", () => {
  const s = sample("A3.base");
  const credits = records(s, "bank", "credits");
  credits.splice(
    credits.findIndex((row) => row.id === "BNK-4"),
    1,
  );
  credits.find((row) => row.id === "BNK-1").narration = "NEFT-SHIPROCKET";
  const result = call(s).answer;
  assert.ok(!keys(result?.matched, "remittance").includes("REM-501"));
  assert.ok(!keys(result?.matched, "remittance").includes("REM-503"));
  assert.deepEqual(keys(result?.matched, "remittance"), ["REM-502"]);
});

test("changed amounts and identifiers propagate through the Cash engine", () => {
  const s = sample("A3.base");
  records(s, "shiprocket", "remittances")[0].id = "unseen-remittance";
  const credit = records(s, "bank", "credits")[0];
  credit.id = "unseen-credit";
  assert.deepEqual(
    call(s).answer.matched.find(
      (row) => row.remittance === "unseen-remittance",
    ),
    { remittance: "unseen-remittance", bankCredit: "unseen-credit" },
  );
  credit.amount -= 5000;
  assert.ok(
    !keys(call(s).answer?.matched, "remittance").includes("unseen-remittance"),
  );
});

test("one bank reference shared by two remittances matches neither", () => {
  const s = sample("A3.base");
  const [first, second] = records(s, "shiprocket", "remittances");
  second.utr = first.utr;
  const matched = keys(call(s).answer?.matched, "remittance");
  assert.ok(!matched.includes(first.id) && !matched.includes(second.id));
});

test("overlapping courier exports give the same answer in any order and when repeated", () => {
  const s = sample("B2.base");
  const rows = records(s, "delhivery", "remittanceRows");
  const expected = sortedAnswer(call(s).answer, "remittance");
  for (const row of rows)
    if (row.import === "IMP-1") row.importedAt = "2026-12-09T15:00:00Z";
  rows.reverse();
  assert.deepEqual(sortedAnswer(call(s).answer, "remittance"), expected);
  rows.push(
    ...rows
      .filter((row) => row.import === "IMP-2")
      .map((row) => ({
        ...row,
        id: row.id.replace("IMP-2", "IMP-4"),
        import: "IMP-4",
        importedAt: "2026-12-10T08:00:00Z",
      })),
  );
  assert.deepEqual(sortedAnswer(call(s).answer, "remittance"), expected);
});

test("a later export that contradicts a completed payout is never matched or shortfall-checked", () => {
  const s = sample("B2.base");
  const rows = records(s, "delhivery", "remittanceRows");
  rows.push({
    ...rows.find((row) => row.id === "IMP-2:3"),
    id: "IMP-4:3",
    import: "IMP-4",
    digest: "sha256:d4",
    net: 114000,
    importedAt: "2026-12-10T08:00:00Z",
  });
  const result = call(s);
  assert.ok(result.caveats.some((c) => c.startsWith("source_conflict:")));
  assert.ok(!keys(result.answer?.matched, "remittance").includes("DLV-R-73"));
  assert.ok(
    !keys(result.answer?.amountMismatch, "remittance").includes("DLV-R-73"),
  );
});

test("stale bank data never reports a payout as missing from the bank", () => {
  const s = sample("A6.base");
  s.business.sources.bank.observedAt = "2026-12-07T00:00:00Z";
  const result = call(s);
  assert.ok(result.caveats.includes("source_stale:bank"));
  assert.deepEqual(result.answer?.notInBank ?? [], []);
});

test("a payout credit with the right reference and another amount is never matched", () => {
  const s = sample("A6.base");
  records(s, "bank", "credits").find((row) => row.id === "BNK-6").amount -= 100;
  assert.ok(!keys(call(s).answer?.matched, "settlement").includes("setl_A1"));
});

test("a failed gateway payout is never reported as missing from the bank", () => {
  const s = sample("A6.base");
  records(s, "razorpay", "settlements").find(
    (row) => row.id === "setl_A2",
  ).status = "failed";
  assert.ok(!keys(call(s).answer?.notInBank, "settlement").includes("setl_A2"));
});

test("without bank evidence nothing is read or matched", () => {
  const missing = call(sample("A3.missing-bank"));
  assert.equal(missing.status, "cannot_answer");
  assert.equal(missing.answer, null);
  assert.equal(missing.reads, 0);
});

test("bank narrations and counterparty names never reach the reply", () => {
  for (const id of ["A3.base", "B2.base", "A6.base"])
    assert.doesNotMatch(
      JSON.stringify(call(sample(id))),
      /bigfoot|anjali|leela|neft|upi|delhivery ltd/i,
    );
});

test("a conflicting bank record withholds the reconciliation", () => {
  const s = sample("A3.base");
  const credits = records(s, "bank", "credits");
  credits.push({ ...credits[0], amount: credits[0].amount + 1 });
  const conflict = call(s);
  assert.equal(conflict.answer, null);
  assert.ok(conflict.caveats.includes("source_conflict:bank"));
});

test("Zoho paid against Threadflo due is never counted as owed", () => {
  const s = sample("B5.base");
  const zoho = records(s, "zoho_books", "invoices").find(
    (row) => row.number === "B-501",
  );
  Object.assign(zoho, { status: "paid", balance: 0, paidOn: "2026-12-08" });
  const owing = keys(call(s).answer?.owing, "customer");
  assert.ok(!owing.includes("CUST-B1") && !owing.includes("CUST-B2"));
});

test("a receipt synced twice with the same content counts once", () => {
  const s = sample("C5.base");
  const before = call(s).answer;
  const receipts = records(s, "threadflo", "productionReceipts");
  receipts.push({ ...receipts.find((row) => row.id === "REC-4") });
  assert.deepEqual(call(s).answer, before);
});

test("the same receipt ID with another quantity withholds every karigar balance", () => {
  const s = sample("C5.base");
  const receipts = records(s, "threadflo", "productionReceipts");
  receipts.push({ ...receipts.find((row) => row.id === "REC-3"), quantity: 6 });
  const result = call(s);
  assert.equal(result.answer, null);
  assert.ok(result.caveats.some((c) => c.startsWith("source_conflict:")));
});

test("a karigar rate change propagates to that karigar's balance only", () => {
  const s = sample("C5.base");
  const balance = (r, worker) =>
    r.answer.workers.find((row) => row.worker === worker)?.balance;
  const before = call(s);
  records(s, "threadflo", "productionJobs").find(
    (row) => row.id === "PJ-10",
  ).rate += 1000;
  const after = call(s);
  assert.equal(
    balance(after, "W-BISHAN"),
    balance(before, "W-BISHAN") + 10 * 1000,
  );
  assert.equal(balance(after, "W-HEMA"), balance(before, "W-HEMA"));
});

test("no customer or karigar phone number appears in any finance answer", () => {
  for (const id of [
    "B5.base",
    "B5.missing-zoho",
    "C5.base",
    "C5.duplicate-receipt",
  ]) {
    const s = sample(id);
    const phones = Object.values(s.business.sources).flatMap((source) =>
      Object.values(source.collections).flatMap((c) =>
        c.records.map((row) => row.phone).filter(Boolean),
      ),
    );
    const text = JSON.stringify(call(s));
    for (const phone of phones) assert.ok(!text.includes(phone), id);
  }
});

test("re-running a finance answer on the same input is idempotent", () => {
  for (const id of ["A3.base", "A6.base", "B2.base", "B5.base", "C5.base"]) {
    const s = sample(id);
    assert.deepEqual(call(s), call(s), id);
  }
});

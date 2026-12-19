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
  assert.ok(tools.log.every((row) => row.result === "ok"));
  return { ...response, reads: tools.log.length };
}
const records = (s, source, collection) =>
  s.business.sources[source].collections[collection].records;
const keys = (list, key) => list.map((row) => row[key]);

test("amount and identifier changes propagate through the Cash engine", () => {
  const s = sample("A3.base");
  const remittance = records(s, "shiprocket", "remittances")[0];
  const credit = records(s, "bank", "credits")[0];
  remittance.id = "unseen-remittance";
  credit.id = "unseen-credit";
  assert.deepEqual(
    call(s).answer.matched.find(
      (row) => row.remittance === "unseen-remittance",
    ),
    { remittance: "unseen-remittance", bankCredit: "unseen-credit" },
  );
  credit.amount -= 5000;
  const short = call(s).answer;
  assert.ok(!keys(short.matched, "remittance").includes("unseen-remittance"));
  assert.deepEqual(short.amountMismatch, [
    {
      remittance: "unseen-remittance",
      bankCredit: "unseen-credit",
      expected: 213800,
      received: 208800,
    },
  ]);
});

test("an equal amount without a reference is never a match, even as the only candidate", () => {
  const s = sample("A3.base");
  const credits = records(s, "bank", "credits");
  credits.splice(
    credits.findIndex((row) => row.id === "BNK-4"),
    1,
  );
  credits.find((row) => row.id === "BNK-1").narration = "NEFT-SHIPROCKET";
  const { answer: result, status } = call(s);
  assert.equal(status, "answered");
  assert.deepEqual(keys(result.matched, "remittance"), ["REM-502"]);
  assert.deepEqual(result.ambiguous, [
    { remittance: "REM-501", candidates: ["BNK-1"] },
    { remittance: "REM-503", candidates: ["BNK-3"] },
  ]);
});

test("a bank reference shared by two remittances is held for review", () => {
  const s = sample("A3.base");
  const [first, second] = records(s, "shiprocket", "remittances");
  second.utr = first.utr;
  const result = call(s).answer;
  assert.ok(!keys(result.matched, "remittance").includes(first.id));
  assert.ok(!keys(result.matched, "remittance").includes(second.id));
  for (const id of [first.id, second.id])
    assert.deepEqual(
      result.ambiguous.find((row) => row.remittance === id).candidates,
      ["BNK-1"],
    );
});

test("overlapping courier exports give one answer in any order and a contradiction is not chosen", () => {
  const s = sample("B2.base");
  const rows = records(s, "delhivery", "remittanceRows");
  const expected = call(s).answer;
  // The completed report arrives before the earlier pending one.
  for (const row of rows)
    if (row.import === "IMP-1") row.importedAt = "2026-12-09T15:00:00Z";
  rows.reverse();
  assert.deepEqual(call(s).answer, expected);
  // A third upload of the same file changes nothing.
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
  assert.deepEqual(call(s).answer, expected);
  // A later export restates a completed payout with another amount.
  rows.find((row) => row.id === "IMP-4:3").net -= 1000;
  const changed = call(s);
  assert.equal(changed.status, "answered_with_gaps");
  assert.ok(changed.caveats.includes("source_conflict:delhivery"));
  assert.deepEqual(changed.answer.conflicting, [{ remittance: "DLV-R-73" }]);
  assert.deepEqual(changed.answer.amountMismatch, []);
  assert.deepEqual(changed.answer.matched, expected.matched);
});

test("stale bank data cannot make a payout look missing", () => {
  const s = sample("A6.base");
  s.business.sources.bank.observedAt = "2026-12-07T00:00:00Z";
  const stale = call(s);
  assert.equal(stale.status, "answered_with_gaps");
  assert.ok(stale.caveats.includes("source_stale:bank"));
  assert.deepEqual(stale.answer.notInBank, []);
  assert.deepEqual(stale.answer.awaitingBankData, [
    { settlement: "setl_A2", amount: 198000 },
  ]);
  assert.deepEqual(keys(stale.answer.matched, "settlement"), ["setl_A1"]);
});

test("a payout credit with the right reference and another amount is neither matched nor missing", () => {
  const s = sample("A6.base");
  records(s, "bank", "credits").find((row) => row.id === "BNK-6").amount -= 100;
  const result = call(s).answer;
  assert.deepEqual(result.matched, []);
  assert.deepEqual(keys(result.notInBank, "settlement"), ["setl_A2"]);
  assert.deepEqual(result.amountMismatch, [
    {
      settlement: "setl_A1",
      bankCredit: "BNK-6",
      expected: 342050,
      received: 341950,
    },
  ]);
});

test("a failed payout is the gateway's exception, not money missing from the bank", () => {
  const s = sample("A6.base");
  records(s, "razorpay", "settlements").find(
    (row) => row.id === "setl_A2",
  ).status = "failed";
  const result = call(s).answer;
  assert.deepEqual(result.notInBank, []);
  assert.deepEqual(result.needsReview, [
    { settlement: "setl_A2", status: "failed" },
  ]);
});

test("without bank evidence nothing is read or matched, and narrations never reach the reply", () => {
  const missing = call(sample("A3.missing-bank"));
  assert.equal(missing.status, "cannot_answer");
  assert.equal(missing.answer, null);
  assert.equal(missing.reads, 0);
  for (const id of ["A3.base", "B2.base", "A6.base"])
    assert.doesNotMatch(
      JSON.stringify(call(sample(id))),
      /bigfoot|anjali|leela|neft|upi|delhivery ltd/i,
    );
});

test("a conflicting bank record withholds the whole reconciliation", () => {
  const s = sample("A3.base");
  const credits = records(s, "bank", "credits");
  credits.push({ ...credits[0], amount: credits[0].amount + 1 });
  const conflict = call(s);
  assert.equal(conflict.status, "cannot_answer");
  assert.equal(conflict.answer, null);
  assert.ok(conflict.caveats.includes("source_conflict:bank"));
});

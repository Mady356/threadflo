import assert from "node:assert/strict";
import test from "node:test";
import { caseEvidence, reconcileSettlement, settlementTransition } from "../lib/intelligence/cash-reconciliation/settlement.ts";

const batch = { id: "batch-A", settlement_reference: "SET-104", reference_matches: 1 };
const duplicate = { ...batch, id: "batch-B", reference_matches: 2 };
const allocations = [{ kind: "capture", source_reference: "PAY-104", amount_paise: "875000", order_id: null }];
const initial = { statement_record: "BANK-001", settlement_reference: "SET-104", amount_paise: "865000",
  booked_at: "2026-12-07", correction_batch_id: null };
const unrelated = { ...initial, statement_record: "BANK-002", settlement_reference: "SET-812", amount_paise: "10000" };
const correction = { ...initial, statement_record: "BANK-003", correction_batch_id: batch.id, amount_paise: "10000" };
const confirmed = { ...initial, verified_batch_id: batch.id, link_reference: "CONFIRM-104A" };

test("a later reference collision invalidates the old match and a provider confirmation restores it", () => {
  const shared = { ...batch, reference_matches: 2 };
  const original = reconcileSettlement(batch, allocations, [initial, unrelated, correction]);
  const contested = reconcileSettlement(shared, allocations, [initial, unrelated, correction]);
  const verified = reconcileSettlement(shared, allocations, [confirmed, unrelated, correction]);
  assert.equal(original.status, "matched");
  assert.equal(contested.status, "reference_review");
  assert.equal(contested.actualPaise, "10000");
  assert.equal(contested.differencePaise, null);
  assert.deepEqual(caseEvidence(contested).excluded, [{ credit: initial, reason: "ambiguous" }]);
  assert.equal(verified.status, "matched");
  assert.equal(verified.actualPaise, "875000");
  assert.equal(verified.differencePaise, "0");
  assert.equal(caseEvidence(verified).linked[0].link_reference, "CONFIRM-104A");
  const second = reconcileSettlement(duplicate, allocations, [confirmed, unrelated, correction]);
  assert.equal(second.status, "awaiting_bank_evidence");
  assert.equal(second.actualPaise, null);
});

test("case history records only transitions", () => {
  for (const status of ["reference_review", "awaiting_bank_evidence", "discrepancy"]) {
    assert.equal(settlementTransition("resolved", status), "reopened");
    assert.equal(settlementTransition("open", status), null);
  }
  assert.equal(settlementTransition(undefined, "discrepancy"), "opened");
  assert.equal(settlementTransition(undefined, "reference_review"), null);
  assert.equal(settlementTransition(undefined, "awaiting_bank_evidence"), null);
  assert.equal(settlementTransition(undefined, "matched"), null);
  assert.equal(settlementTransition("open", "matched"), "resolved");
  assert.equal(settlementTransition("resolved", "matched"), null);
});

test("contradictory sources withhold a verdict even when other credits cover the batch", () => {
  const covered = { ...correction, amount_paise: "875000" };
  for (const credit of [
    { ...confirmed, settlement_reference: "OTHER" },
    { ...confirmed, correction_batch_id: duplicate.id },
  ]) {
    const check = reconcileSettlement(batch, allocations, [covered, credit]);
    assert.equal(check.status, "reference_review");
    assert.equal(check.differencePaise, null);
    assert.deepEqual(caseEvidence(check).excluded, [{ credit, reason: "reference_conflict" }]);
  }
});

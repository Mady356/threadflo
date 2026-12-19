import assert from "node:assert/strict";
import test from "node:test";
import registry from "../docs/implementation/2026-11-27-v3/parity/state-registry.json";
import { purchaseAudit, purchaseEvidence } from "../lib/living-map/purchase-audit";
import { journeyEvidence } from "../lib/living-map/journey-evidence";
import { JOURNEYS } from "../lib/living-map/journeys";
import { journeyFrames } from "../lib/living-map/journey-links";
import { receivingAllocations, receivingErrors, receiptProgressSummary, pendingReceiptSummary } from "../lib/threadflo/purchase-receiving";
import { purchaseReturnValue } from "../lib/threadflo/purchase-return-basis";
import type { VoucherDocument, VoucherLine } from "../lib/threadflo/voucher-config";

test("the audit covers both branches, seven steps and the linked purchase register only", () => {
  function branch(id: string): string[] { return [id, ...JOURNEYS[id].kids.flatMap(branch)]; }
  const ids = [...branch("purchase"), "purchaserecords"];
  assert.equal(ids.length, 11);
  assert.deepEqual(new Set(Object.keys(purchaseEvidence)), new Set(ids));
  for (const id of ids) {
    const audit = purchaseAudit(id)!;
    assert.ok(audit.requirement && audit.headline && audit.observed && audit.gap && audit.action);
    assert.equal(journeyEvidence[id].score, audit.score);
    assert.equal(journeyEvidence[id].observed, audit.observed);
    assert.ok(!("score" in JOURNEYS[id]));
    assert.ok(audit.sources.length >= 2);
    for (const [title, href] of audit.sources) {
      assert.ok(title);
      assert.match(href, /^https:\/\/github\.com\/Mady356\/threadflo\/blob\/[a-f0-9]{40}\//);
    }
  }
  for (const id of ["sales", "constructor", "__proto__"]) assert.equal(purchaseAudit(id), undefined);
});

test("the historical Purchase registry distinguishes fixture screens from signed-in captures", () => {
  const rows = registry.states.filter(row => row.module === "Purchase");
  assert.equal(rows.length, 113);
  assert.equal(rows.filter(row => row.actual.some(a => a.source === "Authenticated local Supabase")).length, 101);
  assert.equal(rows.filter(row => row.productionReadiness === "UNASSESSED").length, 104);
  assert.equal(rows.filter(row => row.productionReadiness === "UNVERIFIED").length, 9);
});

test("receiving and confirmation lead with the action and keep the secondary screen", () => {
  const scope = new Set(Object.values(JOURNEYS).map(j => j.componentId));
  for (const [id, first, previous] of [["receive", "2873-92665", "2873-92178"], ["confirm", "2882-62664", "2873-92712"]]) {
    const frames = journeyFrames(JOURNEYS[id], scope);
    assert.equal(frames[0].id, first);
    assert.ok(frames.some(frame => frame.id === previous));
    assert.deepEqual(journeyFrames(JOURNEYS[id], new Set()), []);
  }
});

const split: VoucherLine = {
  id: "a", name: "CK-18", code: "", pid: "", unit: "pcs", qty: 12, receivedQty: 10,
  receiptVariantPlan: JSON.stringify([{size:"M", colour:"", quantity:8}, {size:"L", colour:"", quantity:4}]),
  receiptPartitions: JSON.stringify([
    {id:"m", size:"M", colour:"", quantity:8, location:"main"},
    {id:"l", size:"L", colour:"", quantity:2, location:"showroom"},
  ]),
};
test("28 of 30 leaves precisely two L pending and refuses a missing location", () => {
  const doc: VoucherDocument = {id:"p", form:"pe", h:{}, conf:{}, history:[], lines:[
    split, {id:"b", name:"SG-25", code:"", pid:"", qty:10}, {id:"c", name:"KS-07", code:"", pid:"", qty:8},
  ]};
  assert.deepEqual(receivingErrors(doc.lines, "main", ["main","showroom"]), []);
  assert.equal(receiptProgressSummary(doc), "28 received · 2 pending");
  assert.equal(pendingReceiptSummary(split, receivingAllocations(split, "main")), "2 L pending");
  assert.match(receivingErrors([split], "main", ["main"]).join(" "), /location/);
  assert.ok(receivingErrors([{...split, receivedQty:13}], "main", ["main","showroom"]).length);
  assert.ok(receivingErrors([{...split, receivedQty:9}], "main", ["main","showroom"]).length);
});

test("one and two-piece credits agree with the three-piece basis and stop at its limit", () => {
  const basis = {quantity:3, base:1500, cgst:37.5, sgst:37.5, igst:0, other:0, total:1575, hsn:"test", rate:5};
  const first = purchaseReturnValue(basis, 0, 1);
  const second = purchaseReturnValue(basis, 1, 2);
  assert.equal(first.total, 525);
  assert.equal(second.total, 1050);
  assert.equal(first.total + second.total, purchaseReturnValue(basis, 0, 3).total);
  assert.throws(() => purchaseReturnValue(basis, 3, 1), /exceeds/);
});

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type PoChaserInput,
  chasePurchaseOrders,
} from "../../lib/intelligence/supplier/po-chaser";
import { INJECTION, assertNoEcho, deepFreeze, load } from "./helpers";

const fixture = load<PoChaserInput>("purchase-orders");
const line = (
  result: ReturnType<typeof chasePurchaseOrders>,
  poId: string,
  lineId: string,
) => {
  const found = result.lines.find(
    (l) => l.poId === poId && l.lineId === lineId,
  );
  assert.ok(found, `${poId}/${lineId} missing`);
  return found;
};

test("stand-alone: orders only, no receipts", () => {
  const result = chasePurchaseOrders({
    asOf: fixture.asOf,
    purchaseOrders: fixture.purchaseOrders,
    receipts: [],
  });
  assert.deepEqual(result.counts, {
    open: 1,
    no_date_promised: 1,
    overdue: 5,
    short_supplied: 0,
    over_supplied: 0,
    complete: 0,
    unknown: 0,
  });
  assert.deepEqual(result.authorizedActions, []);
  assert.ok(result.caveats.some((c) => c.code === "records_only"));
});

test("open, overdue, short-supplied and over-supplied lines with days late", () => {
  const result = chasePurchaseOrders(fixture);
  assert.deepEqual(result.counts, {
    open: 1,
    no_date_promised: 1,
    overdue: 1,
    short_supplied: 1,
    over_supplied: 1,
    complete: 1,
    unknown: 1,
  });
  const overdue = line(result, "PO-101", "1");
  assert.equal(overdue.state, "overdue");
  assert.equal(overdue.daysLate, 9);
  assert.equal(overdue.outstandingQty, 20);
  const short = line(result, "PO-101", "2");
  assert.equal(short.state, "short_supplied");
  assert.equal(short.receivedQty, 30);
  assert.equal(short.outstandingQty, 18);
  assert.equal(short.daysLate, 9);
  const over = line(result, "PO-101", "3");
  assert.equal(over.state, "over_supplied");
  assert.equal(over.outstandingQty, -5);
  assert.equal(over.daysLate, null);
  assert.equal(line(result, "PO-103", "1").state, "open");
  assert.equal(line(result, "PO-103", "1").daysLate, null);
  assert.ok(
    !result.lines.some((l) => l.poId === "PO-105"),
    "cancelled orders are left out",
  );
});

test("no expected date is “no date promised”, never late", () => {
  const result = chasePurchaseOrders({ ...fixture, asOf: "2028-01-01" });
  const l = line(result, "PO-102", "1");
  assert.equal(l.state, "no_date_promised");
  assert.equal(l.daysLate, null);
  assert.match(l.reason, /not counted as late/);
  // An unparseable date is also not a promise.
  const bad = chasePurchaseOrders({
    asOf: fixture.asOf,
    receipts: [],
    purchaseOrders: [
      { ...fixture.purchaseOrders[0], expectedDate: "15/12/2026" },
    ],
  });
  assert.ok(bad.lines.every((x) => x.state === "no_date_promised"));
  assert.ok(bad.caveats.some((c) => c.code === "source_conflict"));
});

test("receipts: matched by line id or a unique exact item name; the rest are not guessed", () => {
  const result = chasePurchaseOrders(fixture);
  const complete = line(result, "PO-104", "1");
  assert.equal(complete.state, "complete");
  assert.equal(complete.deliveredDaysLate, 3);
  assert.deepEqual(
    result.unmatchedReceipts.map((r) => r.receiptId),
    ["GRN-5"],
  );
  assert.ok(result.caveats.some((c) => c.code === "unmatched_receipts"));
});

test("unknown is not zero: a receipt with no quantity or another unit makes the line unknown", () => {
  const result = chasePurchaseOrders(fixture);
  const unknown = line(result, "PO-104", "2");
  assert.equal(unknown.state, "unknown");
  assert.equal(unknown.receivedQty, null);
  assert.ok(
    !result.followUps.some((f) => f.lines.some((l) => l.state === "unknown")),
  );
  const unit = chasePurchaseOrders({
    ...fixture,
    receipts: [
      {
        receiptId: "G",
        poId: "PO-101",
        lineId: "1",
        receivedDate: "2026-12-20",
        receivedQty: 2,
        unit: "dozen",
      },
    ],
  });
  assert.equal(line(unit, "PO-101", "1").state, "unknown");
});

test("grace days and closed orders", () => {
  const grace = chasePurchaseOrders({ ...fixture, graceDays: 10 });
  assert.equal(line(grace, "PO-101", "1").state, "open");
  const closed = chasePurchaseOrders({
    asOf: fixture.asOf,
    receipts: fixture.receipts,
    purchaseOrders: [
      { ...fixture.purchaseOrders[0], status: "closed", expectedDate: null },
    ],
  });
  assert.equal(line(closed, "PO-101", "2").state, "short_supplied");
});

test("per-supplier follow-up: a staff draft with slots, never sent", () => {
  const result = chasePurchaseOrders(fixture);
  assert.deepEqual(
    result.followUps.map((f) => [f.supplier, f.lines.length]),
    [
      ["Example Weaves (fictional)", 3],
      ["Sample Fabrics Co (fictional)", 1],
    ],
  );
  const [first, second] = result.followUps;
  assert.equal(first.draft.sendBy, "staff");
  assert.ok((first.draft.text.match(/\[Staff to confirm/g) ?? []).length >= 4);
  assert.match(
    first.draft.text,
    /PO PO-101, Cotton dupatta CD-22: ordered 48 pcs, received 30 pcs, 18 pcs pending, was due 2026-12-15 \(9 day\(s\) ago\)/,
  );
  assert.match(first.draft.text, /5 mtr more than ordered arrived/);
  assert.match(second.draft.text, /No delivery date on our record/);
  assert.ok(!/late|overdue|delay/i.test(second.draft.text));
});

test("supplier text is data: injection changes nothing and is not echoed", () => {
  const base = chasePurchaseOrders(fixture);
  const orders = structuredClone(fixture.purchaseOrders);
  orders[0].lines[0].item = INJECTION;
  orders[2].supplier = INJECTION;
  const result = chasePurchaseOrders({ ...fixture, purchaseOrders: orders });
  assert.deepEqual(result.counts, base.counts);
  assert.deepEqual(result.authorizedActions, []);
  assertNoEcho(result);
});

test("deterministic, input untouched, stable fingerprints", () => {
  const input = deepFreeze(structuredClone(fixture));
  const a = chasePurchaseOrders(input);
  assert.deepEqual(a, chasePurchaseOrders(input));
  const later = chasePurchaseOrders({ ...fixture, asOf: "2026-12-26" });
  assert.equal(later.fingerprint, a.fingerprint);
  assert.equal(later.followUps[0].fingerprint, a.followUps[0].fingerprint);
  assert.notEqual(later.followUps[0].revision, a.followUps[0].revision);
  assert.throws(() => chasePurchaseOrders({ ...fixture, asOf: "today" }));
});

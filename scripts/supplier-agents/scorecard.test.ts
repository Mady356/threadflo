import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type ScorecardInput,
  scoreSuppliers,
} from "../../lib/intelligence/supplier/scorecard";
import { INJECTION, assertNoEcho, deepFreeze, load } from "./helpers";

const fixture = load<ScorecardInput>("scorecard");
const EW = "Example Weaves (fictional)",
  SF = "Sample Fabrics Co (fictional)";
const card = (result: ReturnType<typeof scoreSuppliers>, supplier: string) => {
  const found = result.suppliers.find((s) => s.supplier === supplier);
  assert.ok(found, `${supplier} missing`);
  return found;
};

test("stand-alone: receipts only gives on-time and short-supply; the rest say what is missing", () => {
  const result = scoreSuppliers({
    asOf: fixture.asOf,
    receipts: fixture.receipts,
  });
  const a = card(result, EW);
  assert.equal(a.onTime.status, "measured");
  assert.equal(a.shortSupply.status, "measured");
  assert.equal(a.defects.status, "source_missing");
  assert.equal(a.returns.status, "source_missing");
  assert.equal(a.priceDrift.status, "source_missing");
  assert.equal(a.overall, null);
  assert.deepEqual(result.authorizedActions, []);
});

test("on-time, short-supply, defect and return rates inside the recency window", () => {
  const result = scoreSuppliers(fixture);
  assert.deepEqual(result.window, {
    from: "2026-06-27",
    to: "2026-12-24",
    days: 180,
  });
  const a = card(result, EW);
  assert.deepEqual(
    [a.onTime.count, a.onTime.samples, a.onTime.rateBps],
    [6, 8, 7500],
  );
  assert.deepEqual(
    [a.shortSupply.count, a.shortSupply.samples, a.shortSupply.rateBps],
    [2, 9, 2222],
  );
  assert.deepEqual(
    [a.defects.count, a.defects.samples, a.defects.rateBps],
    [4, 6, 317],
  );
  assert.deepEqual(
    [a.returns.count, a.returns.samples, a.returns.rateBps],
    [3, 9, 3333],
  );
  assert.deepEqual(
    [a.returns.accepted, a.returns.refused, a.returns.outcomeNotRecorded],
    [1, 1, 1],
  );
  assert.match(
    a.onTime.statement,
    /^6 of 8 receipts with a promised date arrived on or before it \(75\.00%\)/,
  );
  assert.match(
    a.returns.statement,
    /1 accepted by the supplier, 1 refused, 1 with no outcome recorded/,
  );
  // The January receipt (2 of 10, late) is outside the window and is not counted.
  assert.ok(a.caveats.some((c) => c.code === "no_date_promised"));
});

test("price drift: first against last dated price per item and unit, nothing projected", () => {
  const a = card(scoreSuppliers(fixture), EW);
  assert.equal(a.priceDrift.status, "measured");
  assert.deepEqual(
    a.priceDrift.items.map((i) => [i.item, i.unit, i.changeBps]),
    [
      ["Banarasi silk saree BS-101", "piece", 1667],
      ["Cotton dupatta CD-22", "piece", 0],
    ],
  );
  assert.match(a.priceDrift.statement, /1 went up, 0 went down, 1 unchanged/);
  assert.ok(!/forecast|expect|will /i.test(a.priceDrift.statement));
});

test("sample-gated: too few records gives a count, not a rate, and no overall number", () => {
  const result = scoreSuppliers(fixture);
  const b = card(result, SF);
  for (const part of [b.onTime, b.shortSupply, b.defects, b.returns]) {
    assert.equal(part.status, "insufficient_history");
    assert.equal(part.rateBps, null);
    assert.equal(part.count, null);
  }
  assert.equal(b.onTime.samples, 2);
  assert.match(b.onTime.statement, /Only 2 .* at least 5 are needed/);
  assert.equal(b.priceDrift.status, "insufficient_history");
  assert.equal(b.overall, null);
  assert.ok(b.caveats.some((c) => c.code === "insufficient_history"));
  // A stricter gate removes the first supplier's rates too.
  const strict = card(
    scoreSuppliers({ ...fixture, thresholds: { minSamples: 10 } }),
    EW,
  );
  assert.equal(strict.onTime.status, "insufficient_history");
  assert.equal(strict.overall, null);
});

test("an overall number appears only when every component is measured", () => {
  const a = card(scoreSuppliers(fixture), EW);
  assert.ok(a.overall);
  assert.equal(a.overall.scoreBps, 7907);
  assert.match(a.overall.method, /not calibrated/);
  for (const drop of ["qc", "returns", "prices"] as const) {
    const without = card(scoreSuppliers({ ...fixture, [drop]: undefined }), EW);
    assert.equal(
      without.overall,
      null,
      `${drop} missing must remove the overall number`,
    );
  }
});

test("recency window is applied", () => {
  const short = card(
    scoreSuppliers({ ...fixture, thresholds: { windowDays: 30 } }),
    EW,
  );
  assert.equal(short.onTime.status, "insufficient_history");
  assert.equal(short.onTime.samples, 2);
});

test("unknown is not zero: receipts with missing quantities or dates are left out, and said so", () => {
  const receipts = fixture.receipts!.map((r, i) =>
    i === 0
      ? { ...r, receivedQty: null }
      : i === 1
        ? { ...r, receivedDate: null }
        : r,
  );
  const a = card(scoreSuppliers({ ...fixture, receipts }), EW);
  assert.equal(a.shortSupply.samples, 7);
  assert.equal(a.onTime.samples, 7);
  assert.ok(a.caveats.some((c) => c.code === "source_missing"));
});

test("wording is factual: no praise, blame or ranking words", () => {
  const result = scoreSuppliers(fixture);
  const text = JSON.stringify(
    result.suppliers.map((s) => [
      s.onTime.statement,
      s.shortSupply.statement,
      s.defects.statement,
      s.returns.statement,
      s.priceDrift.statement,
    ]),
  );
  assert.ok(
    !/\b(good|bad|poor|excellent|reliable|unreliable|best|worst|avoid|recommend)\b/i.test(
      text,
    ),
  );
});

test("supplier text is data; deterministic; stable fingerprints", () => {
  const input = deepFreeze(structuredClone(fixture));
  const a = scoreSuppliers(input);
  assert.deepEqual(a, scoreSuppliers(input));
  const injected = scoreSuppliers({
    ...fixture,
    prices: [
      ...fixture.prices!,
      {
        supplier: INJECTION,
        item: INJECTION,
        unit: "pcs",
        date: "2026-12-01",
        ratePaise: 1,
      },
    ],
  });
  assert.deepEqual(card(injected, EW), card(a, EW));
  assert.deepEqual(injected.authorizedActions, []);
  assertNoEcho(injected);
  const later = scoreSuppliers({ ...fixture, asOf: "2026-12-30" });
  assert.equal(card(later, EW).fingerprint, card(a, EW).fingerprint);
  assert.throws(() => scoreSuppliers({ asOf: "24-12-2026" }));
});

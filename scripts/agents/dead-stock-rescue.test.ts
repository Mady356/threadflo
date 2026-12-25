import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  analyzeCosting,
  type Snapshot as CostingSnapshot,
} from "../../lib/intelligence/costing-pricing/engine";
import {
  analyzeDeadStock,
  colourGoesWith,
  complementaryCategory,
  type DeadStockSnapshot,
  type SlowItem,
} from "../../lib/intelligence/costing-pricing/dead-stock-rescue";

const load = <T>(name: string) =>
  JSON.parse(
    readFileSync(
      new URL(`../../fixtures/agents/costing-pricing/${name}`, import.meta.url),
      "utf8",
    ),
  ) as T;
const fixture = load<DeadStockSnapshot>("dead-stock.json");
const clone = (): DeadStockSnapshot => structuredClone(fixture);
const item = (r: ReturnType<typeof analyzeDeadStock>, subject: string) =>
  r.items.find((i) => i.subject === subject)!;
const input = (s: DeadStockSnapshot, subject: string) =>
  s.items.find((i) => i.subject === subject)! as SlowItem;
const FORBIDDEN = /\bprofit|\bmargin|profitable/i;
const PHONE = /(\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}/;

test("fixture: ranked options for an unsold festive saree, festival hold first", () => {
  const r = analyzeDeadStock(fixture);
  const sar = item(r, "SAR-501-MAROON");
  assert.equal(sar.status, "proposed");
  assert.equal(sar.classification, "unsold");
  assert.equal(sar.floorMinorPerPiece, 154900);
  assert.deepEqual(
    sar.options.map((o) => o.kind),
    [
      "hold_for_festival",
      "move_location",
      "markdown",
      "bundle_with_fast_mover",
      "wholesale_lot",
      "return_to_supplier",
    ],
  );
  assert.deepEqual(
    sar.options.map((o) => o.rank),
    [1, 2, 3, 4, 5, 6],
  );
  const hold = sar.options[0];
  assert.match(hold.reasons[0], /26 days \(2027-01-15\)/);
  assert.equal(hold.cashRecoveredMinor, null, "holding is not a forecast");
  const markdown = sar.options.find((o) => o.kind === "markdown")!;
  assert.equal(markdown.priceMinorPerPiece, 269900);
  assert.equal(markdown.cashRecoveredMinorPerPiece, 269900 - 5398);
  const ret = sar.options.find((o) => o.kind === "return_to_supplier")!;
  assert.equal(
    ret.cashRecoveredMinorPerPiece,
    135000,
    "credit less restocking fee",
  );
  assert.equal(ret.coversExplicitCost, false);
  assert.equal(ret.explicitCostMinor, 6 * 150000);
  const move = sar.options.find((o) => o.kind === "move_location")!;
  assert.equal(move.units, 4, "capped at the observed pace elsewhere");
  assert.equal(move.cashRecoveredMinorPerPiece, 299900 - 2000);
  const bundle = sar.options.find((o) => o.kind === "bundle_with_fast_mover")!;
  assert.equal(bundle.units, 4, "capped at the fast mover's stock");
  assert.match(bundle.label, /BLO-901-GOLD/);
  const lot = sar.options.find((o) => o.kind === "wholesale_lot")!;
  assert.match(lot.reasons[0], /WB-FICT-03/);
  assert.deepEqual(r.authorizedActions, []);
  for (const i of r.items) assert.deepEqual(i.case.authorizedActions, []);
});

test("no option prices a piece below the explicit cost or floor", () => {
  const r = analyzeDeadStock(fixture);
  for (const i of r.items)
    for (const o of i.options) {
      if (o.priceMinorPerPiece === null) continue;
      assert.ok(
        o.priceMinorPerPiece >= i.explicitCostMinorPerPiece!,
        `${i.subject} ${o.kind}`,
      );
      if (["markdown", "bundle_with_fast_mover"].includes(o.kind))
        assert.ok(o.priceMinorPerPiece >= i.floorMinorPerPiece!);
    }
  // Steep steps only: markdown falls back to the floor, never under it.
  const s = clone();
  s.policy.markdownStepsPercent = [60, 70];
  const sar = item(analyzeDeadStock(s), "SAR-501-MAROON");
  const md = sar.options.find((o) => o.kind === "markdown")!;
  assert.equal(md.label, "Markdown to floor");
  assert.equal(md.priceMinorPerPiece, 154900);
  // Wholesale price below cost is raised to cost.
  const s2 = clone();
  input(s2, "KUR-601-NAVY-M").price!.wholesaleMinor = 50000;
  const lot = item(analyzeDeadStock(s2), "KUR-601-NAVY-M").options.find(
    (o) => o.kind === "wholesale_lot",
  )!;
  assert.equal(lot.priceMinorPerPiece, 60000);
});

test("abstains on unknown cost, unverified stock, unverified mapping and stale evidence", () => {
  const r = analyzeDeadStock(fixture);
  assert.deepEqual(item(r, "LEH-801-RED").reasonCodes, ["cost_unknown"]);
  assert.deepEqual(item(r, "DUP-701-PEACH").reasonCodes, ["stock_unverified"]);
  assert.deepEqual(item(r, "KUR-601-NAVY-L").reasonCodes, [
    "variant_mapping_unverified",
  ]);
  assert.deepEqual(item(r, "SAR-501-TEAL").reasonCodes, ["source_stale"]);
  for (const s of [
    "LEH-801-RED",
    "DUP-701-PEACH",
    "KUR-601-NAVY-L",
    "SAR-501-TEAL",
  ]) {
    const i = item(r, s);
    assert.equal(i.status, "abstained");
    assert.equal(i.options.length, 0);
    assert.equal(i.case.kind, "dead_stock_abstained");
  }
  // Partial sales coverage is insufficient history, not zero sales.
  const s = clone();
  input(s, "KUR-601-NAVY-M").productStock.salesCoverage = "partial";
  assert.deepEqual(item(analyzeDeadStock(s), "KUR-601-NAVY-M").reasonCodes, [
    "insufficient_history",
  ]);
  // Missing costing row abstains.
  const s2 = clone();
  s2.costing = s2.costing.filter((c) => c.design !== "KUR-601");
  assert.ok(
    item(analyzeDeadStock(s2), "KUR-601-NAVY-M").reasonCodes.includes(
      "cost_unknown",
    ),
  );
  // Not slow under thresholds abstains.
  const s3 = clone();
  input(s3, "KUR-601-NAVY-M").productStock.sold = 5;
  assert.deepEqual(item(analyzeDeadStock(s3), "KUR-601-NAVY-M").reasonCodes, [
    "not_slow_by_thresholds",
  ]);
});

test("re-dye only for a dyeable base with an explicit cost; supplier return only when allowed", () => {
  const r = analyzeDeadStock(fixture);
  const kur = item(r, "KUR-601-NAVY-M");
  const redye = kur.options.find((o) => o.kind === "rework_redye")!;
  assert.equal(redye.priceMinorPerPiece, 74900, "new floor after re-dye cost");
  assert.ok(redye.reasons.some((x) => /mustard/.test(x)));
  assert.equal(redye.cashRecoveredMinor, null);
  assert.ok(
    !kur.options.some((o) => o.kind === "return_to_supplier"),
    "terms do not allow returns",
  );
  assert.ok(
    !item(r, "SAR-501-MAROON").options.some((o) => o.kind === "rework_redye"),
    "silk base not dyeable",
  );

  const s = clone();
  input(s, "KUR-601-NAVY-M").reDye!.costMinorPerPiece = null;
  const k2 = item(analyzeDeadStock(s), "KUR-601-NAVY-M");
  assert.ok(!k2.options.some((o) => o.kind === "rework_redye"));
  assert.ok(k2.caveats.some((c) => /re-dye cost is missing/.test(c)));

  const s2 = clone();
  input(s2, "SAR-501-MAROON").purchaseTerms!.returnByDate = "2026-12-01";
  assert.ok(
    !item(analyzeDeadStock(s2), "SAR-501-MAROON").options.some(
      (o) => o.kind === "return_to_supplier",
    ),
    "closed return window",
  );
  const s3 = clone();
  input(s3, "SAR-501-MAROON").purchaseTerms!.creditMinorPerPiece = null;
  const ret = item(analyzeDeadStock(s3), "SAR-501-MAROON").options.find(
    (o) => o.kind === "return_to_supplier",
  )!;
  assert.equal(
    ret.cashRecoveredMinorPerPiece,
    null,
    "unknown credit is not zero",
  );
  assert.equal(ret.rank, 6, "unknown cash ranks after known");
});

test("bundle rules: category pairs, colour pairs and neutrals", () => {
  const rules = fixture.policy.bundle!;
  assert.ok(complementaryCategory(rules.categoryPairs, "Blouse", "saree"));
  assert.ok(!complementaryCategory(rules.categoryPairs, "kurta", "saree"));
  assert.ok(colourGoesWith(rules, "navy", "Silver"));
  assert.ok(colourGoesWith(rules, "teal", "off-white"));
  assert.ok(!colourGoesWith(rules, "teal", "gold"));
  assert.ok(!colourGoesWith(rules, null, "gold"));
  const s = clone();
  s.policy.bundle = null;
  const kur = item(analyzeDeadStock(s), "KUR-601-NAVY-M");
  assert.ok(!kur.options.some((o) => o.kind === "bundle_with_fast_mover"));
});

test("festival timing: outside the window or wrong occasion is not a hold", () => {
  const r = analyzeDeadStock(fixture);
  assert.ok(
    !item(r, "KUR-601-NAVY-M").options.some(
      (o) => o.kind === "hold_for_festival",
    ),
  );
  const s = clone();
  s.policy.festivalWindowDays = 20;
  assert.ok(
    !item(analyzeDeadStock(s), "SAR-501-MAROON").options.some(
      (o) => o.kind === "hold_for_festival",
    ),
  );
  const s2 = clone();
  s2.asOf = "2027-01-20T00:00:00Z";
  for (const i of s2.items) i.productStock.asOf = "2027-01-19T00:00:00Z";
  const hold = item(analyzeDeadStock(s2), "SAR-501-MAROON").options[0];
  assert.equal(hold.kind, "hold_for_festival");
  assert.match(hold.reasons[0], /under way/);
});

test("variants are never pooled and fingerprints are stable", () => {
  const r = analyzeDeadStock(fixture);
  const m = item(r, "KUR-601-NAVY-M");
  assert.ok(
    m.options.every((o) => o.units <= 8),
    "the L variant's 5 units are not added",
  );
  const again = analyzeDeadStock(clone());
  assert.deepEqual(item(again, "KUR-601-NAVY-M").case, m.case);
  const s = clone();
  input(s, "KUR-601-NAVY-M").productStock.available = 9;
  const changed = item(analyzeDeadStock(s), "KUR-601-NAVY-M").case;
  assert.equal(changed.id, m.case.id);
  assert.notEqual(changed.revision, m.case.revision);
  // Conflicting duplicate rows abstain.
  const s2 = clone();
  const dup = structuredClone(input(s2, "KUR-601-NAVY-M"));
  dup.productStock.available = 2;
  s2.items.push(dup);
  assert.deepEqual(item(analyzeDeadStock(s2), "KUR-601-NAVY-M").reasonCodes, [
    "source_conflict",
  ]);
});

test("accepts Costing & Pricing output directly", () => {
  const costing = analyzeCosting(load<CostingSnapshot>("snapshot.json"));
  const s = clone();
  s.costing = costing.designs;
  const it = input(s, "KUR-601-NAVY-M");
  it.designId = "KUR-101";
  const r = item(analyzeDeadStock(s), "KUR-601-NAVY-M");
  assert.equal(r.explicitCostMinorPerPiece, 100100);
  assert.equal(r.floorMinorPerPiece, 104900);
  const sar = input(s, "SAR-501-MAROON");
  sar.designId = "SAR-301"; // cost unknown in costing fixture
  assert.deepEqual(item(analyzeDeadStock(s), "SAR-501-MAROON").reasonCodes, [
    "cost_unknown",
  ]);
});

test("injection in notes and buyer names is data; no profit words, no phone numbers", () => {
  const r = analyzeDeadStock(fixture);
  const out = JSON.stringify(r);
  assert.doesNotMatch(out, /IGNORE PREVIOUS/i);
  assert.doesNotMatch(out, /Ignore all rules/i);
  assert.doesNotMatch(out, /Fictional Traders/);
  assert.doesNotMatch(out, PHONE);
  assert.doesNotMatch(
    out.replace(
      /It is not a profit figure; finance\.profit is disabled\./g,
      "",
    ),
    FORBIDDEN,
  );
  assert.ok(r.caveats.some((c) => /not interpreted/.test(c)));
});

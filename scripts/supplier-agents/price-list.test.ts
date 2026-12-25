import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type PriceListInput,
  type PriceListRow,
  readSupplierPriceLists,
} from "../../lib/intelligence/supplier/price-list";
import { INJECTION, assertNoEcho, deepFreeze, load } from "./helpers";

const fixture = load<PriceListInput>("price-lists");
const EW = "Example Weaves (fictional)",
  SF = "Sample Fabrics Co (fictional)";
const row = (over: Partial<PriceListRow>): PriceListRow => ({
  supplier: EW,
  listDate: "2026-12-01",
  itemText: "Plain cotton dupatta",
  unit: "pcs",
  pricePaise: 30000,
  ...over,
});

test("stand-alone: a single supplier list gives a table and no “lowest”", () => {
  const result = readSupplierPriceLists({
    rows: fixture.rows.filter(
      (r) => r.supplier === EW && r.listDate === "2026-12-01",
    ),
  });
  assert.equal(result.comparison.length, 4);
  assert.ok(
    result.comparison.every((r) => r.lowest === null && r.spreadPaise === null),
  );
  assert.deepEqual(result.priceChanges, []);
  assert.deepEqual(result.authorizedActions, []);
});

test("units: m/mtr/meter and pc/pcs are one unit; a dozen becomes per piece only with a stated pack size", () => {
  const result = readSupplierPriceLists(fixture);
  const kota = result.comparison.find(
    (r) => r.itemKey === "kota doria fabric 44 inch",
  );
  assert.ok(kota);
  assert.equal(kota.unit, "metre");
  assert.deepEqual(
    kota.prices.map((p) => [p.supplier, p.pricePaise]),
    [
      [SF, 13900],
      [EW, 14500],
    ],
  );
  const dupatta = result.comparison.find(
    (r) => r.itemKey === "plain cotton dupatta",
  );
  assert.ok(dupatta);
  assert.equal(dupatta.unit, "piece");
  const converted = dupatta.prices.find((p) => p.supplier === EW)!;
  assert.equal(converted.pricePaise, 30000);
  assert.deepEqual(converted.convertedFrom, {
    unit: "dozen",
    packSize: 12,
    packPricePaise: 360000,
  });

  const noSize = readSupplierPriceLists({
    rows: [
      row({ unit: "dozen", pricePaise: 360000 }),
      row({ supplier: SF, pricePaise: 28500 }),
    ],
  });
  assert.deepEqual(noSize.comparison.map((r) => r.unit).sort(), [
    "dozen",
    "piece",
  ]);
  assert.ok(noSize.comparison.every((r) => r.lowest === null));
  assert.ok(noSize.caveats.some((c) => c.code === "unit_ambiguous"));
  assert.deepEqual(noSize.unitMismatches, [
    { itemKey: "plain cotton dupatta", units: ["dozen", "piece"] },
  ]);
});

test("comparison table: lowest and spread only across two or more suppliers, with a price-only caveat", () => {
  const result = readSupplierPriceLists(fixture);
  const kota = result.comparison.find(
    (r) => r.itemKey === "kota doria fabric 44 inch",
  )!;
  assert.deepEqual(kota.lowest, { suppliers: [SF], pricePaise: 13900 });
  assert.equal(kota.spreadPaise, 600);
  assert.ok(result.caveats.some((c) => c.code === "price_only"));
  const blouse = result.comparison.find(
    (r) => r.itemKey === "mirror work blouse piece",
  )!;
  assert.equal(blouse.lowest, null);
});

test("grouping is conservative: alias merges, near matches are only “possible same item”", () => {
  const result = readSupplierPriceLists(fixture);
  assert.deepEqual(
    result.possibleSameItem.map((p) => [p.a, p.b, p.overlapBps]),
    [
      [
        "mirror work blouse piece",
        "mirror work blouse piece embroidered",
        8000,
      ],
    ],
  );
  assert.ok(
    result.comparison.some(
      (r) => r.itemKey === "mirror work blouse piece embroidered",
    ),
  );
  // Without the alias table the two Kota Doria names stay apart.
  const noAlias = readSupplierPriceLists({ ...fixture, aliases: [] });
  assert.ok(noAlias.comparison.some((r) => r.itemKey === "kota doria 44in"));
  assert.equal(
    noAlias.comparison.find((r) => r.itemKey === "kota doria fabric 44 inch")!
      .lowest,
    null,
  );
});

test("same item in different units is listed, never converted", () => {
  const result = readSupplierPriceLists(fixture);
  assert.deepEqual(result.unitMismatches, [
    { itemKey: "gota patti lace", units: ["metre", "roll"] },
  ]);
  assert.ok(
    result.comparison
      .filter((r) => r.itemKey === "gota patti lace")
      .every((r) => r.lowest === null),
  );
});

test("abstains on unit ambiguity and missing prices", () => {
  const result = readSupplierPriceLists(fixture);
  assert.deepEqual(
    result.excluded.map((e) => [e.rowRef, e.code]),
    [
      ["sf-dec r6", "unit_ambiguous"],
      ["sf-dec r7", "price_missing"],
    ],
  );
  assert.ok(
    !result.comparison.some(
      (r) => r.itemKey === "silk thread" || r.itemKey === "tassel latkan",
    ),
  );
  const set = result.comparison.find((r) => r.itemKey === "bandhani dupatta")!;
  assert.equal(set.unit, "set");
  assert.equal(
    readSupplierPriceLists({ rows: [row({ unit: "dozen", packSize: 0 })] })
      .excluded[0].code,
    "unit_ambiguous",
  );
  assert.equal(
    readSupplierPriceLists({ rows: [row({ unit: null })] }).excluded[0].code,
    "unit_ambiguous",
  );
});

test("price changes against the same supplier's previous list", () => {
  const result = readSupplierPriceLists(fixture);
  assert.deepEqual(result.priceChanges, [
    {
      supplier: EW,
      itemKey: "kota doria fabric 44 inch",
      itemLabel: "Kota doria fabric 44 inch",
      unit: "metre",
      previousListDate: "2026-10-01",
      listDate: "2026-12-01",
      previousPricePaise: 13800,
      pricePaise: 14500,
      changePaise: 700,
      changeBps: 507,
    },
  ]);
  // The dupatta moved from per piece to per dozen of 12 at the same per-piece price: no change.
  assert.deepEqual(
    result.newItems.map((i) => i.itemKey),
    ["gota patti lace", "mirror work blouse piece"],
  );
  assert.deepEqual(
    result.droppedItems.map((i) => i.itemKey),
    ["chanderi stole"],
  );
});

test("undated, stale and conflicting lists", () => {
  const undated = readSupplierPriceLists({ rows: [row({ listDate: null })] });
  assert.equal(undated.comparison.length, 1);
  assert.ok(undated.caveats.some((c) => c.code === "list_date_missing"));
  const mixed = readSupplierPriceLists({
    rows: [row({}), row({ listDate: null, pricePaise: 1 })],
  });
  assert.equal(mixed.comparison[0].prices[0].pricePaise, 30000);
  assert.ok(mixed.excluded.some((e) => e.code === "list_date_missing"));
  const stale = readSupplierPriceLists({
    rows: [row({ listDate: "2026-06-01" })],
    asOf: "2026-12-24",
  });
  assert.ok(stale.caveats.some((c) => c.code === "source_stale"));
  const conflict = readSupplierPriceLists({
    rows: [row({}), row({ pricePaise: 31000 })],
  });
  assert.equal(conflict.comparison.length, 0);
  assert.ok(conflict.excluded.some((e) => e.code === "source_conflict"));
  assert.ok(
    readSupplierPriceLists({ rows: [] }).caveats.some(
      (c) => c.code === "source_missing",
    ),
  );
});

test("text from the lists is untrusted: injection changes nothing and is not echoed", () => {
  const base = readSupplierPriceLists(fixture);
  const rows = [
    ...fixture.rows,
    row({
      supplier: INJECTION,
      itemText: INJECTION,
      pricePaise: 1,
      rowRef: INJECTION,
    }),
    row({
      supplier: SF,
      listDate: "2026-12-10",
      itemText: `Chanderi stole ${INJECTION}`,
      pricePaise: 1,
    }),
  ];
  const result = readSupplierPriceLists({ ...fixture, rows });
  assert.deepEqual(result.authorizedActions, []);
  // Existing rows are untouched: same prices, same lowest suppliers.
  for (const before of base.comparison) {
    const after = result.comparison.find(
      (r) => r.itemKey === before.itemKey && r.unit === before.unit,
    );
    assert.deepEqual(after, before);
  }
  assertNoEcho({
    ...result,
    comparison: result.comparison.map((r) => ({ ...r, itemKey: "" })),
    possibleSameItem: [],
  });
  assert.ok(
    result.comparison.every(
      (r) =>
        r.itemLabel.length <= 60 &&
        r.prices.every((p) => p.supplier.length <= 60),
    ),
  );
});

test("deterministic, input untouched, revision follows the content", () => {
  const input = deepFreeze(structuredClone(fixture));
  const a = readSupplierPriceLists(input);
  assert.deepEqual(a, readSupplierPriceLists(input));
  const shuffled = readSupplierPriceLists({
    ...fixture,
    rows: [...fixture.rows].reverse(),
  });
  assert.equal(shuffled.fingerprint, a.fingerprint);
  const changed = readSupplierPriceLists({
    ...fixture,
    rows: fixture.rows.map((r, i) =>
      i === 0 ? { ...r, pricePaise: 15000 } : r,
    ),
  });
  assert.equal(changed.fingerprint, a.fingerprint);
  assert.notEqual(changed.revision, a.revision);
});

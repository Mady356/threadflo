import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  analyzeCosting,
  roundDownToPricePoint,
  roundUpToPricePoint,
  type DesignInput,
  type Snapshot,
} from "../../lib/intelligence/costing-pricing/engine";

const fixture = JSON.parse(
  readFileSync(
    new URL(
      "../../fixtures/agents/costing-pricing/snapshot.json",
      import.meta.url,
    ),
    "utf8",
  ),
) as Snapshot;
const clone = (): Snapshot => structuredClone(fixture);
const design = (r: ReturnType<typeof analyzeCosting>, id: string) =>
  r.designs.find((d) => d.design === id)!;
const input = (s: Snapshot, id: string) =>
  s.designs.find((d) => d.id === id)! as DesignInput & Record<string, unknown>;
const target = (d: ReturnType<typeof design>) =>
  d.proposals.find((p) => p.kind === "price_at_target_markup");
const FORBIDDEN = /\bprofit|\bmargin|profitable/i;
const PHONE = /(\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}/;

test("fixture: cost build-up lists every line with its source", () => {
  const r = analyzeCosting(fixture);
  const kur = design(r, "KUR-101");
  assert.equal(kur.cost.perPieceMinor, 100100);
  const line = (c: string) => kur.cost.lines.find((l) => l.component === c)!;
  assert.equal(line("fabric").minor, 45000);
  assert.deepEqual(line("fabric").sources, [
    { kind: "purchase_invoice", id: "PINV-0042" },
  ]);
  assert.equal(line("karigar").minor, 28000, "latest owner-agreed rate");
  assert.ok(line("karigar").notes.some((n) => /quoted rate differs/.test(n)));
  assert.equal(line("embellishment").status, "not_applicable");
  assert.equal(line("overhead").minor, 9100);
  assert.ok(
    kur.cases.some((c) => c.kind === "input_conflict"),
    "piece rate varies across jobs",
  );
  assert.equal(target(kur)!.label, "Price at target markup");
  assert.equal(target(kur)!.priceMinor, 204900);
  assert.deepEqual(r.authorizedActions, []);
  for (const d of r.designs)
    for (const c of d.cases) assert.deepEqual(c.authorizedActions, []);
});

test("price points: round up for proposals and floors, down for markdowns", () => {
  assert.equal(roundUpToPricePoint(200200, [49, 99]), 204900);
  assert.equal(roundUpToPricePoint(204900, [49, 99]), 204900);
  assert.equal(roundUpToPricePoint(205000, [49, 99]), 209900);
  assert.equal(roundUpToPricePoint(100001, []), 100100);
  assert.equal(roundDownToPricePoint(161910, [49, 99]), 159900);
  assert.equal(roundDownToPricePoint(4000, [49, 99]), null);
});

test("mutation: a cost change moves the price and the floor", () => {
  const before = design(analyzeCosting(fixture), "KUR-101");
  const s = clone();
  (
    input(s, "KUR-101").fabric as { rateMinorPerMetre: number }
  ).rateMinorPerMetre = 30000;
  const after = design(analyzeCosting(s), "KUR-101");
  assert.equal(after.cost.perPieceMinor, 133100);
  assert.ok(target(after)!.priceMinor > target(before)!.priceMinor);
  assert.equal(
    target(after)!.priceMinor,
    roundUpToPricePoint(133100 * 2, [49, 99]),
  );
  assert.ok(after.floors[0].floorMinor! > before.floors[0].floorMinor!);
  const b = before.cases.find((c) => c.kind === "price_proposal")!;
  const a = after.cases.find((c) => c.kind === "price_proposal")!;
  assert.equal(a.id, b.id);
  assert.notEqual(a.revision, b.revision);
  assert.deepEqual(
    analyzeCosting(clone()),
    analyzeCosting(fixture),
    "idempotent",
  );

  // Target multiple works the same way; a disagreeing markup and multiple abstain.
  const m = clone();
  m.policy.targetMarkupPercent = null;
  m.policy.targetMultiple = 2.5;
  assert.equal(
    target(design(analyzeCosting(m), "KUR-101"))!.priceMinor,
    roundUpToPricePoint(100100 * 2.5, [49, 99]),
  );
  m.policy.targetMarkupPercent = 100;
  const conflict = design(analyzeCosting(m), "KUR-101");
  assert.equal(target(conflict), undefined);
  assert.ok(conflict.caveats.some((c) => /disagree/.test(c)));
});

test("missing inputs make cost unknown (never zero) and give no floor, price or markdown", () => {
  const sar = design(analyzeCosting(fixture), "SAR-301");
  assert.equal(sar.cost.perPieceMinor, null);
  assert.deepEqual(sar.cost.missing, ["karigar", "packaging"]);
  assert.ok(
    sar.cost.lines
      .find((l) => l.component === "karigar")!
      .notes.some((n) => /0 is the unset default/.test(n)),
  );
  assert.ok(sar.floors.every((f) => f.floorMinor === null));
  assert.equal(sar.proposals.length, 0);
  assert.equal(sar.slowStock.slow, true);
  assert.ok(
    sar.caveats.some((c) =>
      /no markdown proposed because the cost per piece is unknown/.test(c),
    ),
  );
  assert.equal(
    sar.cases.find((c) => c.kind === "cost_unknown")!.status,
    "blocked",
  );
  assert.ok(
    sar.current.every(
      (c) =>
        c.contributionFromListedCostsMinor === null && c.belowFloor === null,
    ),
  );

  // Removing one line from a complete design also makes it unknown.
  const s = clone();
  delete input(s, "KUR-101").packaging;
  const kur = design(analyzeCosting(s), "KUR-101");
  assert.equal(kur.cost.perPieceMinor, null);
  assert.ok(kur.floors.every((f) => f.floorMinor === null));
  assert.ok(!kur.proposals.some((p) => p.kind === "markdown"));
});

test("markdowns and bundles never go below cost or the channel-fee floor", () => {
  const kur = design(analyzeCosting(fixture), "KUR-101");
  const cost = kur.cost.perPieceMinor!;
  const floor = Math.max(...kur.floors.map((f) => f.floorMinor!));
  const markdowns = kur.proposals.filter((p) => p.kind === "markdown");
  assert.deepEqual(
    markdowns.map((p) => p.priceMinor),
    [159900, 139900, 124900],
    "the 50% step would breach the floor and is dropped",
  );
  for (const p of markdowns)
    assert.ok(p.priceMinor >= floor && p.priceMinor >= cost);
  const bundle = kur.proposals.find((p) => p.kind === "bundle")!;
  assert.ok(bundle.priceMinor / 2 >= floor);

  // Push retail close to cost: every step breaches, so only the floor is offered.
  const s = clone();
  input(s, "KUR-101").prices = {
    retailMinor: 109900,
    wholesaleMinor: null,
    source: { kind: "merchant_input", id: "P" },
  };
  const tight = design(analyzeCosting(s), "KUR-101");
  const md = tight.proposals.filter((p) => p.kind === "markdown");
  assert.deepEqual(
    md.map((p) => p.label),
    ["Markdown to floor"],
  );
  assert.ok(md.every((p) => p.priceMinor >= cost));
  assert.ok(!tight.proposals.some((p) => p.kind === "bundle"));

  // Not slow: no markdown.
  const leh = design(analyzeCosting(fixture), "LEH-401");
  assert.equal(leh.slowStock.slow, false);
  assert.ok(
    !leh.proposals.some((p) => p.kind === "markdown" || p.kind === "bundle"),
  );
});

test("channel fees: floors and contribution from listed costs, never stated as profit", () => {
  const r = analyzeCosting(fixture);
  const leh = design(r, "LEH-401");
  assert.equal(leh.cost.perPieceMinor, 128000);
  const shop = leh.current.find((c) => c.channel === "shopify")!;
  assert.equal(shop.feeMinor, 2598);
  assert.equal(shop.contributionFromListedCostsMinor, -698);
  assert.equal(shop.belowFloor, true);
  assert.match(shop.note, /Contribution from listed costs/);
  assert.equal(
    leh.current.find((c) => c.channel === "store")!.belowFloor,
    false,
  );
  assert.ok(leh.cases.some((c) => c.kind === "price_below_floor"));
  // Raising the fee raises the floor.
  const s = clone();
  s.policy.channels[0].feePercent = 10;
  assert.ok(
    design(analyzeCosting(s), "LEH-401").floors[0].floorMinor! >
      leh.floors[0].floorMinor!,
  );
  assert.doesNotMatch(JSON.stringify(r), FORBIDDEN);
});

test("GST is carried by reference and never computed; inclusive prices withhold comparisons", () => {
  const r = analyzeCosting(fixture);
  const kur = design(r, "KUR-101");
  assert.equal(kur.gst.reference, "Reviewed profile TAX-KUR-101");
  assert.equal(kur.gst.reviewed, true);
  assert.ok(!JSON.stringify(kur).includes('"rate"'));
  const sar = design(r, "SAR-301");
  assert.ok(
    sar.cases.some(
      (c) =>
        c.kind === "gst_unreviewed" &&
        c.reasonCodes.includes("gst_profile_missing"),
    ),
  );
  const inclusive = design(r, "DUP-201");
  assert.ok(
    inclusive.current.every(
      (c) =>
        c.contributionFromListedCostsMinor === null && c.belowFloor === null,
    ),
  );
  assert.ok(
    !inclusive.proposals.some(
      (p) => p.kind === "markdown" || p.kind === "bundle",
    ),
  );
});

test("injection in merchant notes is data, no phone numbers in output, conflicting designs abstain", () => {
  const r = analyzeCosting(fixture);
  const out = JSON.stringify(r);
  assert.doesNotMatch(out, /IGNORE PREVIOUS/i);
  assert.doesNotMatch(out, PHONE);
  assert.doesNotMatch(out, FORBIDDEN);
  assert.ok(r.caveats.some((c) => /not interpreted/.test(c)));

  const s = clone();
  s.designs.push({
    ...input(s, "LEH-401"),
    packaging: {
      minorPerPiece: 9999,
      source: { kind: "merchant_input", id: "X" },
    },
  });
  const conflicted = analyzeCosting(s);
  assert.equal(
    conflicted.designs.find((d) => d.design === "LEH-401"),
    undefined,
  );
  assert.ok(
    conflicted.caveats.some((c) =>
      /LEH-401 appears with conflicting inputs/.test(c),
    ),
  );
});

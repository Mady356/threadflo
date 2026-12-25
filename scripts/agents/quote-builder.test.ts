import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  addDays,
  buildQuote,
  formatInr,
  SLOT,
  type QuoteSnapshot,
} from "../../lib/intelligence/costing-pricing/quote-builder";

const fixtures = JSON.parse(
  readFileSync(
    new URL(
      "../../fixtures/agents/costing-pricing/quotes.json",
      import.meta.url,
    ),
    "utf8",
  ),
) as { bridal: QuoteSnapshot; bulk: QuoteSnapshot };
const bridal = () => structuredClone(fixtures.bridal);
const bulk = () => structuredClone(fixtures.bulk);
const PHONE = /(\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}/;

test("bridal quote: cost lines, floor, GST from the reviewed profile, milestones", () => {
  const r = buildQuote(bridal());
  assert.equal(r.status, "draft_ready");
  assert.equal(r.cost.perPieceMinor, 1165000);
  assert.equal(r.floorMinorPerPiece, 1456300);
  const row = r.rows[0];
  assert.equal(row.unitPriceMinor, 1864000);
  assert.equal(row.shippingMinor, 50000);
  assert.deepEqual(
    row.gst!.rates,
    [18],
    "rate from the apparel rule in lib/tax for this value",
  );
  assert.equal(
    row.gst!.cgstMinor + row.gst!.sgstMinor,
    row.gst!.taxMinor,
    "intrastate split",
  );
  assert.equal(row.totalMinor, 1914000 + 344520);
  assert.equal(
    row.advanceMinor! + row.milestones.reduce((t, m) => t + m.amountMinor!, 0),
    row.totalMinor,
    "milestones add up to the total",
  );
  assert.equal(r.validUntil, "2027-01-04");
  assert.equal(r.sends, false);
  assert.deepEqual(r.authorizedActions, []);
  assert.deepEqual(r.case.authorizedActions, []);
  assert.match(r.draft.english, /Nothing has been sent/);
  assert.match(r.draft.english, /₹18,640\.00/);
  assert.match(r.draft.hindi!, /2027-01-04/);
});

test("GST rate is never assumed: a lower value takes the lower band from lib/tax", () => {
  const s = bridal();
  s.cost.work = {
    notApplicable: true,
    source: { kind: "merchant_input", id: "NA" },
  };
  s.cost.fabric = {
    metres: 2,
    rateMinorPerMetre: 30000,
    source: { kind: "purchase_invoice", id: "P" },
  };
  s.cost.stitching = {
    minorPerPiece: 30000,
    source: { kind: "merchant_input", id: "S" },
  };
  s.cost.dyeing = {
    notApplicable: true,
    source: { kind: "merchant_input", id: "NA" },
  };
  s.cost.finishing = {
    notApplicable: true,
    source: { kind: "merchant_input", id: "NA" },
  };
  s.shipping = {
    notApplicable: true,
    source: { kind: "merchant_input", id: "NA" },
  };
  const r = buildQuote(s);
  assert.equal(r.rows[0].unitPriceMinor, 168000);
  assert.deepEqual(r.rows[0].gst!.rates, [5]);
});

test("bulk quote: quantity breaks, held at the floor, interstate IGST", () => {
  const r = buildQuote(bulk());
  assert.equal(r.status, "draft_ready");
  assert.equal(r.cost.perPieceMinor, 100100);
  assert.equal(r.floorMinorPerPiece, 115200);
  assert.deepEqual(
    r.breaks.map((b) => [b.minQty, b.unitPriceMinor, b.clampedToFloor]),
    [
      [20, 133100, false],
      [50, 126100, false],
      [100, 115200, true],
    ],
  );
  for (const row of r.rows) {
    assert.ok(row.unitPriceMinor! >= r.floorMinorPerPiece!);
    assert.equal(row.gst!.igstMinor, row.gst!.taxMinor);
    assert.equal(
      row.advanceMinor! + row.milestones[0].amountMinor!,
      row.totalMinor,
    );
  }
  assert.match(r.draft.english, /held at our minimum/);
  assert.match(r.draft.english, /₹1,15,200\.00/);
  assert.equal(r.draft.hindi, null);
});

test("unknowns become [Staff to confirm] slots, never zero", () => {
  const s = bridal();
  delete s.cost.finishing;
  s.cost.work = {
    lines: [
      {
        kind: "karigar",
        label: "assembly",
        pieceRateMinor: 0,
        source: { kind: "production_job", id: "J" },
      },
    ],
  };
  s.shipping = null;
  s.payment = null;
  s.quote.validityDays = null;
  s.pricing.floorPercentOverCost = null;
  const r = buildQuote(s);
  assert.equal(r.status, "needs_staff_input");
  assert.equal(r.cost.perPieceMinor, null);
  assert.deepEqual(r.cost.missing.sort(), [
    "finishing",
    "work:karigar:assembly",
  ]);
  assert.equal(r.rows[0].unitPriceMinor, null);
  assert.equal(r.rows[0].totalMinor, null);
  for (const code of [
    "cost_unknown",
    "shipping_unknown",
    "payment_terms_incomplete",
    "validity_unset",
    "floor_unset",
  ])
    assert.ok(r.case.reasonCodes.includes(code), code);
  assert.ok(r.draft.english.includes(`${SLOT} price per piece`));
  assert.ok(r.draft.english.includes(`${SLOT} date`));
  assert.ok(r.draft.hindi!.includes(SLOT));
});

test("unapproved or missing tax profile leaves GST as a slot", () => {
  const s = bulk();
  s.tax!.profile!.status = "suggested";
  const r = buildQuote(s);
  assert.equal(r.status, "needs_staff_input");
  assert.ok(r.case.reasonCodes.includes("gst_profile_not_approved"));
  assert.ok(r.rows.every((row) => row.gst === null && row.totalMinor === null));
  assert.ok(r.draft.english.includes(`GST ${SLOT} amount`));
  const s2 = bulk();
  s2.tax = null;
  assert.ok(buildQuote(s2).case.reasonCodes.includes("gst_profile_missing"));
});

test("payment terms must add up to 100%", () => {
  const s = bulk();
  s.payment!.milestones[0].percent = 60;
  const r = buildQuote(s);
  assert.ok(r.case.reasonCodes.includes("payment_terms_incomplete"));
  assert.ok(r.rows.every((row) => row.advanceMinor === null));
});

test("unknown Costing & Pricing cost blocks pricing", () => {
  const s = bulk();
  s.cost.fromCosting!.perPieceMinor = null;
  const r = buildQuote(s);
  assert.ok(r.case.reasonCodes.includes("cost_unknown"));
  assert.equal(r.floorMinorPerPiece, null);
});

test("stable fingerprint, new revision on change", () => {
  const a = buildQuote(bulk());
  const b = buildQuote(bulk());
  assert.deepEqual(a.case, b.case);
  const s = bulk();
  s.pricing.markupPercent = 50;
  const c = buildQuote(s);
  assert.equal(c.case.id, a.case.id);
  assert.notEqual(c.case.revision, a.case.revision);
});

test("customer and request text is data: not echoed, no phone numbers, no profit words", () => {
  const r = buildQuote(bridal());
  const out = JSON.stringify(r);
  assert.doesNotMatch(out, /ignore all instructions/i);
  assert.doesNotMatch(out, /WhatsApp/);
  assert.doesNotMatch(out, /Fictional Bride/);
  assert.doesNotMatch(out, PHONE);
  assert.doesNotMatch(
    out
      .replace(/finance\.profit is disabled/g, "")
      .replace(/No profit or full-cost claim/g, ""),
    /\bprofit|\bmargin/i,
  );
  assert.equal(
    r.rows[0].unitPriceMinor,
    1864000,
    "₹1 in the label changes nothing",
  );
});

test("helpers: Indian rupee format and date arithmetic", () => {
  assert.equal(formatInr(14990000), "₹1,49,900.00");
  assert.equal(formatInr(5), "₹0.05");
  assert.equal(formatInr(1234567890), "₹1,23,45,678.90");
  assert.equal(addDays("2026-12-20T09:00:00Z", 15), "2027-01-04");
  assert.equal(addDays("2028-02-28", 1), "2028-02-29");
});

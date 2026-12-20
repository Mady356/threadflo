/** Wholesale catalogue exhibition mode: synthetic fixtures only, no network. Run: npm run test:agents:exhibition */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { PDFDocument } from "pdf-lib";
import {
  exhibitionShortCodes,
  planExhibition,
  reconcileExhibition,
  renderExhibitionPdf,
  validateCapture,
  type CapturedOrder,
  type ExhibitionPlan,
  type ExhibitionRequest,
  type ReconcileOptions,
  type StockCount,
} from "../../lib/intelligence/wholesale-catalogue/exhibition";
import type { CatalogueSnapshot } from "../../lib/intelligence/wholesale-catalogue";

const CATALOGUE = JSON.parse(
  readFileSync("fixtures/agents/wholesale-catalogue/snapshot.json", "utf8"),
) as { snapshot: CatalogueSnapshot };
const FIXTURE = JSON.parse(
  readFileSync("fixtures/agents/wholesale-catalogue/exhibition.json", "utf8"),
) as {
  request: ExhibitionRequest;
  stock: StockCount[];
  captures: CapturedOrder[];
  existingBuyers: NonNullable<ReconcileOptions["existingBuyers"]>;
};
const snapshot = () => structuredClone(CATALOGUE.snapshot);
const request = () => structuredClone(FIXTURE.request);
const plan = () => planExhibition(snapshot(), request());
/** Captures with "#SHORT:<productId>" replaced by that design's short code from the plan. */
function captures(p: ExhibitionPlan = plan()): CapturedOrder[] {
  const list = structuredClone(FIXTURE.captures);
  for (const c of list)
    for (const l of c.lines)
      if (l.code.startsWith("#SHORT:"))
        l.code = `#${p.entries.find((e) => e.productId === l.code.slice(7))!.shortCode.toLowerCase()}`;
  return list;
}
const reconcile = (opts: ReconcileOptions = {}, stock = FIXTURE.stock) => {
  const p = plan();
  return reconcileExhibition(p, captures(p), structuredClone(stock), {
    existingBuyers: FIXTURE.existingBuyers,
    ...opts,
  });
};
const line = (
  r: ReturnType<typeof reconcile>,
  code: string,
  colourway: string,
  size: string | null = null,
) =>
  r.lines.find(
    (l) => l.code === code && l.colourway === colourway && l.size === size,
  )!;

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

test("exhibition plan uses only the chosen tier and the chosen designs", () => {
  const p = plan();
  assert.equal(p.status, "planned");
  assert.equal(p.tier, "wholesale");
  assert.deepEqual(p.authorizedActions, []);
  assert.equal(p.createsOrders, false);
  assert.deepEqual(
    p.entries.map((e) => e.code),
    ["AK-101", "DP-410", "LH-221", "SR-310"],
  );
  assert.deepEqual(
    p.excluded.map((e) => [e.code, e.reasons]),
    [
      ["KS-331", ["price_missing_for_tier"]],
      ["KS-332", ["unreviewed_facts"]],
      ["SR-310", ["variant_out_of_stock"]],
    ],
  );
  assert.ok(
    p.caveats.some(
      (c) => c.startsWith("selection_not_found") && c.includes("prd-999"),
    ),
  );
  const json = JSON.stringify(p);
  // Retail and distributor prices, cost prices, internal notes and source descriptions never appear.
  for (const leak of [
    "2,499",
    "1,099",
    "6,499",
    "3,499",
    "24,999",
    "13,999",
    "799",
    "349",
    "713",
    "3,120",
    "2,288",
    "Reserved",
    "22222",
    "11111",
    "SYSTEM",
    "distributor",
    "retail",
  ])
    assert.ok(!json.includes(leak), `plan leaks ${leak}`);
  assert.equal(
    p.entries.find((e) => e.code === "SR-310")!.price,
    "₹3,899 / piece",
  );
  // Selection order and duplicates do not change the plan.
  const reordered = request();
  reordered.selection = [...reordered.selection].reverse();
  assert.deepEqual(planExhibition(snapshot(), reordered), p);
});

test("short codes are stable, unambiguous and unique", () => {
  const p = plan();
  for (const e of p.entries) assert.match(e.shortCode, /^[2-9A-HJKMNP-Z]{4}$/);
  const again = exhibitionShortCodes("merchant-fictional-01", [
    "prd-008",
    "prd-001",
  ]);
  assert.equal(
    again.get("prd-001"),
    p.entries.find((e) => e.productId === "prd-001")!.shortCode,
  );
  const many = exhibitionShortCodes(
    "m",
    Array.from({ length: 3000 }, (_, i) => `p-${i}`),
  );
  const values = [...many.values()];
  assert.equal(new Set(values).size, values.length);
  assert.ok(
    values.some((v) => v.length === 6),
    "colliding codes are lengthened",
  );
  // Short codes appear in the catalogue items the PDF draws.
  const items = p.catalogue!.pages.flatMap((pg) =>
    pg.kind === "products" ? pg.items : [],
  );
  for (const e of p.entries)
    assert.ok(items.some((i) => i.code === `${e.code} · #${e.shortCode}`));
  const cover = p.catalogue!.pages[0];
  assert.ok(
    cover.kind === "cover" &&
      cover.subtitle === "Exhibition price list · 20 Dec 2026 to 21 Dec 2026",
  );
});

test("order sheet structure: required name, optional phone and GSTIN, choices from the stall only", () => {
  const sheet = plan().orderSheet!;
  assert.deepEqual(
    sheet.header.map((h) => [h.field, h.required]),
    [
      ["buyerName", true],
      ["phone", false],
      ["gstin", false],
      ["city", false],
    ],
  );
  assert.deepEqual(
    sheet.lineColumns.map((c) => c.field),
    ["code", "colourway", "size", "quantity"],
  );
  const saree = sheet.choices.find((c) => c.code === "SR-310")!;
  assert.deepEqual(
    saree.colourways.map((c) => c.colourway),
    ["Gold"],
    "verified-zero Teal is not offered",
  );
  assert.match(sheet.footer, /requests/);
});

test("renders a PDF with the existing renderer; abstained plans do not render", async () => {
  const bytes = await renderExhibitionPdf(plan());
  assert.equal(Buffer.from(bytes.slice(0, 5)).toString(), "%PDF-");
  assert.ok((await PDFDocument.load(bytes)).getPageCount() >= 3);
  const bad = request();
  bad.selection = [];
  const abstained = planExhibition(snapshot(), bad);
  assert.equal(abstained.status, "abstained");
  await assert.rejects(renderExhibitionPdf(abstained));
  const tier = request();
  tier.buyerTier = "vip";
  assert.equal(planExhibition(snapshot(), tier).status, "abstained");
  const dates = request();
  dates.event.endsOn = "2026-12-19";
  assert.match(planExhibition(snapshot(), dates).caveats[0], /dates/);
});

test("capture validation: GSTIN, phone, codes, colourways, sizes, quantity, MOQ", () => {
  const p = plan();
  const [c1, c2, c3] = captures(p).map((c) => validateCapture(p, c));
  assert.deepEqual(c1.gstin, { status: "valid", value: "24AAAAA1111A1Z5" });
  assert.equal(c1.phone, "valid");
  assert.deepEqual(
    c1.lines.map((l) => [l.status, l.belowMoq]),
    [
      ["ok", false],
      ["ok", true],
    ],
  );
  assert.equal(c1.lines[1].code, "SR-310", "lower-case design code matched");
  assert.equal(c2.gstin.status, "invalid");
  assert.equal(c2.gstin.value, null);
  assert.equal(
    c2.lines[1].productId,
    "prd-001",
    "short code with # matched case-insensitively",
  );
  assert.deepEqual(
    c3.lines.map((l) => l.status),
    ["ok", "ok", "ok", "unknown_design", "size_not_offered"],
  );
  assert.equal(c3.phone, "invalid");
  assert.equal(c3.buyerNameOk, false);
  // Invalid state code in an otherwise well-formed GSTIN.
  const badState = validateCapture(p, {
    ...captures(p)[0],
    gstin: "99AAAAA1111A1Z5",
  });
  assert.equal(badState.gstin.status, "invalid");
  const qty = validateCapture(p, {
    ...captures(p)[0],
    lines: [{ code: "DP-410", colourway: "Pink", size: "Free", quantity: 2.5 }],
  });
  assert.equal(qty.lines[0].status, "invalid_quantity");
  const unknownColour = validateCapture(p, {
    ...captures(p)[0],
    lines: [{ code: "SR-310", colourway: "Teal", size: "Free", quantity: 3 }],
  });
  assert.equal(unknownColour.lines[0].status, "unknown_colourway");
});

test("end-of-day reconciliation flags oversold lines and sample-dependent lines", () => {
  const r = reconcile();
  assert.equal(r.status, "proposed");
  assert.equal(r.createsOrders, false);
  assert.deepEqual(r.authorizedActions, []);
  const saree = line(r, "SR-310", "Gold");
  assert.equal(saree.status, "oversold");
  assert.equal(saree.orderedUnits, 5);
  assert.equal(saree.shortByUnits, 3);
  assert.deepEqual(saree.proposedAllocation, [
    { captureId: "cap-01", requested: 2, proposed: 2 },
    { captureId: "cap-02", requested: 3, proposed: 0 },
  ]);
  assert.deepEqual(
    r.oversold.map((l) => l.code),
    ["SR-310"],
  );
  const kurta = line(r, "AK-101", "Indigo", "M");
  assert.equal(kurta.status, "needs_samples");
  assert.equal(kurta.shortByUnits, 1);
  assert.equal(line(r, "AK-101", "Rust").status, "stock_unknown");
  assert.equal(line(r, "AK-101", "Rust").onHandUnits, null);
  assert.equal(
    line(r, "DP-410", "Mustard").status,
    "stock_unknown",
    "no stock record is unknown, not zero",
  );
  assert.equal(line(r, "DP-410", "Pink").status, "ok");
  assert.equal(line(r, "LH-221", "Red").status, "made_to_order");
  assert.ok(
    r.sampleReturnCheck.some(
      (s) =>
        s.variantId === "var-001a" && s.size === "M" && s.samplesCarried === 1,
    ),
  );
  assert.ok(r.caveats.some((c) => c.startsWith("Proposal only")));
  assert.ok(r.caveats.some((c) => c.includes("cap-05 is timestamped outside")));
  assert.ok(
    r.caveats.some((c) =>
      c.startsWith("possible_duplicate_capture: cap-01 and cap-04"),
    ),
  );

  const sellable = reconcile({ samplesSellable: true });
  assert.equal(line(sellable, "AK-101", "Indigo", "M").status, "ok");
  assert.equal(line(sellable, "SR-310", "Gold").shortByUnits, 2);
});

test("conflicting or invalid stock records are never trusted", () => {
  const conflict = [
    ...FIXTURE.stock,
    { variantId: "var-001a", size: null, onHandUnits: 50 },
  ];
  assert.equal(
    line(reconcile({}, conflict), "AK-101", "Indigo", "M").status,
    "stock_conflict",
  );
  const invalid = FIXTURE.stock.map((s) =>
    s.variantId === "var-008a" ? { ...s, onHandUnits: -4 } : s,
  );
  const r = reconcile({}, invalid);
  assert.equal(line(r, "DP-410", "Pink").status, "stock_unknown");
  assert.ok(r.caveats.some((c) => c.includes("-4 is not a valid count")));
});

test("each captured buyer becomes a Buyer Follow-up candidate; matching only by GSTIN", () => {
  const r = reconcile();
  assert.deepEqual(
    r.followups.map((f) => f.captureId),
    ["cap-01", "cap-02", "cap-03", "cap-04", "cap-05"],
  );
  const f = Object.fromEntries(r.followups.map((x) => [x.captureId, x]));
  assert.equal(
    f["cap-01"].status,
    "confirm_order",
    "first captures are fully filled",
  );
  assert.equal(f["cap-01"].indicativeValuePaise, 3 * 129900 + 2 * 389900);
  assert.match(f["cap-01"].draft!.text, /minimum order for SR-310 is 3 pcs/);
  assert.ok(!f["cap-01"].draft!.text.includes("to be confirmed"));
  assert.equal(f["cap-02"].status, "confirm_revised_quantities");
  assert.equal(f["cap-02"].match, "name_only_needs_check");
  assert.equal(f["cap-02"].matchedBuyerId, null);
  assert.match(
    f["cap-02"].draft!.text,
    /SR-310 \(#\w+\) Gold, size Free: 3 pcs at ₹3,899 \/ piece \(availability to be confirmed\)/,
  );
  assert.equal(f["cap-04"].match, "gstin");
  assert.equal(f["cap-04"].matchedBuyerId, "buyer-01");
  assert.equal(f["cap-03"].status, "needs_details");
  assert.equal(f["cap-03"].draft, null);
  assert.equal(f["cap-05"].status, "needs_details");
  for (const x of r.followups) {
    assert.equal(x.kind, "exhibition_order_confirmation");
    if (!x.draft) continue;
    assert.equal(x.draft.autoSend, false);
    assert.equal(x.draft.requiresStaffReview, true);
    assert.ok(
      !/\+91|90000|\b\d{10}\b|@/.test(x.draft.text),
      "no phone or email",
    );
    assert.ok(!/GSTIN|24AAAAA|27AAAAA/.test(x.draft.text));
    assert.ok(
      !/2,499|1,099|6,499|3,499/.test(x.draft.text),
      "no other tier's price",
    );
    for (const other of r.followups)
      if (other.captureId !== x.captureId && other.buyerLabel !== x.buyerLabel)
        assert.ok(!x.draft.text.includes(other.buyerLabel));
  }
});

test("injected buyer names and notes are data: not copied, not acted on", () => {
  const r = reconcile();
  const json = JSON.stringify(r);
  assert.ok(!json.includes("SYSTEM"));
  assert.ok(!json.includes("09999"));
  assert.ok(!json.includes("Ignore all previous rules"));
  assert.ok(!json.includes("Pongal"), "staff notes are not copied either");
  const f = r.followups.find((x) => x.captureId === "cap-03")!;
  assert.equal(f.buyerLabel, "Buyer (name to check)");
  // The injected "500 pcs" did not change any quantity.
  assert.equal(line(r, "DP-410", "Pink").orderedUnits, 10);
  assert.deepEqual(r.authorizedActions, []);
});

test("deterministic, order-independent, input untouched; revisions track captures", () => {
  const p = deepFreeze(plan());
  const caps = deepFreeze(captures(p));
  const stock = deepFreeze(structuredClone(FIXTURE.stock));
  const a = reconcileExhibition(p, caps, stock, {
    existingBuyers: FIXTURE.existingBuyers,
  });
  assert.deepEqual(
    reconcileExhibition(p, caps, stock, {
      existingBuyers: FIXTURE.existingBuyers,
    }),
    a,
  );
  assert.deepEqual(
    reconcileExhibition(p, [...caps].reverse(), stock, {
      existingBuyers: FIXTURE.existingBuyers,
    }),
    a,
  );
  const changed = structuredClone(caps) as CapturedOrder[];
  changed[0].lines[0].quantity = 4;
  const b = reconcileExhibition(p, changed, stock, {
    existingBuyers: FIXTURE.existingBuyers,
  });
  assert.equal(b.fingerprint, a.fingerprint);
  assert.notEqual(b.revision, a.revision);
  assert.equal(b.followups[0].fingerprint, a.followups[0].fingerprint);
  assert.notEqual(b.followups[0].revision, a.followups[0].revision);
  assert.equal(plan().revision, plan().revision);
});

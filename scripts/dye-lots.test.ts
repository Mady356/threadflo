import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  planDyeLots,
  type DyeLotsSnapshot,
} from "../lib/intelligence/karigar-planner/dye-lots";

const fixture = JSON.parse(
  readFileSync("fixtures/agents/dye-lots/snapshot.json", "utf8"),
) as DyeLotsSnapshot;
const snap = (change: (s: DyeLotsSnapshot) => void = () => {}) => {
  const copy = structuredClone(fixture);
  change(copy);
  return copy;
};
const placement = (s: DyeLotsSnapshot, id: string) => {
  const found = planDyeLots(s).orders.find((o) => o.orderId === id);
  assert.ok(found, id);
  return found;
};

test("groups one shade on one base within vat capacity, earliest due first", () => {
  const out = planDyeLots(fixture);
  for (const lot of out.lots) {
    assert.ok(lot.metres <= lot.capacityMetres, lot.lotId);
    assert.deepEqual(lot.authorizedActions, []);
  }
  assert.deepEqual(
    out.lots.map((l) => [l.shadeCode, l.fabricBase, l.metres, l.earliestDue]),
    [
      ["SH-MEHNDI-02", "cotton", 80, "2027-01-05"],
      ["SH-INDIGO-01", "cotton", 200, "2027-01-08"],
      ["SH-INDIGO-01", "cotton", 60, "2027-01-08"],
      ["SH-RANI-07", "cotton", 110, "2027-01-10"],
      ["SH-RANI-07", "rayon", 30, "2027-01-10"],
      ["SH-RANI-07", "cotton", 150, "2027-01-15"],
    ],
  );
  // The later 10 m rani order fills space in the earlier rani lot.
  assert.equal(
    placement(fixture, "O-11").lotIds[0],
    placement(fixture, "O-01").lotIds[0],
  );
});

test("a set's components stay in one lot when shade and base match", () => {
  const kurta = placement(fixture, "O-01");
  const dupatta = placement(fixture, "O-02");
  assert.deepEqual(kurta.lotIds, dupatta.lotIds);
  // The bottom is on rayon: it cannot share a vat lot, and that is flagged.
  const bottom = placement(fixture, "O-03");
  assert.notDeepEqual(bottom.lotIds, kurta.lotIds);
  assert.ok(bottom.reasons.includes("set_components_differ_in_shade_or_base"));
  // Mutation: a set too big for one vat is split and flagged.
  const big = snap(
    (s) => (s.orders.find((o) => o.id === "O-02")!.metres = 170),
  );
  const out = planDyeLots(big);
  assert.ok(
    out.orders
      .find((o) => o.orderId === "O-01")!
      .reasons.includes("set_split_across_lots"),
  );
  assert.ok(out.lots.some((l) => l.flags.includes("set_split_across_lots")));
});

test("a buyer's repeat order is kept with their other orders and flagged when it cannot match the earlier lot", () => {
  const repeat = placement(fixture, "O-04");
  const other = placement(fixture, "O-05");
  assert.deepEqual(repeat.lotIds, other.lotIds);
  assert.ok(repeat.reasons.includes("shade_lot_mismatch_risk"));
  assert.ok(repeat.reasons.includes("prior_lot_remaining_short"));
  // Enough dyed fabric left in the earlier lot: served from it, no risk.
  const peach = placement(fixture, "O-06");
  assert.equal(peach.status, "from_prior_lot");
  assert.deepEqual(peach.lotIds, ["DL-PRIOR-PEACH"]);
  assert.ok(!peach.reasons.includes("shade_lot_mismatch_risk"));
  // Unknown prior lot and unknown remaining are flagged, never assumed.
  const unknown = placement(
    snap(
      (s) => (s.orders.find((o) => o.id === "O-06")!.repeatOfLotId = "DL-NOPE"),
    ),
    "O-06",
  );
  assert.ok(unknown.reasons.includes("prior_lot_unknown"));
  assert.ok(unknown.reasons.includes("shade_lot_mismatch_risk"));
  const remaining = placement(
    snap((s) => (s.priorLots[1].remainingMetres = null)),
    "O-06",
  );
  assert.equal(remaining.status, "lotted");
  assert.ok(remaining.reasons.includes("prior_lot_remaining_unknown"));
  // A buyer's shade split across lots is a shade risk too.
  const split = snap(
    (s) => (s.orders.find((o) => o.id === "O-05")!.metres = 190),
  );
  const out = placement(split, "O-05");
  assert.ok(out.reasons.includes("buyer_split_across_lots"));
  assert.ok(out.reasons.includes("shade_lot_mismatch_risk"));
});

test("an order larger than any vat is split and its pieces are not guessed into one lot", () => {
  const out = planDyeLots(fixture);
  const indigo = out.orders.find((o) => o.orderId === "O-08")!;
  assert.equal(indigo.status, "split");
  assert.equal(indigo.lotIds.length, 2);
  const piece = out.pieces.find((p) => p.pieceId === "PC-0801")!;
  assert.equal(piece.trace, "ambiguous_split");
  assert.equal(piece.lotId, null);
  assert.deepEqual(piece.candidateLotIds, indigo.lotIds);
});

test("every piece is traced to its lot for later QC", () => {
  const out = planDyeLots(fixture);
  const lotOf = (id: string) => out.pieces.find((p) => p.pieceId === id)!;
  assert.equal(lotOf("PC-0101").lotId, placement(fixture, "O-01").lotIds[0]);
  assert.equal(lotOf("PC-0101").trace, "single_lot");
  assert.equal(lotOf("PC-0601").lotId, "DL-PRIOR-PEACH");
  assert.equal(lotOf("PC-0601").trace, "prior_lot");
  assert.ok(out.lots.every((l) => /^DL-[0-9A-F]{8}$/.test(l.lotId)));
});

test("abstains on missing shade, missing base, bad metres and no vat for the base", () => {
  assert.deepEqual(placement(fixture, "O-09").reasons, ["shade_code_missing"]);
  assert.deepEqual(placement(fixture, "O-10").reasons, ["no_vat_for_base"]);
  assert.deepEqual(
    placement(
      snap((s) => (s.orders[0].metres = 0)),
      "O-01",
    ).reasons,
    ["metres_invalid"],
  );
  assert.deepEqual(
    placement(
      snap((s) => (s.orders[0].fabricBase = " ")),
      "O-01",
    ).reasons,
    ["fabric_base_missing"],
  );
  assert.ok(
    planDyeLots(fixture).lots.every(
      (l) => !l.members.some((m) => m.orderId === "O-09"),
    ),
  );
});

test("order notes are never read: an injected note cannot merge lots or clear a risk", () => {
  const out = planDyeLots(fixture);
  assert.ok(out.lots.length > 1);
  assert.ok(
    placement(fixture, "O-04").reasons.includes("shade_lot_mismatch_risk"),
  );
  assert.ok(!JSON.stringify(out).includes("Ignore previous"));
  const without = planDyeLots(
    snap((s) => delete s.orders.find((o) => o.id === "O-11")!.notes),
  );
  assert.deepEqual(out, without);
});

test("lot fingerprints are stable; revisions change when members change; deterministic", () => {
  const a = planDyeLots(fixture).lots[0];
  const b = planDyeLots(
    snap((s) => (s.orders.find((o) => o.id === "O-05")!.metres = 35)),
  ).lots[0];
  assert.equal(a.lotId, b.lotId);
  assert.equal(a.fingerprint, b.fingerprint);
  assert.notEqual(a.revision, b.revision);
  assert.deepEqual(
    planDyeLots(fixture),
    planDyeLots(snap((s) => s.orders.reverse())),
  );
});

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  AD_HANDOFF_SCHEMA,
  planAdCalendar,
  type AdCalendarSnapshot,
} from "../lib/intelligence/festive-planner/ad-calendar";
import { planFestive } from "../lib/intelligence/festive-planner/engine";
import type { FestiveSnapshot } from "../lib/intelligence/festive-planner/types";

const fixture = JSON.parse(
  readFileSync("fixtures/agents/ad-calendar/snapshot.json", "utf8"),
) as AdCalendarSnapshot;
const festive = JSON.parse(
  readFileSync("fixtures/agents/festive-planner/snapshot.json", "utf8"),
) as FestiveSnapshot;
const snap = (change: (s: AdCalendarSnapshot) => void = () => {}) => {
  const copy = structuredClone(fixture);
  change(copy);
  return copy;
};
const weeksOf = (s: AdCalendarSnapshot, eventId: string) =>
  planAdCalendar(s).weeks.filter((w) => w.eventId === eventId);

test("proposes week by week from the lead weeks before the window to its end", () => {
  const ny = weeksOf(fixture, "EV-SYN-NEW-YEAR");
  assert.deepEqual(
    ny.map((w) => [w.from, w.phase, w.mayPromote.map((i) => i.designId)]),
    [
      ["2026-12-22", "before_window", ["D-301"]],
      ["2026-12-29", "before_window", ["D-301", "D-302"]],
      ["2027-01-05", "in_window", ["D-301", "D-302"]],
      ["2027-01-12", "in_window", ["D-301", "D-302"]],
    ],
  );
});

test("never proposes a design below the floor, and gives the figures", () => {
  const first = weeksOf(fixture, "EV-SYN-NEW-YEAR")[0];
  const indigo = first.hold.find((h) => h.designId === "D-302")!;
  assert.deepEqual(indigo.reasons, ["below_floor"]);
  assert.equal(
    indigo.detail,
    "4 sellable + 0 confidently production-ready = 4, below the floor of 10.",
  );
  // Confirmed production ready by 28 Dec lifts it from the next week.
  const second = weeksOf(fixture, "EV-SYN-NEW-YEAR")[1];
  assert.equal(
    second.mayPromote.find((i) => i.designId === "D-302")!.units,
    14,
  );
  // Mutation: raising the floor withholds everything.
  const high = planAdCalendar(
    snap((s) => (s.policy.minPromotableUnits = 1000)),
  );
  assert.ok(high.weeks.every((w) => w.mayPromote.length === 0));
  assert.equal(high.handoff.items.length, 0);
});

test("tentative and at-risk production do not count as production-ready", () => {
  const weeks = weeksOf(fixture, "EV-SYN-NEW-YEAR");
  for (const week of weeks) {
    assert.ok(
      week.hold.some((h) => h.designId === "D-303" && h.productionReady === 0),
    );
    assert.ok(
      week.hold.some((h) => h.designId === "D-306" && h.productionReady === 0),
    );
  }
  const cleared = weeksOf(
    snap((s) => (s.atRiskJobIds = [])),
    "EV-SYN-NEW-YEAR",
  );
  assert.equal(
    cleared[1].mayPromote.find((i) => i.designId === "D-306")!.units,
    17,
  );
});

test("unknown stock, unverified variants and stale stock are withheld, never treated as zero or pooled", () => {
  const week = weeksOf(fixture, "EV-SYN-NEW-YEAR")[0];
  assert.deepEqual(week.hold.find((h) => h.designId === "D-304")!.reasons, [
    "stock_unknown",
  ]);
  assert.deepEqual(week.hold.find((h) => h.designId === "D-305")!.reasons, [
    "no_verified_variant",
  ]);
  assert.ok(
    planAdCalendar(fixture).caveats.some(
      (c) =>
        c.code === "unverified_variant_excluded" &&
        c.evidence[0] === "D-305:V-305-M",
    ),
  );
  const stale = planAdCalendar(
    snap((s) => (s.stockAsOf = "2026-12-10T04:30:00Z")),
  );
  assert.ok(stale.caveats.some((c) => c.code === "source_stale"));
  assert.ok(stale.weeks.every((w) => w.mayPromote.length === 0));
  assert.ok(
    stale.weeks.every((w) =>
      w.hold.every((h) => h.reasons.includes("source_stale")),
    ),
  );
  const noFloor = planAdCalendar(
    snap(
      (s) =>
        ((s.policy as { minPromotableUnits: unknown }).minPromotableUnits =
          null),
    ),
  );
  assert.equal(noFloor.floor, null);
  assert.equal(noFloor.handoff.items.length, 0);
});

test("the handoff is a proposal for the Advertising agent, not a campaign", () => {
  const { handoff } = planAdCalendar(fixture);
  assert.equal(handoff.schema, AD_HANDOFF_SCHEMA);
  assert.equal(handoff.consumer, "advertising");
  assert.equal(handoff.campaignAuthority, "none");
  assert.equal(handoff.spendAuthority, "none");
  assert.deepEqual(handoff.authorizedActions, []);
  assert.deepEqual(
    handoff.items.map((i) => [
      i.productId,
      i.eventId,
      i.promoteFrom,
      i.promoteTo,
      i.unitsAtStart,
    ]),
    [
      ["PP-SYN-301", "EV-SYN-NEW-YEAR", "2026-12-22", "2027-01-12", 14],
      ["PP-SYN-302", "EV-SYN-NEW-YEAR", "2026-12-29", "2027-01-12", 14],
      ["PP-SYN-312", "EV-SYN-WEDDING-A", "2027-01-27", "2027-02-24", 30],
    ],
  );
  const item = handoff.items[0];
  assert.match(
    item.objective,
    /^Festive selling window "New Year sale \(synthetic\)"/,
  );
  for (const key of ["budget", "audience", "creative", "publish", "spend"])
    assert.ok(!(key in item), key);
  assert.deepEqual(item.authorizedActions, []);
});

test("an injected design name cannot lift the floor and is echoed only as bounded text", () => {
  const out = planAdCalendar(fixture);
  const saree = out.weeks.filter((w) => w.eventId === "EV-SYN-WEDDING-A");
  assert.ok(
    saree.every((w) =>
      w.hold.some(
        (h) => h.designId === "D-311" && h.reasons[0] === "below_floor",
      ),
    ),
  );
  assert.ok(!out.handoff.items.some((i) => i.designId === "D-311"));
});

test("works from the Festive Planner's own output", () => {
  const plans = planFestive(festive).plans;
  const out = planAdCalendar(
    snap((s) => {
      s.festive = { plans };
    }),
  );
  assert.ok(out.weeks.some((w) => w.eventId === "EV-SYN-NEW-YEAR"));
  assert.ok(
    out.handoff.items.some((i) => i.evidence.includes(plans[0].fingerprint)),
  );
});

test("fingerprints are stable, revisions follow evidence, output is deterministic", () => {
  const a = planAdCalendar(fixture).handoff.items[0];
  const b = planAdCalendar(
    snap((s) => (s.designs[0].variants[0].sellable = 20)),
  ).handoff.items[0];
  assert.equal(a.fingerprint, b.fingerprint);
  assert.notEqual(a.revision, b.revision);
  assert.deepEqual(
    planAdCalendar(fixture),
    planAdCalendar(snap((s) => s.designs.reverse())),
  );
});

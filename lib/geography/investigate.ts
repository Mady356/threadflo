/**
 * Area-level investigations that combine a merchant's aggregate order
 * observations with public area statistics.
 *
 * Inputs are aggregates per PIN (counts only). Outputs keep three things
 * apart: what the merchant observed, what public sources say about the area,
 * and what is merely a hypothesis worth testing. Nothing is inferred about any
 * individual customer, and no figure here is a demand or sales forecast.
 */
import { parseCsv } from "../threadflo/csv";
import { lookupPin, type PinDirectory } from "./india-pin";
import type { CensusDistrict } from "./census2011";
import type { DistrictJoin } from "./crosswalk";

export type PinActivity = {
  pin: string;
  orders: number;
  /** Shipments that reached a final state (delivered or returned to origin). */
  shipped?: number;
  returnedToOrigin?: number;
  /** Units sold by variant label, e.g. { Black: 12, Beige: 4 }. */
  variants?: Record<string, number>;
};

export type AreaRow = {
  key: string;
  label: string;
  join: { method: DistrictJoin["method"]; confidence: DistrictJoin["confidence"]; notes: string[] };
  observed: { pins: string[]; orders: number; shipped: number; returnedToOrigin: number; variants: Record<string, number> };
  public: {
    households2011: number;
    population2011: number;
    densityPerSqKm: number | null;
    urbanShare: number | null;
    householdsWithTv: number | null;
    householdsWithInternetComputer: number | null;
    householdsWithTwoWheeler: number | null;
  };
};

export type Interval = { estimate: number; low: number; high: number };

/** Wilson score interval for a proportion (95%). */
export function wilson(successes: number, n: number, z = 1.96): Interval | null {
  if (!n) return null;
  const p = successes / n, d = 1 + z * z / n;
  const centre = (p + z * z / (2 * n)) / d, half = (z * Math.sqrt((p * (1 - p)) / n + z * z / (4 * n * n))) / d;
  const r = (x: number) => Math.round(x * 1000) / 1000;
  return { estimate: r(p), low: r(Math.max(0, centre - half)), high: r(Math.min(1, centre + half)) };
}

/** Approximate 95% interval for a Poisson count (Byar). */
export function poisson(count: number): { low: number; high: number } {
  const low = count === 0 ? 0 : count * (1 - 1 / (9 * count) - 1.96 / (3 * Math.sqrt(count))) ** 3;
  const c1 = count + 1, high = c1 * (1 - 1 / (9 * c1) + 1.96 / (3 * Math.sqrt(c1))) ** 3;
  return { low, high };
}

export type Unjoined = { pin: string; orders: number; reason: string };

export function buildAreaRows(
  activity: PinActivity[],
  directory: PinDirectory,
  join: (district: string, state: string) => DistrictJoin,
): { rows: AreaRow[]; unjoined: Unjoined[]; coverage: { orders: number; joinedOrders: number; highConfidenceOrders: number } } {
  const rows = new Map<string, AreaRow>();
  const unjoined: Unjoined[] = [];
  let orders = 0, joinedOrders = 0, high = 0;
  for (const a of activity) {
    orders += a.orders;
    const l = lookupPin(directory, a.pin);
    if (!l.confident) { unjoined.push({ pin: a.pin, orders: a.orders, reason: `PIN ${l.status.replace(/_/g, " ")}` }); continue; }
    const j = join(l.place.district!, l.place.state!);
    if (!j.to) { unjoined.push({ pin: a.pin, orders: a.orders, reason: `District ${l.place.district} has no 2011 match` }); continue; }
    const d: CensusDistrict = j.to;
    joinedOrders += a.orders;
    if (j.confidence === "high") high += a.orders;
    const row = rows.get(d.key) ?? {
      key: d.key, label: `${d.name}, ${d.state}`,
      join: { method: j.method, confidence: j.confidence, notes: j.notes },
      observed: { pins: [], orders: 0, shipped: 0, returnedToOrigin: 0, variants: {} },
      public: {
        households2011: d.households, population2011: d.population,
        densityPerSqKm: d.areaSqKm ? Math.round(d.population / d.areaSqKm) : null,
        urbanShare: d.urbanPopulationShare,
        householdsWithTv: d.households2011?.television ?? null,
        householdsWithInternetComputer: d.households2011?.computerWithInternet ?? null,
        householdsWithTwoWheeler: d.households2011?.twoWheeler ?? null,
      },
    };
    // A PIN mapped to a parent district is weaker than any other route into the same district.
    const rank = { high: 3, medium: 2, low: 1, none: 0 } as const;
    if (rank[j.confidence] < rank[row.join.confidence]) row.join = { method: j.method, confidence: j.confidence, notes: j.notes };
    row.observed.pins.push(a.pin);
    row.observed.orders += a.orders;
    row.observed.shipped += a.shipped ?? 0;
    row.observed.returnedToOrigin += a.returnedToOrigin ?? 0;
    for (const [k, v] of Object.entries(a.variants ?? {})) row.observed.variants[k] = (row.observed.variants[k] ?? 0) + v;
    rows.set(d.key, row);
  }
  return { rows: [...rows.values()].sort((x, y) => y.observed.orders - x.observed.orders), unjoined, coverage: { orders, joinedOrders, highConfidenceOrders: high } };
}

/** Where might a merchant test advertising? Orders per 2011 household, relative to the merchant's own average. */
export function advertisingTestCandidates(rows: AreaRow[]) {
  const totalOrders = rows.reduce((s, r) => s + r.observed.orders, 0);
  const totalHh = rows.reduce((s, r) => s + r.public.households2011, 0);
  const base = totalOrders / totalHh;
  return rows.map((r) => {
    const expected = base * r.public.households2011;
    const ci = poisson(r.observed.orders);
    const index = { estimate: r.observed.orders / expected, low: ci.low / expected, high: ci.high / expected };
    const reading = r.observed.orders < 10 ? "too few orders to rank"
      : index.high < 1 ? "below this merchant's average reach, with confidence"
      : index.low > 1 ? "above this merchant's average reach, with confidence"
      : "not distinguishable from average";
    return {
      key: r.key, label: r.label, joinConfidence: r.join.confidence,
      observedOrders: r.observed.orders,
      ordersPer100kHouseholds: Math.round((r.observed.orders / r.public.households2011) * 100000 * 10) / 10,
      reachIndex: { estimate: round2(index.estimate), low: round2(index.low), high: round2(index.high) },
      reading,
      suggestion: reading.startsWith("below") && r.public.households2011 > 200000
        ? "Candidate for a geo-split ad test: large base, under-reached. Compare against a matched holdout district."
        : reading.startsWith("above") ? "Existing strength. Use as the comparison arm rather than the test arm." : null,
    };
  }).sort((a, b) => a.reachIndex.estimate - b.reachIndex.estimate);
}

/** Do regional product preferences differ? Variant share per area vs the rest, with intervals. */
export function variantPreference(rows: AreaRow[], variant: string, minUnits = 30) {
  const all = rows.reduce((s, r) => s + Object.values(r.observed.variants).reduce((a, b) => a + b, 0), 0);
  const allV = rows.reduce((s, r) => s + (r.observed.variants[variant] ?? 0), 0);
  return rows.map((r) => {
    const n = Object.values(r.observed.variants).reduce((a, b) => a + b, 0);
    const k = r.observed.variants[variant] ?? 0;
    const here = wilson(k, n), rest = wilson(allV - k, all - n);
    const reading = n < minUnits ? `fewer than ${minUnits} units; no reading`
      : here && rest && here.low > rest.high ? `${variant} over-represented here`
      : here && rest && here.high < rest.low ? `${variant} under-represented here`
      : "no clear difference";
    return { key: r.key, label: r.label, units: n, share: here, restShare: rest, reading };
  });
}

/** Where does delivery or return performance warrant investigation? */
export function returnToOriginReview(rows: AreaRow[], minShipped = 20) {
  const shipped = rows.reduce((s, r) => s + r.observed.shipped, 0), rto = rows.reduce((s, r) => s + r.observed.returnedToOrigin, 0);
  const overall = wilson(rto, shipped);
  return {
    overall,
    areas: rows.map((r) => {
      const here = wilson(r.observed.returnedToOrigin, r.observed.shipped);
      const reading = r.observed.shipped < minShipped ? `fewer than ${minShipped} shipments; no reading`
        : here && overall && here.low > overall.estimate ? "return-to-origin rate above the merchant's overall rate; investigate courier, COD and address quality"
        : here && overall && here.high < overall.estimate ? "below the overall rate"
        : "within normal variation";
      return { key: r.key, label: r.label, shipped: r.observed.shipped, returnedToOrigin: r.observed.returnedToOrigin, rate: here, reading };
    }),
  };
}

/**
 * Which areas deserve further market research? A transparent score, not a
 * forecast: a large 2011 household base with consumer-durable ownership, where
 * the merchant currently has few orders. Every input is shown.
 */
export function researchPriority(rows: AreaRow[]) {
  const scored = rows.map((r) => {
    const durables = r.public.householdsWithTv ?? 0;
    const addressable = r.public.households2011 * durables;
    const ordersPer100k = (r.observed.orders / r.public.households2011) * 100000;
    return { key: r.key, label: r.label, households2011: r.public.households2011, tvShare2011: r.public.householdsWithTv, addressableHouseholds2011: Math.round(addressable), observedOrders: r.observed.orders, ordersPer100kHouseholds: Math.round(ordersPer100k * 10) / 10, joinConfidence: r.join.confidence };
  });
  const maxA = Math.max(...scored.map((s) => s.addressableHouseholds2011), 1);
  const maxO = Math.max(...scored.map((s) => s.ordersPer100kHouseholds), 1);
  return scored.map((s) => ({
    ...s,
    score: round2(s.addressableHouseholds2011 / maxA - s.ordersPer100kHouseholds / maxO),
    caveat: s.joinConfidence === "low" ? "2011 figures describe a larger parent district" : "2011 figures; 15 years old",
  })).sort((a, b) => b.score - a.score);
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** pin,orders,shipped,returned_to_origin,variant:<label>… */
export function parseActivityCsv(text: string): PinActivity[] {
  return parseCsv(text).map((row, i) => {
    const n = (k: string) => {
      const v = Number(row[k] ?? 0);
      if (!Number.isInteger(v) || v < 0) throw new Error(`Row ${i + 2}: ${k} must be a whole number ≥ 0.`);
      return v;
    };
    const variants: Record<string, number> = {};
    for (const k of Object.keys(row)) if (k.startsWith("variant:")) variants[k.slice(8).replace(/^\w/, (c) => c.toUpperCase())] = n(k);
    return { pin: row.pin, orders: n("orders"), shipped: n("shipped"), returnedToOrigin: n("returned_to_origin"), variants };
  });
}

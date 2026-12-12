/**
 * Geographic evidence for four merchant decisions: where to test regional
 * advertising, what to stock where, where shipping is risky, and where to
 * look next. Everything is at district level and built from:
 *
 * - observed: the merchant's own aggregate counts (orders, units by variant,
 *   courier outcomes). Never individual customers.
 * - public: area statistics (Census 2011, NFHS-5, night lights, HCES, places,
 *   weather, calendar), each with its source vintage and join confidence.
 *
 * Area statistics describe places, not the people who order from them. They
 * are never used to label, score or target an individual customer. Every
 * output is a reading or a hypothesis to test, not a forecast.
 */
import { lookupPin, type PinDirectory } from "./india-pin";
import type { CensusImport } from "./census2011";
import type { DistrictJoin } from "./crosswalk";
import type { NfhsImport, NfhsJoin, NfhsIndicator } from "./nfhs5";
import { lightsSummary, type LightsImport } from "./nightlights";
import { spendingContext, eventsFor, type StateSpending, type CalendarEvent } from "./public-context";
import { mergeCounts, quantile, type CourierImport, type OutcomeCounts } from "./courier";
import { wilson, poisson, type PinActivity } from "./investigate";
import type { StationClimate } from "./weather";

type Confidence = "high" | "medium" | "low" | "none";
const RANK: Record<Confidence, number> = { high: 3, medium: 2, low: 1, none: 0 };
const weakest = (...cs: Confidence[]) => cs.reduce((a, b) => (RANK[b] < RANK[a] ? b : a), "high" as Confidence);

export type PlaceCounts = { places: number; apparel: number; malls: number; assignedWithinKm: number };

export type DistrictEvidence = {
  /** Current district as the PIN directory names it, e.g. "district:RAJASTHAN|BARMER". */
  key: string;
  district: string;
  state: string;
  observed: {
    pins: string[];
    orders: number;
    variants: Record<string, number>;
    courier: OutcomeCounts | null;
    courierByName: Record<string, OutcomeCounts>;
  };
  public: {
    census2011: { key: string; name: string; households: number; urbanShare: number | null; tvShare: number | null; join: Confidence; method: string } | null;
    nfhs5: { name: string; join: Confidence; method: string; values: Partial<Record<NfhsIndicator, number | null>>; change: Partial<Record<NfhsIndicator, number | null>> } | null;
    lights: ({ join: Confidence } & ReturnType<typeof lightsSummary>) | null;
    spending: ReturnType<typeof spendingContext>;
    places: (PlaceCounts & { join: Confidence }) | null;
    climate: { station: string; distanceKm: number; join: Confidence; wetMonths: number[]; hottestMonth: number | null; annualRainMm: number | null } | null;
    postal: { offices: number; deliveryOffices: number };
  };
  notes: string[];
};

export type EvidenceInputs = {
  directory: PinDirectory;
  censusJoin: (district: string, state: string) => DistrictJoin;
  census?: CensusImport;
  nfhs?: NfhsImport;
  nfhsJoin?: (district: string, state: string) => NfhsJoin;
  lights?: LightsImport;
  spending?: Record<string, StateSpending>;
  places?: Record<string, PlaceCounts>;
  climates?: Record<string, { climate: StationClimate; distanceKm: number; confidence: Confidence }>;
};

const districtKey = (district: string, state: string) => `district:${state}|${district}`;

/** Public evidence for one current district (no merchant data). */
export function publicEvidence(district: string, state: string, inp: EvidenceInputs): Pick<DistrictEvidence, "public" | "notes"> {
  const notes: string[] = [];
  const cj = inp.censusJoin(district, state);
  const c = cj.to;
  const census2011 = c ? {
    key: c.key, name: c.name, households: c.households, urbanShare: c.urbanPopulationShare,
    tvShare: c.households2011?.television ?? null, join: cj.confidence as Confidence, method: cj.method,
  } : null;
  if (cj.method === "parent_district") notes.push(`Census 2011 and night-light figures describe ${c?.name}, the larger district ${district} was carved from.`);
  if (!c) notes.push("No Census 2011 district: 2011 and night-light figures unavailable.");

  const nj = inp.nfhsJoin?.(district, state);
  let nfhs5: DistrictEvidence["public"]["nfhs5"] = null;
  if (nj?.to) {
    const values: Partial<Record<NfhsIndicator, number | null>> = {}, change: Partial<Record<NfhsIndicator, number | null>> = {};
    for (const [k, v] of Object.entries(nj.to.indicators) as [NfhsIndicator, NonNullable<NfhsJoin["to"]>["indicators"][NfhsIndicator]][]) {
      values[k] = v!.nfhs5;
      change[k] = v!.nfhs5 !== null && v!.nfhs4 !== null ? Math.round((v!.nfhs5 - v!.nfhs4) * 1000) / 1000 : null;
    }
    nfhs5 = { name: nj.to.name, join: nj.confidence, method: nj.method, values, change };
    if (nj.method === "via_census_2011") notes.push(nj.notes[0]);
  } else if (inp.nfhs) notes.push("No NFHS-5 district (probably created after 2021).");

  const ld = c && inp.lights?.districts[c.key];
  const lights = ld ? { ...lightsSummary(ld), join: cj.confidence as Confidence } : null;

  const offices = Object.values(inp.directory.pins).flat().filter((o) => o.district === district && o.state === state);
  const places = inp.places?.[districtKey(district, state)];
  const cl = inp.climates?.[districtKey(district, state)];
  return {
    public: {
      census2011, nfhs5, lights,
      spending: inp.spending ? spendingContext(inp.spending, state, census2011?.urbanShare ?? null) : null,
      places: places ? { ...places, join: "medium" } : null,
      climate: cl ? {
        station: cl.climate.station.name, distanceKm: cl.distanceKm, join: cl.confidence,
        wetMonths: cl.climate.wetMonths, hottestMonth: cl.climate.hottestMonth, annualRainMm: cl.climate.annualRainMm,
      } : null,
      postal: { offices: offices.length, deliveryOffices: offices.filter((o) => o.delivery).length },
    },
    notes,
  };
}

/**
 * Group merchant observations by current district and attach public evidence.
 * PINs that cannot be placed in one district are listed, not guessed.
 */
export function buildDistrictEvidence(activity: PinActivity[], courier: CourierImport | null, inp: EvidenceInputs) {
  const rows = new Map<string, DistrictEvidence>();
  const unplaced: { pin: string; orders: number; shipments: number; reason: string; candidateDistricts: string[] }[] = [];
  const pins = new Set([...activity.map((a) => a.pin), ...Object.keys(courier?.byPin ?? {})]);
  const byPin = new Map(activity.map((a) => [a.pin, a]));
  let orders = 0, placedOrders = 0, shipments = 0, placedShipments = 0;
  for (const pin of pins) {
    const a = byPin.get(pin), c = courier?.byPin[pin];
    orders += a?.orders ?? 0; shipments += c?.shipments ?? 0;
    const l = lookupPin(inp.directory, pin);
    if (!l.confident || !l.place.district || !l.place.state) {
      unplaced.push({
        pin, orders: a?.orders ?? 0, shipments: c?.shipments ?? 0, reason: `PIN ${l.status.replace(/_/g, " ")}`,
        candidateDistricts: l.candidates.districts.flatMap((d) => l.candidates.states.length === 1 ? [`district:${l.candidates.states[0]}|${d}`] : []),
      });
      continue;
    }
    placedOrders += a?.orders ?? 0; placedShipments += c?.shipments ?? 0;
    const key = districtKey(l.place.district, l.place.state);
    let row = rows.get(key);
    if (!row) {
      row = { key, district: l.place.district, state: l.place.state, observed: { pins: [], orders: 0, variants: {}, courier: null, courierByName: {} }, ...publicEvidence(l.place.district, l.place.state, inp) };
      rows.set(key, row);
    }
    row.observed.pins.push(pin);
    row.observed.orders += a?.orders ?? 0;
    for (const [k, v] of Object.entries(a?.variants ?? {})) row.observed.variants[k] = (row.observed.variants[k] ?? 0) + v;
    if (c) row.observed.courier = mergeCounts([...(row.observed.courier ? [row.observed.courier] : []), c]);
    for (const [k, v] of Object.entries(courier?.byPinCourier ?? {})) {
      const [p, name] = k.split("|");
      if (p === pin) row.observed.courierByName[name] = mergeCounts([...(row.observed.courierByName[name] ? [row.observed.courierByName[name]] : []), v]);
    }
  }
  return {
    rows: [...rows.values()].sort((x, y) => y.observed.orders - x.observed.orders || x.key.localeCompare(y.key)),
    unplaced,
    coverage: { orders, placedOrders, shipments, placedShipments },
  };
}

const pct = (x: number | null | undefined) => (x === null || x === undefined ? "n/a" : `${Math.round(x * 100)}%`);

/** 1. Regional advertising: where reach is low relative to the merchant's own average, with public signals beside it. */
export function advertisingPlan(rows: DistrictEvidence[]) {
  const usable = rows.filter((r) => r.public.census2011);
  const orders = usable.reduce((s, r) => s + r.observed.orders, 0);
  const hh = usable.reduce((s, r) => s + r.public.census2011!.households, 0);
  const base = hh ? orders / hh : 0;
  return usable.map((r) => {
    const c = r.public.census2011!;
    const expected = base * c.households;
    const ci = poisson(r.observed.orders);
    const conf = weakest(c.join, r.public.nfhs5?.join ?? "none");
    let reading: string, action: "test" | "comparison" | "wait" | "hold";
    if (r.observed.orders < 10) { reading = "Too few orders to read reach."; action = "wait"; }
    else if (ci.high < expected) { reading = "Reach is below this merchant's average for the area's size, with confidence."; action = "test"; }
    else if (ci.low > expected) { reading = "Reach is above this merchant's average: a good comparison area for a test."; action = "comparison"; }
    else { reading = "Reach is in line with this merchant's average."; action = "hold"; }
    const evidence = [
      `${r.observed.orders} orders against about ${Math.round(expected)} at the merchant's average reach (2011 households)`,
      r.public.nfhs5 ? `clean cooking fuel ${pct(r.public.nfhs5.values.cleanCookingFuel)} of households, women with 10+ years schooling ${pct(r.public.nfhs5.values.women10YearsSchooling)} (NFHS-5, 2019-21)` : null,
      r.public.lights?.growth !== null && r.public.lights ? `night-time light ${r.public.lights.growth! >= 0 ? "up" : "down"} ${pct(Math.abs(r.public.lights.growth!))} since ${r.public.lights.baseWindow} (building and electrification, not spending)` : null,
      r.public.spending?.weighted ? `state spending about ₹${r.public.spending.weighted.toLocaleString("en-IN")} per person per month (HCES 2023-24, state figure)` : null,
    ].filter(Boolean) as string[];
    return {
      key: r.key, label: `${r.district}, ${r.state}`, action, reading, evidence, confidence: conf,
      observedOrders: r.observed.orders, expectedAtAverage: Math.round(expected * 10) / 10,
      caveats: [...r.notes, conf === "low" ? "Low-confidence join: treat the comparison as indicative." : null].filter(Boolean) as string[],
    };
  }).sort((a, b) => ["test", "comparison", "hold", "wait"].indexOf(a.action) - ["test", "comparison", "hold", "wait"].indexOf(b.action) || b.observedOrders - a.observedOrders);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** 2. Assortment: variant shares that differ from the rest of the merchant's sales, with climate and calendar beside them. */
export function assortmentSignals(rows: DistrictEvidence[], opts: { minUnits?: number; calendar?: CalendarEvent[]; window?: { from: string; to: string } } = {}) {
  const minUnits = opts.minUnits ?? 30;
  const variants = [...new Set(rows.flatMap((r) => Object.keys(r.observed.variants)))].sort();
  const total = (r: DistrictEvidence) => Object.values(r.observed.variants).reduce((s, v) => s + v, 0);
  const all = rows.reduce((s, r) => s + total(r), 0);
  const out = [];
  for (const r of rows) {
    const n = total(r);
    const climate = r.public.climate;
    const context = [
      climate ? `${climate.station} (${climate.distanceKm} km): wet months ${climate.wetMonths.map((m) => MONTHS[m - 1]).join(", ") || "none"}, hottest ${climate.hottestMonth ? MONTHS[climate.hottestMonth - 1] : "n/a"}` : null,
      opts.calendar && opts.window ? `holidays ${opts.window.from}–${opts.window.to}: ${eventsFor(opts.calendar, r.state, opts.window.from, opts.window.to).map((e) => `${e.name} (${e.date})`).join(", ") || "none listed"}` : null,
    ].filter(Boolean) as string[];
    if (n < minUnits) { out.push({ key: r.key, label: `${r.district}, ${r.state}`, units: n, signals: [], reading: `Fewer than ${minUnits} units: no reading.`, context }); continue; }
    const signals = variants.map((v) => {
      const here = r.observed.variants[v] ?? 0, rest = all - n, restV = rows.reduce((s, x) => s + (x.observed.variants[v] ?? 0), 0) - here;
      const a = wilson(here, n)!, b = rest ? wilson(restV, rest) : null;
      const reading = b && a.low > b.high ? "over-represented" : b && a.high < b.low ? "under-represented" : "no clear difference";
      return { variant: v, share: a, elsewhere: b, reading };
    }).filter((s) => s.reading !== "no clear difference");
    out.push({
      key: r.key, label: `${r.district}, ${r.state}`, units: n, signals, context,
      reading: signals.length ? signals.map((s) => `${s.variant} ${s.reading} (${pct(s.share.estimate)} here vs ${pct(s.elsewhere!.estimate)} elsewhere)`).join("; ") : "No variant differs clearly from the rest of the merchant's sales.",
    });
  }
  return out;
}

/** 3. Shipping risk: return-to-origin, COD exposure, speed and lateness by district, against the merchant's own overall rates. */
export function shippingRisk(rows: DistrictEvidence[], opts: { minFinal?: number } = {}) {
  const minFinal = opts.minFinal ?? 20;
  const withCourier = rows.filter((r) => r.observed.courier);
  const total = mergeCounts(withCourier.map((r) => r.observed.courier!));
  const finalOf = (c: OutcomeCounts) => c.delivered + c.rto + c.lost;
  const overall = finalOf(total) ? total.rto / finalOf(total) : 0;
  const overallCod = total.cod.final ? total.cod.rto / total.cod.final : null;
  const areas = withCourier.map((r) => {
    const c = r.observed.courier!, f = finalOf(c);
    const rto = wilson(c.rto, f), codRto = wilson(c.cod.rto, c.cod.final), prepaidRto = wilson(c.prepaid.rto, c.prepaid.final);
    let tier: "review" | "watch" | "normal" | "too_few";
    if (f < minFinal) tier = "too_few";
    else if (rto && rto.low > overall) tier = "review";
    else if (rto && rto.estimate > overall * 1.5) tier = "watch";
    else tier = "normal";
    const couriers = Object.entries(r.observed.courierByName).map(([name, k]) => ({ name, final: finalOf(k), rto: wilson(k.rto, finalOf(k)), medianDays: quantile(k.deliveryDays, 0.5) }))
      .filter((k) => k.final >= 10);
    const reasons = [
      rto ? `RTO ${pct(rto.estimate)} (${pct(rto.low)}–${pct(rto.high)}) of ${f} completed shipments vs ${pct(overall)} overall` : null,
      c.cod.final + c.prepaid.final ? `COD ${pct(c.cod.final / (c.cod.final + c.prepaid.final))} of shipments; COD RTO ${pct(codRto?.estimate)} vs prepaid ${pct(prepaidRto?.estimate)}` : null,
      c.deliveryDays.length ? `median ${quantile(c.deliveryDays, 0.5)} days to deliver (90th percentile ${quantile(c.deliveryDays, 0.9)})` : null,
      c.deliveredWithPromise ? `${pct(c.deliveredLate / c.deliveredWithPromise)} delivered after the promised date` : null,
      c.deliveredWithAttempts ? `${pct(c.firstAttemptDelivered / c.deliveredWithAttempts)} delivered at the first attempt` : null,
      r.public.climate?.wetMonths.length ? `rain season ${r.public.climate.wetMonths.map((m) => MONTHS[m - 1]).join("–")} at the nearest station` : null,
      r.public.postal.offices ? `${r.public.postal.deliveryOffices} of ${r.public.postal.offices} post offices deliver` : null,
    ].filter(Boolean) as string[];
    const courierNote = couriers.length > 1 && couriers.every((k) => k.rto)
      ? (() => {
        const [a, b] = [...couriers].sort((x, y) => x.rto!.estimate - y.rto!.estimate);
        return a.rto!.high < b.rto!.low ? `${b.name} returns more here than ${a.name} (${pct(b.rto!.estimate)} vs ${pct(a.rto!.estimate)}).` : `Couriers do not differ clearly here (${couriers.map((k) => `${k.name} ${pct(k.rto!.estimate)}`).join(", ")}).`;
      })() : null;
    return { key: r.key, label: `${r.district}, ${r.state}`, tier, completed: f, rto, codRto, prepaidRto, reasons, courierNote, caveats: r.notes };
  }).sort((a, b) => ["review", "watch", "normal", "too_few"].indexOf(a.tier) - ["review", "watch", "normal", "too_few"].indexOf(b.tier) || b.completed - a.completed);
  return { overall: { rto: Math.round(overall * 1000) / 1000, codRto: overallCod === null ? null : Math.round(overallCod * 1000) / 1000, completed: finalOf(total), shipments: total.shipments, inTransit: total.inTransit }, areas };
}

/**
 * Indicators used for similarity. Night-light *intensity* (mean radiance) is
 * used, not total radiance: totals grow with district area and with oil
 * fields and flares (Barmer's total exceeds Mumbai's). Night-light growth is
 * left out: across districts it runs opposite to household assets (rank
 * correlation -0.41 with 2011 TV ownership), so it marks catch-up, not spending power.
 */
const STANDARDISE = ["households", "lightIntensity", "cleanCookingFuel", "women10YearsSchooling", "apparelPlacesPer100kHh"] as const;
type Feature = typeof STANDARDISE[number];

function features(e: Pick<DistrictEvidence, "public">): Partial<Record<Feature, number>> {
  const p = e.public, f: Partial<Record<Feature, number>> = {};
  if (p.census2011) f.households = Math.log10(p.census2011.households);
  if (p.lights?.meanRadiance != null) f.lightIntensity = Math.log10(0.1 + p.lights.meanRadiance);
  if (p.nfhs5?.values.cleanCookingFuel != null) f.cleanCookingFuel = p.nfhs5.values.cleanCookingFuel!;
  if (p.nfhs5?.values.women10YearsSchooling != null) f.women10YearsSchooling = p.nfhs5.values.women10YearsSchooling!;
  if (p.places && p.census2011) f.apparelPlacesPer100kHh = Math.log10(1 + p.places.apparel / p.census2011.households * 1e5);
  return f;
}

/**
 * 4. Market expansion: districts the merchant does not yet reach that resemble
 * the districts where it already does well. Similarity is a distance over
 * standardised public indicators, computed only over the indicators both
 * districts have. It says "looks like", never "will buy".
 */
export function expansionCandidates(
  rows: DistrictEvidence[],
  universe: { district: string; state: string; evidence: Pick<DistrictEvidence, "public" | "notes"> }[],
  opts: { minOrders?: number; top?: number; perAnchor?: number; maxDistance?: number; possiblyReached?: string[]; excludeAnchors?: { key: string; reason: string }[] } = {},
) {
  const minOrders = opts.minOrders ?? 20;
  const excluded = new Map((opts.excludeAnchors ?? []).map((x) => [x.key, x.reason]));
  // Districts with orders, plus districts an unplaced PIN may belong to: they may already be reached.
  const reached = new Set([...rows.filter((r) => r.observed.orders > 0).map((r) => r.key), ...(opts.possiblyReached ?? [])]);
  // Anchors: districts where the merchant already sells well. A market with a delivery problem
  // (e.g. returns to origin flagged for review) is not one to copy, so callers can exclude it.
  const anchors = rows.filter((r) => r.observed.orders >= minOrders && !excluded.has(r.key));
  const pool = universe.map((u) => ({ key: districtKey(u.district, u.state), label: `${u.district}, ${u.state}`, f: features(u.evidence), e: u.evidence }));
  const stats = Object.fromEntries(STANDARDISE.map((k) => {
    const xs = pool.map((p) => p.f[k]).filter((x): x is number => x !== undefined);
    const m = xs.reduce((a, b) => a + b, 0) / (xs.length || 1);
    const sd = Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length || 1)) || 1;
    return [k, { m, sd }];
  })) as Record<Feature, { m: number; sd: number }>;
  const z = (f: Partial<Record<Feature, number>>) => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, (v - stats[k as Feature].m) / stats[k as Feature].sd])) as Partial<Record<Feature, number>>;
  const anchorZ = anchors.map((a) => ({ label: `${a.district}, ${a.state}`, z: z(features(a)) }));
  const candidates = pool.filter((p) => !reached.has(p.key)).map((p) => {
    const pz = z(p.f);
    const best = anchorZ.map((a) => {
      const shared = STANDARDISE.filter((k) => pz[k] !== undefined && a.z[k] !== undefined);
      const d = shared.length ? Math.sqrt(shared.reduce((s, k) => s + (pz[k]! - a.z[k]!) ** 2, 0) / shared.length) : Infinity;
      return { like: a.label, distance: Math.round(d * 100) / 100, indicators: shared.length };
    }).sort((x, y) => x.distance - y.distance)[0];
    const conf = weakest(p.e.public.census2011?.join ?? "none", p.e.public.nfhs5?.join ?? "none");
    return {
      key: p.key, label: p.label, resembles: best?.like ?? null, distance: best?.distance ?? null, indicatorsCompared: best?.indicators ?? 0,
      confidence: best && best.indicators < 4 ? "low" as Confidence : conf,
      evidence: Object.fromEntries(Object.entries(p.f).map(([k, v]) => [k, Math.round(v * 1000) / 1000])),
      caveats: p.e.notes,
    };
  // Distances are in standard deviations (root mean square over shared indicators); beyond 1 the districts are not alike.
  }).filter((c) => c.distance !== null && Number.isFinite(c.distance) && c.distance <= (opts.maxDistance ?? 1))
    // Well-evidenced districts first (high/medium), then by similarity.
    .sort((a, b) => Number(RANK[b.confidence] >= 2) - Number(RANK[a.confidence] >= 2) || a.distance! - b.distance!);
  // Keep a few per anchor, so one anchor's lookalikes do not crowd out the others.
  const perAnchor = opts.perAnchor ?? 3, used = new Map<string, number>();
  const picked = candidates.filter((c) => {
    const n = used.get(c.resembles ?? "") ?? 0;
    if (n >= perAnchor) return false;
    used.set(c.resembles ?? "", n + 1);
    return true;
  }).slice(0, opts.top ?? 10);
  return {
    anchors: anchors.map((a) => `${a.district}, ${a.state}`),
    excludedAnchors: rows.filter((r) => excluded.has(r.key)).map((r) => ({ label: `${r.district}, ${r.state}`, reason: excluded.get(r.key)! })),
    universe: pool.length,
    candidates: picked,
  };
}

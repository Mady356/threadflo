/**
 * Geographic intelligence V3: district evidence and four decisions
 * (regional advertising, assortment, shipping risk, market expansion).
 *
 * Defaults use committed fixtures only: synthetic PIN directory, synthetic
 * orders and courier outcomes, and small real public slices (Census 2011,
 * NFHS-5, VIIRS night lights, Overture places, HCES 2023-24, 2027 holidays,
 * GSOD weather):
 *
 *   npm run geography:v3 [-- --out fixtures/geography/v3-demo.synthetic.json]
 *
 * Full run with the cached public files (scripts/geography-fetch-public.sh)
 * and a real PIN directory; the expansion universe becomes every district in it:
 *
 *   npm run geography:v3 -- --full --directory <pincode.csv> --directory-source <manifest.json>
 */
import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import path from "node:path";
import { importPinDirectory, normalizePlace, normalizeState, type PinSource } from "../lib/geography/india-pin";
import { importCensus2011, type DatasetSource } from "../lib/geography/census2011";
import { makeCrosswalk } from "../lib/geography/crosswalk";
import { checkCensusCodes, importNfhs5, makeNfhsJoin } from "../lib/geography/nfhs5";
import { importNightlights } from "../lib/geography/nightlights";
import { importCalendar, importHces, importPlaceCounts } from "../lib/geography/public-context";
import { importCourierOutcomes } from "../lib/geography/courier";
import { parseActivityCsv } from "../lib/geography/investigate";
import { distanceKm, parseStations, stationClimate, type StationClimate } from "../lib/geography/weather";
import { postalCentre } from "../lib/geography/context";
import { advertisingPlan, assortmentSignals, buildDistrictEvidence, expansionCandidates, publicEvidence, shippingRisk, type EvidenceInputs } from "../lib/geography/opportunity";

const arg = (name: string, fallback?: string) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback; };
const full = process.argv.includes("--full");
const F = "fixtures/geography", C = ".cache/geography";
const read = (p: string) => readFileSync(p, "utf8");
const src = (title: string, extra: Partial<DatasetSource> = {}): DatasetSource => ({ provenance: "mirror", title, publisher: "", licence: "see fixtures/geography/sources/manifest.json", vintage: "", retrievedAt: null, ...extra });

const directory = importPinDirectory(read(arg("directory", `${F}/india-pin-directory.synthetic.csv`)!), JSON.parse(read(arg("directory-source", `${F}/india-pin-directory.synthetic.source.json`)!)) as PinSource);
const census = importCensus2011(JSON.parse(read(`${F}/census2011/source.json`)) as DatasetSource,
  read(full ? `${C}/pca-total.csv` : `${F}/census2011/pca-total.slice.csv`), read(full ? `${C}/hlpca-total.csv` : `${F}/census2011/hlpca-total.slice.csv`),
  read(`${F}/census2011/a1-area.slice.csv`));
const censusJoin = makeCrosswalk(census);
const nfhsRaw = importNfhs5(src("NFHS-5 district factsheets (2019-21)", { vintage: "2019-21" }), gunzipSync(readFileSync(`${F}/public/nfhs5-districts.full.csv.gz`)).toString("utf8"));
// All 707 NFHS-5 districts are committed (use approved by NFHS). Census codes that cannot be checked
// against the loaded Census districts (all of them on the 17-district slice) are dropped, never trusted.
const checked = checkCensusCodes(nfhsRaw, census.districts);
const nfhs = checked.nfhs;
const nfhsJoin = makeNfhsJoin(nfhs, censusJoin);
const lights = importNightlights(src("VIIRS district night lights 2012-2024"), read(full ? `${C}/v3/nl-panel.csv` : `${F}/public/nightlights-viirs.slice.csv`));
const hces = importHces(src("HCES 2023-24 state MPCE", { provenance: "official" }), read(`${F}/public/hces-2023-24-state-mpce.csv`));
const placesFile = full ? `${C}/v3/overture-places-by-district.csv` : `${F}/public/overture-places.slice.csv`;
const places = existsSync(placesFile) ? importPlaceCounts(read(placesFile)) : undefined;
const calendar = importCalendar(read(`${F}/public/holidays-2027-central.csv`));

// Weather: nearest station with GSOD files, per district, from the district's post-office centre.
const stations = parseStations(read(`${F}/weather/ghcnd-stations-india-wmo.txt`)).filter((s, i, all) => s.wmoId && all.findIndex((t) => t.wmoId === s.wmoId) === i);
const gsodDir = arg("gsod", full && existsSync(`${C}/gsod-all`) ? `${C}/gsod-all` : `${F}/weather`)!;
const [from, to] = arg("window", full ? "2022-2024" : "2023-2024")!.split("-").map(Number);
const files = new Map<string, string[]>();
for (const f of readdirSync(gsodDir).filter((f) => f.endsWith(".csv"))) {
  const text = read(path.join(gsodDir, f));
  const id = text.split("\n")[1]?.split(",")[0]?.replace(/"/g, "");
  if (id) files.set(id, [...(files.get(id) ?? []), text]);
}
const withClimate: StationClimate[] = stations.filter((s) => s.wmoId && files.has(`${s.wmoId}099999`)).map((s) => stationClimate(s, files.get(`${s.wmoId}099999`)!, { from, to }));
const climateFor = (district: string, state: string) => {
  const c = postalCentre(directory, district, state);
  if (!c) return null;
  const best = withClimate.map((k) => ({ k, d: distanceKm(c, k.station) })).sort((a, b) => a.d - b.d)[0];
  if (!best || best.d > 75) return null;
  return { climate: best.k, distanceKm: Math.round(best.d), confidence: (best.d <= 25 ? "high" : "medium") as "high" | "medium" };
};
const districts = new Set(Object.values(directory.pins).flat().filter((o) => o.district && o.state).map((o) => `${o.district}|${o.state}`));
const climates: EvidenceInputs["climates"] = {};
for (const k of districts) { const [d, s] = k.split("|"); const c = climateFor(d, s); if (c) climates[`district:${s}|${d}`] = c; }

const inputs: EvidenceInputs = { directory, censusJoin, census, nfhs, nfhsJoin, lights, spending: hces.states, places, climates };
const activity = parseActivityCsv(read(arg("activity", `${F}/activity.synthetic.csv`)!)).map(({ pin, orders, variants }) => ({ pin, orders, variants }));
const courier = importCourierOutcomes(read(arg("courier", `${F}/courier/aggregator-export.synthetic.csv`)!));
const { rows, unplaced, coverage } = buildDistrictEvidence(activity, courier, inputs);

// Expansion universe: every district in the directory (full run) or the demo district list.
const universeLabels = full
  ? [...districts].map((k) => k.split("|") as [string, string])
  : read(`${F}/public/overture-places.slice.csv`).trim().split("\n").slice(1).map((l) => l.split(",").slice(0, 2).map((x, i) => (i ? normalizeState(x) : normalizePlace(x))) as [string, string]);
const universe = universeLabels.map(([district, state]) => ({ district, state, evidence: publicEvidence(district, state, inputs) }));

// Join coverage over the universe: how much public evidence each district actually gets.
const tally = (f: (u: typeof universe[number]) => string) => universe.reduce<Record<string, number>>((t, u) => { const k = f(u); t[k] = (t[k] ?? 0) + 1; return t; }, {});
const joinCoverage = {
  districts: universe.length,
  census2011: tally((u) => u.evidence.public.census2011?.join ?? "none"),
  nfhs5: tally((u) => u.evidence.public.nfhs5?.join ?? "none"),
  lights: tally((u) => (u.evidence.public.lights ? u.evidence.public.lights.join : "none")),
  places: tally((u) => (u.evidence.public.places ? "matched" : "none")),
  spending: tally((u) => (u.evidence.public.spending ? "state figure" : "none")),
  weatherWithin75Km: tally((u) => (u.evidence.public.climate ? u.evidence.public.climate.join : "none")),
};

const risk = shippingRisk(rows);
const result = {
  generatedFrom: {
    mode: full ? "full public files" : "committed fixtures",
    directory: { title: directory.source.title, provenance: directory.source.provenance },
    census: { districts: census.report.districts, verification: census.source.verification },
    nfhs5: { districts: nfhs.report.districts, indicators: nfhs.report.indicatorsFound, censusCodesDiscarded: checked.dropped.length },
    lights: { districts: lights.report.districts, years: `${lights.report.years[0]}–${lights.report.years.at(-1)}` },
    spending: { states: hces.report.states, source: "HCES 2023-24 factsheet, Statement 7" },
    places: places ? { districts: Object.keys(places).length, source: "Overture Maps places 2026-11-18.0, counted by nearest post office within 10 km" } : null,
    calendar: { events: calendar.events.length, source: "DoPT gazetted holidays 2027" },
    weather: { stations: withClimate.map((c) => `${c.station.name} (${c.gsodId})`), window: `${from}–${to}` },
    orders: "SYNTHETIC aggregate order and variant counts per PIN",
    courier: { data: "SYNTHETIC courier export", ...courier.report },
  },
  coverage: { ...coverage, unplaced, joinCoverage },
  decisions: {
    regionalAdvertising: advertisingPlan(rows),
    assortment: assortmentSignals(rows, { calendar: calendar.events, window: { from: "2027-09-15", to: "2027-11-15" } }),
    shippingRisk: risk,
    marketExpansion: expansionCandidates(rows, universe, {
      top: full ? 12 : 8, perAnchor: full ? 3 : 4, possiblyReached: unplaced.flatMap((u) => u.candidateDistricts),
      excludeAnchors: risk.areas.filter((a) => a.tier === "review").map((a) => ({ key: a.key, reason: "returns to origin flagged for review" })),
    }),
  },
  districts: rows,
  separation: "observed = this merchant's aggregate counts; public = area statistics with source, vintage and join confidence. Nothing is stored or inferred about any individual customer.",
};

const pct = (x: number | null | undefined) => (x == null ? "n/a" : `${Math.round(x * 100)}%`);
console.log(`Mode: ${result.generatedFrom.mode}. Orders ${coverage.orders}, placed in a district ${coverage.placedOrders}; shipments ${coverage.shipments}, placed ${coverage.placedShipments}.`);
for (const u of unplaced) console.log(`  not placed: ${u.pin} (${u.orders} orders, ${u.shipments} shipments) ${u.reason}`);
console.log("\nJoin coverage over", joinCoverage.districts, "districts:", JSON.stringify({ census: joinCoverage.census2011, nfhs5: joinCoverage.nfhs5, lights: joinCoverage.lights, places: joinCoverage.places, weather: joinCoverage.weatherWithin75Km }));
console.log("\n1. Regional advertising");
for (const a of result.decisions.regionalAdvertising) console.log(`  [${a.action}] ${a.label}: ${a.reading} (${a.observedOrders} vs ~${Math.round(a.expectedAtAverage)}) [${a.confidence}]`);
console.log("\n2. Assortment");
for (const a of result.decisions.assortment) console.log(`  ${a.label} (${a.units} units): ${a.reading}`);
console.log(`\n3. Shipping risk (overall RTO ${pct(result.decisions.shippingRisk.overall.rto)}, COD RTO ${pct(result.decisions.shippingRisk.overall.codRto)})`);
for (const a of result.decisions.shippingRisk.areas) console.log(`  [${a.tier}] ${a.label}: ${a.reasons.slice(0, 3).join("; ")}${a.courierNote ? ` | ${a.courierNote}` : ""}`);
const exp = result.decisions.marketExpansion;
console.log(`\n4. Market expansion: unreached districts that resemble ${exp.anchors.join("; ")} (of ${exp.universe}; not anchors: ${exp.excludedAnchors.map((x) => `${x.label}, ${x.reason}`).join("; ") || "none"})`);
for (const a of exp.candidates) console.log(`  ${a.label}: like ${a.resembles} (distance ${a.distance}, ${a.indicatorsCompared} indicators) [${a.confidence}]`);
const out = arg("out");
if (out) writeFileSync(out, JSON.stringify(result, null, 2) + "\n");

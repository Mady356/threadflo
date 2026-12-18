/**
 * Geographic context and area investigations.
 *
 * Defaults use the committed fixtures (synthetic PIN directory and activity,
 * real public Census 2011 slice and GSOD weather for Mumbai and Barmer):
 *
 *   npm run geography:context
 *
 * Full run with the real PIN mirror and full Census tables (fetched with
 * scripts/geography-fetch-public.sh):
 *
 *   npm run geography:context -- --directory <pincode.csv> --directory-source <manifest.json> \
 *     --pca .cache/geography/pca-total.csv --hlpca .cache/geography/hlpca-total.csv \
 *     --gsod .cache/geography/gsod --window 2019-2024 --markets "MUMBAI|MAHARASHTRA,BARMER|RAJASTHAN"
 */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { importPinDirectory, type PinSource } from "../lib/geography/india-pin";
import { importCensus2011, type DatasetSource } from "../lib/geography/census2011";
import { makeCrosswalk } from "../lib/geography/crosswalk";
import { parseStations, stationClimate, type StationClimate } from "../lib/geography/weather";
import { areaProfile } from "../lib/geography/context";
import { advertisingTestCandidates, buildAreaRows, parseActivityCsv, researchPriority, returnToOriginReview, variantPreference } from "../lib/geography/investigate";

const arg = (name: string, fallback?: string) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback; };
const F = "fixtures/geography";
const read = (p: string) => readFileSync(p, "utf8");

const directory = importPinDirectory(read(arg("directory", `${F}/india-pin-directory.synthetic.csv`)!), JSON.parse(read(arg("directory-source", `${F}/india-pin-directory.synthetic.source.json`)!)) as PinSource);
const census = importCensus2011(
  JSON.parse(read(`${F}/census2011/source.json`)) as DatasetSource,
  read(arg("pca", `${F}/census2011/pca-total.slice.csv`)!),
  read(arg("hlpca", `${F}/census2011/hlpca-total.slice.csv`)!),
  read(arg("area", `${F}/census2011/a1-area.slice.csv`)!),
);
const join = makeCrosswalk(census);
const stations = parseStations(read(arg("stations", `${F}/weather/ghcnd-stations-india-wmo.txt`)!));
const [from, to] = arg("window", "2023-2024")!.split("-").map(Number);
const gsodDir = arg("gsod", `${F}/weather`)!;
const byStation = new Map<string, string[]>();
for (const f of readdirSync(gsodDir).filter((f) => f.endsWith(".csv"))) {
  const text = read(path.join(gsodDir, f));
  const id = text.split("\n")[1]?.split(",")[0]?.replace(/"/g, "");
  if (id) byStation.set(id, [...(byStation.get(id) ?? []), text]);
}
const climates = new Map<string, StationClimate>();
for (const s of stations) {
  const files = s.wmoId ? byStation.get(`${s.wmoId}099999`) : undefined;
  if (files) climates.set(s.wmoId!, stationClimate(s, files, { from, to }));
}

const markets = arg("markets", "MUMBAI|MAHARASHTRA,BARMER|RAJASTHAN")!.split(",").map((m) => m.split("|"));
const profiles = markets.map(([district, state]) => areaProfile({ district, state, directory, census, join, stations, climates }));

const activity = parseActivityCsv(read(arg("activity", `${F}/activity.synthetic.csv`)!));
const { rows, unjoined, coverage } = buildAreaRows(activity, directory, join);
const result = {
  generatedFrom: {
    directory: { title: directory.source.title, provenance: directory.source.provenance, version: directory.source.version },
    census: { title: census.source.title, provenance: census.source.provenance, verification: census.source.verification, districts: census.report.districts },
    weather: { source: "NOAA GSOD via AWS Open Data (noaa-gsod-pds), public domain", window: `${from}–${to}`, stations: [...climates.values()].map((c) => `${c.station.name} (${c.gsodId})`) },
    activity: "SYNTHETIC aggregate order counts per PIN",
  },
  profiles,
  coverage: { ...coverage, unjoined },
  investigations: {
    advertisingTests: advertisingTestCandidates(rows),
    regionalPreference: variantPreference(rows, "Beige"),
    returnsToOrigin: returnToOriginReview(rows),
    furtherResearch: researchPriority(rows),
  },
  separation: "Observed fields are merchant aggregates for this sample. Public fields are area statistics. No individual customer attribute is stored or inferred.",
};

const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
for (const p of profiles) {
  console.log(`\n== ${p.area.label}`);
  console.log(`  postal: ${p.postal.value.pins} PINs, ${p.postal.value.offices} offices (${p.postal.value.pinsSharedWithOtherDistricts} PINs shared with another district)`);
  if (p.demographics) console.log(`  2011: ${p.demographics.value.households.toLocaleString("en-IN")} households, ${p.demographics.value.population.toLocaleString("en-IN")} people, ${p.demographics.value.densityPerSqKm ?? "?"} /km², urban ${p.demographics.value.urbanShare ?? "?"}; join ${p.demographics.join} [${p.demographics.confidence}]`);
  if (p.householdAssets) console.log(`  2011 households with TV ${p.householdAssets.value.television}, computer+internet ${p.householdAssets.value.computerWithInternet}, two-wheeler ${p.householdAssets.value.twoWheeler}, car ${p.householdAssets.value.carJeepVan} [${p.householdAssets.confidence}]`);
  if (p.climate) console.log(`  weather: ${p.climate.value.station} ${p.climate.value.distanceKm} km [${p.climate.confidence}], hottest ${p.climate.value.hottestMonth ? months[p.climate.value.hottestMonth - 1] : "?"}, wet ${p.climate.value.wetMonths.map((m) => months[m - 1]).join(" ") || "?"}, ~${p.climate.value.annualRainMm ?? "?"} mm/yr`);
  for (const l of p.limitations) console.log(`  ! ${l}`);
}
console.log(`\nOrders ${coverage.orders}: joined to a 2011 district ${coverage.joinedOrders} (${Math.round((coverage.joinedOrders / coverage.orders) * 100)}%), high-confidence ${coverage.highConfidenceOrders}`);
for (const u of unjoined) console.log(`  not joined: ${u.pin} (${u.orders}) ${u.reason}`);
console.log("\nAdvertising tests (orders per 100k 2011 households; reach index vs this merchant's average)");
for (const a of result.investigations.advertisingTests) console.log(`  ${a.label.padEnd(32)} ${String(a.observedOrders).padStart(4)}  ${String(a.ordersPer100kHouseholds).padStart(6)}  ${a.reachIndex.estimate} [${a.reachIndex.low}–${a.reachIndex.high}]  ${a.reading}${a.suggestion ? ` → ${a.suggestion}` : ""} (join ${a.joinConfidence})`);
console.log("\nRegional preference: Beige share");
for (const v of result.investigations.regionalPreference) console.log(`  ${v.label.padEnd(32)} n=${String(v.units).padStart(3)}  ${v.share ? `${v.share.estimate} [${v.share.low}–${v.share.high}]` : "-"} vs rest ${v.restShare?.estimate ?? "-"}  ${v.reading}`);
console.log(`\nReturn to origin (overall ${result.investigations.returnsToOrigin.overall?.estimate})`);
for (const r of result.investigations.returnsToOrigin.areas) console.log(`  ${r.label.padEnd(32)} ${r.returnedToOrigin}/${r.shipped}  ${r.rate ? `${r.rate.estimate} [${r.rate.low}–${r.rate.high}]` : "-"}  ${r.reading}`);
console.log("\nFurther research (score = addressable 2011 households with TV, scaled − current order rate, scaled)");
for (const r of result.investigations.furtherResearch) console.log(`  ${r.label.padEnd(32)} score ${r.score}  addressable ${r.addressableHouseholds2011.toLocaleString("en-IN")}  orders/100k ${r.ordersPer100kHouseholds}  (${r.caveat})`);
const out = arg("out");
if (out) writeFileSync(out, JSON.stringify(result, null, 2) + "\n");

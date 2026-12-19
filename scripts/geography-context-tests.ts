import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { importPinDirectory, type PinSource } from "../lib/geography/india-pin";
import { importCensus2011, type DatasetSource } from "../lib/geography/census2011";
import { makeCrosswalk } from "../lib/geography/crosswalk";
import { distanceKm, gsodIdForWmo, nearestStation, parseStations, stationClimate } from "../lib/geography/weather";
import { areaProfile } from "../lib/geography/context";
import { advertisingTestCandidates, buildAreaRows, parseActivityCsv, poisson, researchPriority, returnToOriginReview, variantPreference, wilson } from "../lib/geography/investigate";

const F = "fixtures/geography";
const read = (p: string) => readFileSync(p, "utf8");
const source = JSON.parse(read(`${F}/census2011/source.json`)) as DatasetSource;
const census = importCensus2011(source, read(`${F}/census2011/pca-total.slice.csv`), read(`${F}/census2011/hlpca-total.slice.csv`), read(`${F}/census2011/a1-area.slice.csv`));

// Census 2011 importer: official A-1 values for the fixture districts (17 in the slice, 6 with A-1 area)
assert.equal(census.report.districts, 17);
assert.equal(census.report.withAssets, 17);
assert.equal(census.report.withArea, 6);
const mumbai = census.districts["census2011:27-519"], barmer = census.districts["census2011:08-115"];
assert.deepEqual([mumbai.name, mumbai.households, mumbai.population, mumbai.areaSqKm], ["Mumbai", 674339, 3085411, 157]);
assert.deepEqual([barmer.name, barmer.households, barmer.population, barmer.areaSqKm], ["Barmer", 451629, 2603751, 28387]);
assert.equal(mumbai.state, "MAHARASHTRA");
assert.equal(mumbai.urbanPopulationShare, 1);
assert.equal(barmer.urbanPopulationShare, 0.07);
assert.equal(barmer.households2011?.television, 0.118, "percent of households → share");
assert.equal(mumbai.households2011?.mobilePhone, 0.849, "mobile only + both");
assert.ok(mumbai.literacyRate! > 0.85 && mumbai.literacyRate! < 0.95);
assert.ok(barmer.literacyRate! > 0.5 && barmer.literacyRate! < 0.6);
assert.equal(census.source.provenance, "mirror");
assert.match(census.source.verification!, /match the official table A-1/);
assert.throws(() => importCensus2011(source, "State,District\n27,519\n"), /missing columns: level, name, no_hh, tot_p/);

// Crosswalk: method and confidence
const join = makeCrosswalk(census);
assert.deepEqual([join("MUMBAI", "MAHARASHTRA").method, join("MUMBAI", "MAHARASHTRA").confidence], ["exact_name", "high"]);
const hyd = join("HYDERABAD", "TELANGANA");
assert.deepEqual([hyd.method, hyd.confidence, hyd.to?.state], ["exact_name", "medium", "ANDHRA PRADESH"], "Telangana districts sat in Andhra Pradesh in 2011");
const palghar = join("PALGHAR", "MAHARASHTRA");
assert.deepEqual([palghar.method, palghar.confidence, palghar.to?.name], ["parent_district", "low", "Thane"]);
const balotra = join("BALOTRA", "RAJASTHAN");
assert.deepEqual([balotra.method, balotra.to?.name], ["parent_district", "Barmer"]);
const blr = join("BENGALURU URBAN", "KARNATAKA");
assert.deepEqual([blr.method, blr.confidence, blr.to?.name], ["renamed", "high", "Bangalore"]);
assert.equal(join("KALABURAGI", "KARNATAKA").method, "unmatched", "outside the fixture slice");
assert.equal(join("", "MAHARASHTRA").confidence, "none");
assert.equal(join("BARMER", "GUJARAT").method, "unmatched", "a name in the wrong state does not match");

// Weather: GSOD parsing, units, missing values, station choice
const station = { id: "IN012070800", lat: 19.117, lon: 72.85, elevationM: 14, name: "TEST STATION", wmoId: "43003" };
assert.equal(gsodIdForWmo("43003"), "43003099999");
const gsod = [
  '"STATION","DATE","MAX","MIN","PRCP","PRCP_ATTRIBUTES"',
  '"43003099999","2024-07-01","86.0","77.0","1.00","G"',
  '"43003099999","2024-07-02","9999.9","77.0","99.99"," "',
  '"43003099999","2024-07-03","88.0","9999.9","0.00","I"',
  '"99999099999","2024-07-04","120.0","100.0","9.00","G"',
].join("\n");
const c = stationClimate(station, [gsod], { from: 2024, to: 2024 });
assert.equal(c.daysRead, 3, "other stations' rows are ignored");
assert.equal(c.daysRainInferredZero, 1);
const jul = c.months[6];
assert.equal(jul.tmaxC, 30.6, "mean of 86 °F and 88 °F = 30.6 °C; 9999.9 is missing");
assert.equal(jul.tminC, 25);
assert.equal(jul.rainMm, null, "2 of 31 days is too few for a monthly total");
assert.equal(jul.coverage.rain, 0.06);
assert.throws(() => stationClimate(station, ['"STATION","DATE"\n'], { from: 2024, to: 2024 }), /Not a GSOD CSV/);
const stations = parseStations(read(`${F}/weather/ghcnd-stations-india-wmo.txt`));
assert.ok(stations.length > 250 && stations.every((s) => s.wmoId));
assert.equal(distanceKm({ lat: 19.0, lon: 72.8 }, { lat: 19.0, lon: 72.8 }), 0);
const near = nearestStation({ lat: 25.75, lon: 71.39 }, stations)!;
assert.equal(near.station.name, "BARMER");
assert.equal(near.confidence, "high");

// Real fixture: Mumbai and Barmer seasonality from committed GSOD extracts
const mumbaiC = stationClimate(stations.find((s) => s.wmoId === "43003")!, [read(`${F}/weather/gsod-mumbai-santacruz-2023-2024.csv`)], { from: 2023, to: 2024 });
const barmerC = stationClimate(stations.find((s) => s.wmoId === "42435")!, [read(`${F}/weather/gsod-barmer-2023-2024.csv`)], { from: 2023, to: 2024 });
assert.ok(mumbaiC.annualRainMm! > 1500 && barmerC.annualRainMm! < 800, "Mumbai is several times wetter than Barmer");
assert.ok(mumbaiC.months[6].rainMm! > 500, "July monsoon in Mumbai");
assert.equal(barmerC.hottestMonth, 5);
assert.ok(barmerC.months[4].tmaxC! > 40);

// Area profile keeps sources and joins visible
const pinSource = JSON.parse(read(`${F}/india-pin-directory.synthetic.source.json`)) as PinSource;
const directory = importPinDirectory(read(`${F}/india-pin-directory.synthetic.csv`), pinSource);
const climates = new Map([["43003", mumbaiC], ["42435", barmerC]]);
const profile = areaProfile({ district: "BARMER", state: "RAJASTHAN", directory, census, join, stations, climates });
assert.equal(profile.demographics?.confidence, "medium", "Balotra was carved out of Barmer after 2011, so 2011 Barmer is larger than today's");
assert.ok(join("BARMER", "RAJASTHAN").notes.some((n) => /also cover BALOTRA/.test(n)));
assert.equal(join("MUMBAI", "MAHARASHTRA").confidence, "high", "no district carved out of Mumbai");
assert.equal(profile.climate?.value.station, "BARMER");
assert.match(profile.demographics!.source, /verified against official A-1/);
assert.match(profile.householdAssets!.source, /not yet checked/);
assert.ok(profile.limitations.some((l) => /also cover another district/.test(l)), "344708 spans Barmer and Balotra in the fixture");

// Statistics
assert.deepEqual(wilson(9, 36), { estimate: 0.25, low: 0.138, high: 0.411 });
assert.equal(wilson(0, 0), null);
const p = poisson(37);
assert.ok(p.low > 26 && p.low < 27 && p.high > 50 && p.high < 52);

// Investigations: separation of observed vs public, thresholds, coverage
const activity = parseActivityCsv(read(`${F}/activity.synthetic.csv`));
assert.deepEqual(activity[0].variants, { Black: 34, Beige: 14, Olive: 12 });
assert.throws(() => parseActivityCsv("pin,orders\n400001,-1\n"), /whole number/);
const { rows, unjoined, coverage } = buildAreaRows(activity, directory, join);
assert.equal(coverage.orders, 287);
assert.equal(coverage.joinedOrders, 287 - unjoined.reduce((s, u) => s + u.orders, 0));
assert.deepEqual(unjoined.map((u) => [u.pin, u.reason]), [["400070", "PIN spans districts"]]);
for (const r of rows) assert.deepEqual(Object.keys(r).sort(), ["join", "key", "label", "observed", "public"]);
const thane = rows.find((r) => r.label.startsWith("Thane"))!;
assert.equal(thane.join.confidence, "low", "a Palghar PIN folded into Thane lowers the row's confidence");
const ads = advertisingTestCandidates(rows);
assert.equal(ads.find((a) => a.label.startsWith("Mumbai"))!.reading, "above this merchant's average reach, with confidence");
assert.equal(ads.find((a) => a.label.startsWith("Jaisalmer"))!.reading, "too few orders to rank");
const pref = variantPreference(rows, "Beige");
assert.equal(pref.find((v) => v.label.startsWith("Barmer"))!.reading, "Beige over-represented here");
assert.match(pref.find((v) => v.label.startsWith("Jaisalmer"))!.reading, /fewer than 30/);
const rto = returnToOriginReview(rows);
assert.match(rto.areas.find((a) => a.label.startsWith("Barmer"))!.reading, /above the merchant's overall rate/);
assert.match(rto.areas.find((a) => a.label.startsWith("Jaisalmer"))!.reading, /fewer than 20/);
const research = researchPriority(rows);
assert.deepEqual(research.slice(0, 2).map((r) => r.label.split(",")[0]), ["Bangalore", "Thane"]);
assert.match(research[1].caveat, /parent district/);

// Committed demo output matches the code
const committed = JSON.parse(read(`${F}/context-demo.synthetic.json`));
assert.deepEqual(committed.investigations.advertisingTests, JSON.parse(JSON.stringify(ads)));
assert.equal(committed.generatedFrom.activity, "SYNTHETIC aggregate order counts per PIN");
console.log("geography context tests passed");

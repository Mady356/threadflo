import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { importPinDirectory, type PinSource } from "../lib/geography/india-pin";
import { importCensus2011, type DatasetSource } from "../lib/geography/census2011";
import { makeCrosswalk } from "../lib/geography/crosswalk";
import { censusKeyForNationalCode, censusKeyFromSerial, checkCensusCodes, importNfhs5, makeNfhsJoin } from "../lib/geography/nfhs5";
import { importNightlights, lightsSummary } from "../lib/geography/nightlights";
import { eventsFor, importCalendar, importHces, importPlaceCounts, spendingContext } from "../lib/geography/public-context";
import { importCourierOutcomes, normalizeOutcome, parseTime, quantile, toPinActivity } from "../lib/geography/courier";
import { advertisingPlan, assortmentSignals, buildDistrictEvidence, expansionCandidates, publicEvidence, shippingRisk, type EvidenceInputs } from "../lib/geography/opportunity";
import { parseActivityCsv } from "../lib/geography/investigate";

const F = "fixtures/geography";
const read = (p: string) => readFileSync(p, "utf8");
const src = (title: string): DatasetSource => ({ provenance: "mirror", title, publisher: "test", licence: "test", vintage: "test", retrievedAt: null });

// --- Source manifest: every source says where it comes from, its licence, vintage and what is committed
const manifest = JSON.parse(read(`${F}/sources/manifest.json`)) as { sources: Record<string, string>[] };
assert.ok(manifest.sources.length >= 10);
for (const s of manifest.sources) {
  for (const k of ["id", "title", "publisher", "provenance", "url", "fetch", "licence", "vintage", "granularity", "committed", "verification"]) assert.ok(s[k], `${s.id} lacks ${k}`);
  assert.ok(["official", "mirror"].includes(s.provenance), s.id);
  if (s.sha256) assert.match(s.sha256, /^[0-9a-f]{64}$/, s.id);
  const slice = s.committed.match(/fixtures\/geography\/[\w./-]+/);
  if (slice) assert.ok(existsSync(slice[0]), `${s.id}: ${slice[0]} is missing`);
  if (s.committed.startsWith("none")) assert.doesNotMatch(s.cachePath ?? "", /^fixtures\//, `${s.id} must stay outside git`);
}

// --- Census code helpers (national codes are contiguous per 2011 state)
assert.equal(censusKeyForNationalCode(519), "census2011:27-519");
assert.equal(censusKeyForNationalCode(115), "census2011:08-115");
assert.equal(censusKeyForNationalCode(640), "census2011:35-640");
assert.equal(censusKeyForNationalCode(0), null);
assert.equal(censusKeyForNationalCode(641), null);
assert.equal(censusKeyFromSerial("27", "23"), "census2011:27-519", "Mumbai is Maharashtra's 23rd district");
assert.equal(censusKeyFromSerial("36", "5"), "census2011:28-536", "Telangana (36) districts sat in Andhra Pradesh (28) in 2011");
assert.equal(censusKeyFromSerial("08", "34"), null, "Rajasthan had 33 districts");

// --- NFHS-5 importer: the 707-district layout (duplicate District/DISTRICT headers) and the phase-1 layout
const census = importCensus2011(JSON.parse(read(`${F}/census2011/source.json`)), read(`${F}/census2011/pca-total.slice.csv`), read(`${F}/census2011/hlpca-total.slice.csv`), read(`${F}/census2011/a1-area.slice.csv`));
const nfhs = importNfhs5(src("NFHS-5 slice"), read(`${F}/public/nfhs5-districts.slice.csv`));
assert.equal(nfhs.report.indicatorsFound.length, 8);
assert.equal(nfhs.report.rejected.length, 0);
const nBarmer = nfhs.districts["nfhs5:RAJASTHAN|BARMER"];
assert.equal(nBarmer.census2011Key, "census2011:08-115");
assert.deepEqual(nBarmer.indicators.electricity, { nfhs5: 0.955, nfhs4: 0.668, smallSample: false }, "percent → share, NFHS-4 kept for change");
assert.equal(nBarmer.indicators.cleanCookingFuel?.nfhs5, 0.268);
assert.equal(nfhs.districts["nfhs5:MAHARASHTRA|PALGHAR"].census2011Key, null, "Palghar was created in 2014: no 2011 code");
assert.ok(nfhs.districts["nfhs5:MAHARASHTRA|MUMBAI"].indicators.sexRatio!.nfhs5! > 800, "sex ratio stays per 1,000");
const phase1 = importNfhs5(src("phase 1"), [
  "State,State-Code,District,Indicator,NFHS-5,NFHS-4,NFHS-5-note,NFHS-4-note",
  "Maharashtra,MH,Mumbai,10. Households using clean fuel for cooking3 (%),97.1,90.2,,",
  "Maharashtra,MH,Mumbai,14. Women who are literate4 (%),(88.5),87.0,Based on 25-49 unweighted cases,",
  "Maharashtra,MH,Mumbai,22. Something else (%),*,,,",
].join("\n"));
assert.equal(phase1.districts["nfhs5:MAHARASHTRA|MUMBAI"].indicators.cleanCookingFuel?.nfhs5, 0.971, "numbered labels and footnote digits are stripped");
assert.deepEqual(phase1.districts["nfhs5:MAHARASHTRA|MUMBAI"].indicators.womenLiterate, { nfhs5: 0.885, nfhs4: 0.87, smallSample: true });
assert.equal(phase1.report.smallSampleValues, 1);
assert.throws(() => importNfhs5(src("x"), "State,Value\nA,1\n"), /missing columns/);

// The full committed NFHS-5 file: all 707 districts, decompressing to the manifest's recorded hash.
const fullNfhsText = gunzipSync(readFileSync(`${F}/public/nfhs5-districts.full.csv.gz`)).toString("utf8");
const nfhsManifest = manifest.sources.find((s) => s.id === "nfhs5-districts")!;
assert.equal(createHash("sha256").update(fullNfhsText).digest("hex"), nfhsManifest.sha256);
const fullNfhs = importNfhs5(src("NFHS-5 full"), fullNfhsText, { all: true });
assert.equal(fullNfhs.report.districts, 707);
assert.equal(fullNfhs.report.rejected.length, 0);
assert.equal(fullNfhs.report.indicatorsFound.length, 8);
assert.ok(Object.keys(fullNfhs.districts["nfhs5:RAJASTHAN|BARMER"].allIndicators!).length >= 100, "every indicator kept on request");
assert.equal(nfhs.districts["nfhs5:RAJASTHAN|BARMER"].allIndicators, undefined, "only on request");
assert.deepEqual(fullNfhs.districts["nfhs5:RAJASTHAN|BARMER"].indicators, nfhs.districts["nfhs5:RAJASTHAN|BARMER"].indicators, "the slice is cut from the full file");

// Wrong census codes in a conversion are discarded: a state whose codes are shifted keeps only name agreements.
const shifted = importNfhs5(src("shifted"), [
  "State,ST_CEN_CD,District,DISTRICT,DT_CEN_CD,Category,Indicator,NFHS 5,NFHS 4",
  "Maharashtra,27,Mumbai,Mumbai_23,23,P,Population below age 15 years (%),18,19",
  "Maharashtra,27,Thane,Thane_21,23,P,Population below age 15 years (%),22,23",
  "Maharashtra,27,Pune,Pune_25,25,P,Population below age 15 years (%),20,21",
].join("\n"));
const checked = checkCensusCodes(shifted, census.districts);
assert.deepEqual(checked.dropped.map((d) => d.district), ["nfhs5:MAHARASHTRA|THANE"], "Thane's code points at Mumbai, which is its own NFHS district");
assert.equal(checked.nfhs.districts["nfhs5:MAHARASHTRA|MUMBAI"].census2011Key, "census2011:27-519");
assert.equal(shifted.districts["nfhs5:MAHARASHTRA|THANE"].census2011Key, "census2011:27-519", "the input is not changed");

// NFHS join from current PIN-directory district labels
const censusJoin = makeCrosswalk(census);
const nfhsJoin = makeNfhsJoin(nfhs, censusJoin);
assert.deepEqual([nfhsJoin("PALGHAR", "MAHARASHTRA").method, nfhsJoin("PALGHAR", "MAHARASHTRA").confidence], ["exact_name", "high"], "NFHS-5 knows Palghar; Census 2011 does not");
const blr = nfhsJoin("BENGALURU URBAN", "KARNATAKA");
assert.deepEqual([blr.method, blr.confidence, blr.to?.name], ["via_census_2011", "medium", "BANGALORE"]);
const balotra = nfhsJoin("BALOTRA", "RAJASTHAN");
assert.deepEqual([balotra.method, balotra.confidence, balotra.to?.name], ["via_census_2011", "low", "BARMER"], "created in 2023: only the parent district exists");
assert.equal(nfhsJoin("KALABURAGI", "KARNATAKA").method, "unmatched");

// --- Night lights: keyed by 2011 code; intensity, not totals, compares districts
const lights = importNightlights(src("lights"), read(`${F}/public/nightlights-viirs.slice.csv`));
assert.equal(lights.report.districts, 17);
assert.deepEqual(lights.report.years, [2012, 2013, 2014, 2015, 2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024]);
const mumL = lightsSummary(lights.districts["census2011:27-519"]), barL = lightsSummary(lights.districts["census2011:08-115"]);
assert.ok(barL.radianceSum! > mumL.radianceSum!, "Barmer's total radiance exceeds Mumbai's (area, oil fields)");
assert.ok(mumL.meanRadiance! > 20 * barL.meanRadiance!, "but Mumbai is far more intensely lit");
assert.equal(importNightlights(src("x"), "district_id,district_name,state_name,year,sum,mean\n0,Data Not Available,X,2020,1,1\n").report.rejected.length, 1);
assert.throws(() => importNightlights(src("x"), "district,year\n1,2020\n"), /missing columns/);

// --- HCES spending and holiday calendar
const hces = importHces(src("hces"), read(`${F}/public/hces-2023-24-state-mpce.csv`));
assert.equal(hces.report.states, 37, "36 states/UTs + All India");
assert.deepEqual([hces.states.RAJASTHAN.rural, hces.states.RAJASTHAN.urban], [4510, 6574]);
const sp = spendingContext(hces.states, "Rajasthan", 0.07)!;
assert.equal(sp.weighted, Math.round(4510 * 0.93 + 6574 * 0.07));
assert.match(sp.note, /Not measured for the district/);
assert.equal(spendingContext(hces.states, "Atlantis", 0.5), null);
const cal = importCalendar(read(`${F}/public/holidays-2027-central.csv`));
assert.equal(cal.events.length, 17);
assert.deepEqual(eventsFor(cal.events, "RAJASTHAN", "2027-10-01", "2027-10-31").map((e) => e.name), ["Mahatma Gandhi's Birthday", "Dussehra (Vijaya Dashmi)", "Diwali (Deepavali)"]);
const stateCal = importCalendar("date,name,scope,states\n2027-01-14,Pongal,state,Tamil Nadu\n2027-02-30,Bad,national,\n2027-04-14,Vishu,state,\n");
assert.equal(stateCal.events.length, 1);
assert.equal(stateCal.rejected.length, 2);
assert.equal(eventsFor(stateCal.events, "KERALA", "2027-01-01", "2027-12-31").length, 0);
const places = importPlaceCounts(read(`${F}/public/overture-places.slice.csv`));
assert.equal(places["district:RAJASTHAN|BARMER"].apparel, 86);

// --- Courier outcomes: aliases, privacy, replays, statuses, times
const courierCsv = read(`${F}/courier/aggregator-export.synthetic.csv`);
const courier = importCourierOutcomes(courierCsv);
assert.deepEqual(courier.report.personalColumnsIgnored, ["customer name", "customer phone", "address line 1"]);
const serialised = JSON.stringify(courier);
assert.ok(!/Synthetic Person|0000000000|Synthetic address/.test(serialised), "no personal value leaves the importer");
assert.ok(!/SYN9\d{5}/.test(serialised), "shipment ids are not kept either");
assert.equal(courier.report.rows, 469);
assert.equal(courier.report.shipments, 430);
assert.equal(courier.report.replayedRows, 20);
assert.equal(courier.report.superseded, 17, "15 earlier in-transit rows + 2 later contradictory finals");
assert.equal(courier.report.conflictingFinalStatus, 2);
assert.deepEqual(courier.report.rejected.map((r) => r.reason), ["no shipment id, so replays cannot be detected", "missing or invalid destination PIN"]);
const total = Object.values(courier.byPin).reduce((s, c) => s + c.shipments, 0);
assert.equal(total, 430);
const direct = importCourierOutcomes(read(`${F}/courier/courier-direct.synthetic.csv`));
assert.deepEqual(Object.keys(direct.report.columnsUsed).sort(), ["deliveredAt", "id", "payment", "pin", "shippedAt", "status", "statusAt"]);
assert.deepEqual(direct.report.personalColumnsIgnored, ["consignee_name", "consignee_mobile"]);
assert.throws(() => importCourierOutcomes("order,city\n1,Pune\n"), /shipment id/);
for (const [s, o] of [["Delivered", "delivered"], ["DELIVERED", "delivered"], ["RTO Delivered", "rto"], ["RTO Initiated", "rto"], ["Returned to origin", "rto"],
  ["Not Delivered", "in_transit"], ["Undelivered", "in_transit"], ["NDR - Customer not available", "in_transit"], ["Out For Delivery", "in_transit"],
  ["Lost", "lost"], ["Cancelled", "cancelled"], ["Weird", "unknown"], ["", "unknown"]] as const) assert.equal(normalizeOutcome(s), o, s);
assert.equal(parseTime("2026-07-01 10:00"), Date.parse("2026-07-01T04:30:00Z"), "naive times are IST");
assert.equal(parseTime("01-07-2026 10:00"), Date.parse("2026-07-01T04:30:00Z"));
assert.equal(parseTime("2026-07-01T10:00:00Z"), Date.parse("2026-07-01T10:00:00Z"));
assert.equal(parseTime("yesterday"), null);
// Lateness is by IST calendar day: 23:30 IST on the promised day is on time.
const late = importCourierOutcomes("awb,pin,status,edd,delivered_at,status_at\nA1,400001,Delivered,2026-07-01 09:00,2026-07-01 23:30,2026-07-01 23:30\nA2,400001,Delivered,2026-07-01 09:00,2026-07-02 00:10,2026-07-02 00:10\n");
assert.deepEqual([late.byPin["400001"].deliveredLate, late.byPin["400001"].deliveredWithPromise], [1, 2]);
assert.equal(quantile([1, 2, 3, 4], 0.5), 2.5);
assert.deepEqual(toPinActivity(late)[0], { pin: "400001", orders: 2, shipped: 2, returnedToOrigin: 0 });

// --- District evidence and the four decisions
const directory = importPinDirectory(read(`${F}/india-pin-directory.synthetic.csv`), JSON.parse(read(`${F}/india-pin-directory.synthetic.source.json`)) as PinSource);
const inputs: EvidenceInputs = { directory, censusJoin, census, nfhs, nfhsJoin, lights, spending: hces.states, places };
const activity = parseActivityCsv(read(`${F}/activity.synthetic.csv`)).map(({ pin, orders, variants }) => ({ pin, orders, variants }));
const { rows, unplaced, coverage } = buildDistrictEvidence(activity, courier, inputs);
assert.equal(coverage.orders, 287);
assert.equal(coverage.shipments, 430);
assert.deepEqual(unplaced.map((u) => [u.pin, u.reason]), [["400070", "PIN spans districts"], ["344708", "PIN spans districts"]]);
assert.deepEqual(unplaced[0].candidateDistricts.sort(), ["district:MAHARASHTRA|MUMBAI", "district:MAHARASHTRA|MUMBAI SUBURBAN"]);
for (const r of rows) {
  assert.deepEqual(Object.keys(r).sort(), ["district", "key", "notes", "observed", "public", "state"]);
  assert.deepEqual(Object.keys(r.observed).sort(), ["courier", "courierByName", "orders", "pins", "variants"], "observed holds aggregates only");
}
const palghar = rows.find((r) => r.district === "PALGHAR")!;
assert.equal(palghar.public.census2011?.join, "low");
assert.equal(palghar.public.nfhs5?.join, "high", "V3 keeps Palghar as its own district instead of folding it into Thane");
const thaneRow = rows.find((r) => r.district === "THANE")!;
assert.equal(thaneRow.public.census2011?.join, "medium", "2011 Thane included Palghar");
assert.match(thaneRow.notes.join(" ") + JSON.stringify(censusJoin("THANE", "MAHARASHTRA").notes), /PALGHAR/);

const ads = advertisingPlan(rows);
assert.equal(ads.find((a) => a.label.startsWith("THANE"))!.action, "test");
assert.equal(ads.find((a) => a.label.startsWith("MUMBAI"))!.action, "comparison");
assert.equal(ads.find((a) => a.label.startsWith("JAISALMER"))!.action, "wait");
assert.ok(ads.find((a) => a.label.startsWith("BARMER"))!.evidence.some((e) => /NFHS-5/.test(e)));
const assort = assortmentSignals(rows, { calendar: cal.events, window: { from: "2027-09-15", to: "2027-11-15" } });
const bAssort = assort.find((a) => a.label.startsWith("BARMER"))!;
assert.match(bAssort.reading, /Beige over-represented/);
assert.match(bAssort.context.join(" "), /Diwali \(Deepavali\) \(2027-10-29\)/);
assert.match(assort.find((a) => a.label.startsWith("JAISALMER"))!.reading, /Fewer than 30 units/);
const risk = shippingRisk(rows);
assert.equal(risk.overall.shipments, 380, "shipments in placed districts");
const bRisk = risk.areas.find((a) => a.label.startsWith("BARMER"))!;
assert.equal(bRisk.tier, "review");
assert.ok(bRisk.rto!.low > risk.overall.rto);
assert.ok(bRisk.reasons.some((r) => /COD RTO/.test(r)));
assert.equal(risk.areas.find((a) => a.label.startsWith("JAISALMER"))!.tier, "too_few");
assert.equal(risk.areas.find((a) => a.label.startsWith("MUMBAI"))!.tier, "normal");

const universe = read(`${F}/public/overture-places.slice.csv`).trim().split("\n").slice(1).map((l) => l.split(",")).map(([d, s]) => ({ district: d, state: s, evidence: publicEvidence(d, s, inputs) }));
const exp = expansionCandidates(rows, universe, {
  perAnchor: 4,
  possiblyReached: unplaced.flatMap((u) => u.candidateDistricts),
  excludeAnchors: risk.areas.filter((a) => a.tier === "review").map((a) => ({ key: a.key, reason: "returns to origin flagged for review" })),
});
assert.ok(!exp.anchors.some((a) => a.startsWith("BARMER")), "a market with an RTO problem is not a model to copy");
assert.deepEqual(exp.excludedAnchors.map((x) => x.label), ["BARMER, RAJASTHAN"]);
assert.ok(!exp.candidates.some((c) => c.label.startsWith("MUMBAI SUBURBAN")), "a PIN that may lie in Mumbai Suburban means it may already be reached");
assert.ok(!exp.candidates.some((c) => ["THANE", "MUMBAI", "HYDERABAD"].includes(c.label.split(",")[0])), "reached districts are not expansion candidates");
assert.equal(exp.candidates[0].label, "PUNE, MAHARASHTRA");
assert.ok(exp.candidates.every((c) => c.distance! <= 1));

// --- Committed demo output matches the code
const committed = JSON.parse(read(`${F}/v3-demo.synthetic.json`));
// (the CLI also attaches weather, so compare the outcome figures rather than the full reason text)
const pick = (r: typeof risk) => ({ overall: r.overall, areas: r.areas.map((a) => [a.label, a.tier, a.completed, a.rto, a.codRto, a.courierNote]) });
assert.deepEqual(pick(committed.decisions.shippingRisk), JSON.parse(JSON.stringify(pick(risk))));
assert.deepEqual(committed.decisions.marketExpansion.candidates.map((c: { label: string }) => c.label), exp.candidates.slice(0, 8).map((c) => c.label));
assert.equal(committed.generatedFrom.orders, "SYNTHETIC aggregate order and variant counts per PIN");
assert.ok(!/Synthetic Person|0000000000/.test(JSON.stringify(committed)));
console.log("geography V3 tests passed");

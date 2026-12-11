import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { importPinDirectory, lookupPin, normalizePin, normalizeState, parseOrderPinCsv, resolveOrderPins, type PinSource } from "../lib/geography/india-pin";
import { handlePinLookup, MAX_PREVIEW_ROWS } from "../lib/geography/pin-lookup-api";
import { localGeographyDemoAllowed } from "../lib/geography/access";

const csv = readFileSync("fixtures/geography/india-pin-directory.synthetic.csv", "utf8");
const source = JSON.parse(readFileSync("fixtures/geography/india-pin-directory.synthetic.source.json", "utf8")) as PinSource;
const orders = readFileSync("fixtures/geography/sample-orders.synthetic.csv", "utf8");
const dir = importPinDirectory(csv, source, { pinPrefixes: ["400", "344"] });

// Normalisation
assert.equal(normalizePin("400 001"), "400001");
assert.equal(normalizePin("400-001"), "400001");
assert.equal(normalizePin("040001"), null);
assert.equal(normalizePin("40005O"), null);
assert.equal(normalizeState("MH"), "MAHARASHTRA");
assert.equal(normalizeState("The Dadra & Nagar Haveli and Daman & Diu"), "DADRA AND NAGAR HAVELI AND DAMAN AND DIU");
assert.equal(normalizeState("Orissa"), "ODISHA");

// Importer: bounded, reproducible, honest about what it dropped
assert.equal(dir.report.rowsRead, 21);
assert.equal(dir.report.rowsOutsideSample, 4, "Karnataka, Telangana, Palghar (401…) and Jaisalmer (345…) rows are outside the 400/344 slice");
assert.equal(dir.report.duplicateRowsDropped, 1);
assert.deepEqual(dir.report.rejected, [{ row: 10, reason: 'invalid pincode "40005"' }]);
assert.equal(dir.report.officesWithoutPoint, 2, "NA coordinates are kept as missing, not zero");
assert.equal(dir.report.pins, 7);
assert.equal(dir.report.pinsSpanningDistricts, 2);
assert.equal(importPinDirectory(csv, source, { pinPrefixes: ["400", "344"] }).report.inputSha256, dir.report.inputSha256);
assert.deepEqual(JSON.stringify(importPinDirectory(csv, source, { pinPrefixes: ["400", "344"] }).pins), JSON.stringify(dir.pins), "import is deterministic");
const byState = importPinDirectory(csv, source, { states: ["RJ"] });
assert.deepEqual(Object.keys(byState.pins), ["344001", "344022", "344708", "345001"]);
// Mirror header spellings and value variants seen on the Kaggle copy ("Non Delivery", office type "PO")
const mirrorCsv = "circle_name,region_name,division_name,office_name,pincode,office_type,delivery_status,district,state_name,latitude,longitude\n" +
  "Telangana Circle,Hyderabad Region,Sample Division,Alpha B.O,506143,BO,Delivery,HANUMAKONDA,TELANGANA,17.79,79.4\n" +
  "Telangana Circle,Hyderabad Region,Sample Division,Beta B.O,506143,BO,Non Delivery,Jangoan,TELANGANA,79.0,NA\n" +
  "Telangana Circle,Hyderabad Region,Sample Division,Gamma PO,506001,PO,Delivery,WARANGAL,TELANGANA,17.97,79.59\n";
const mirror = importPinDirectory(mirrorCsv, { ...source, provenance: "mirror" });
assert.equal(mirror.report.rowsKept, 3);
assert.equal(mirror.pins["506143"][1].delivery, false, "\"Non Delivery\" is non-delivery");
assert.equal(mirror.pins["506143"][1].point, null, "a longitude in the latitude field is treated as missing");
assert.equal(mirror.pins["506001"][0].type, "PO");
assert.equal(lookupPin(mirror, "506143").status, "spans_districts");
assert.equal(lookupPin(mirror, "506001").status, "resolved");
// "NA" district/state placeholders (715 offices in the Kaggle mirror) are unknown, not a place called NA
const naCsv = mirrorCsv +
  "Bihar Circle,Patna Region,Sample Division,Delta B.O,800001,BO,Delivery,PATNA,BIHAR,25.6,85.1\n" +
  "Bihar Circle,Patna Region,Sample Division,Epsilon B.O,800001,BO,Delivery,NA,NA,NA,NA\n" +
  "Bihar Circle,Patna Region,Sample Division,Zeta B.O,800002,BO,Delivery,NA,NA,NA,NA\n";
const na = importPinDirectory(naCsv, { ...source, provenance: "mirror" });
assert.equal(na.report.officesWithoutPlace, 2);
assert.equal(na.report.pinsSpanningStates, 0, "NA is not a second state");
const partly = lookupPin(na, "800001");
assert.equal(partly.status, "several_localities");
assert.deepEqual(partly.candidates.states, ["BIHAR"]);
assert.match(partly.notes.join(" "), /1 of 2 offices have no district or state/);
assert.equal(lookupPin(na, "800002").status, "unplaced");
assert.equal(lookupPin(na, "800002").confident, false);
assert.throws(() => importPinDirectory("pincode,officename\n400001,X\n", source), /missing columns/);
assert.throws(() => importPinDirectory(csv, source, { pinPrefixes: ["0"] }), /prefixes/);

// 1. Clear match: one delivery office → post office level
const clear = lookupPin(dir, "400001", { city: "Mumbai", state: "Maharashtra" });
assert.equal(clear.status, "resolved");
assert.equal(clear.level, "post_office");
assert.deepEqual(clear.place, { postOffice: "Harbour Point H.O", district: "MUMBAI", state: "MAHARASHTRA" });
assert.equal(clear.confident, true);

// 2. One PIN, several localities: every office preserved, district level only
const several = lookupPin(dir, "344022");
assert.equal(several.status, "several_localities");
assert.equal(several.level, "district");
assert.equal(several.place.postOffice, undefined, "no post office is picked when several share the PIN");
assert.deepEqual(several.offices.map((o) => o.name), ["Kheda Dhani B.O", "Oont Chowk B.O", "Ret Talab B.O", "Sand Dune S.O"]);
assert.equal(several.place.district, "BARMER", "case differences in the source collapse to one district");
const mixedDelivery = lookupPin(dir, "400050");
assert.equal(mixedDelivery.status, "several_localities");
assert.equal(mixedDelivery.offices.filter((o) => !o.delivery).length, 1, "non-delivery offices are kept and flagged");

// PIN spanning districts: state level only, claimed city is a hint not a resolution
const spans = lookupPin(dir, "344708", { city: "Balotra", state: "Rajasthan" });
assert.equal(spans.status, "spans_districts");
assert.equal(spans.level, "state");
assert.equal(spans.place.district, undefined);
assert.deepEqual(spans.candidates.districts, ["BALOTRA", "BARMER"]);
assert.equal(spans.confident, false);
assert.match(spans.notes.join(" "), /hint, not a resolution/);

// 3. Missing PIN: inside coverage vs outside the imported slice vs invalid
assert.equal(lookupPin(dir, "400999").status, "not_found");
assert.equal(lookupPin(dir, "560103").status, "outside_sample");
assert.equal(lookupPin(byState, "400001").status, "outside_sample", "a state-bounded slice cannot call other PINs missing");
assert.equal(lookupPin(dir, "40005O").status, "invalid");

// 4. Conflicting input: order state disagrees with the source
const conflict = lookupPin(dir, "344001", { city: "Ahmedabad", state: "Gujarat" });
assert.equal(conflict.status, "conflict");
assert.equal(conflict.level, "none");
assert.deepEqual(conflict.place, {});
assert.deepEqual(conflict.candidates.states, ["RAJASTHAN"]);
// A city that is not a district name is noted, not treated as a conflict
const city = lookupPin(dir, "400612", { city: "Navi Mumbai", state: "MH" });
assert.equal(city.status, "resolved");
assert.match(city.notes.join(" "), /not treated as a conflict/);

// Order-set summary: observed counts separate from public attributes
const result = resolveOrderPins(dir, parseOrderPinCsv(orders));
assert.equal(result.totals.orders, 56);
assert.equal(result.totals.inputRows, 12);
assert.equal(result.totals.pins, 11, "\"400 001\" merges with 400001; the Gujarat claim stays separate");
assert.deepEqual(result.byStatus.resolved, { pins: 3, orders: 25 });
assert.deepEqual(result.byStatus.several_localities, { pins: 2, orders: 12 });
assert.deepEqual(result.byStatus.spans_districts, { pins: 2, orders: 9 });
assert.deepEqual(result.byStatus.conflict, { pins: 1, orders: 2 });
assert.deepEqual(result.byStatus.outside_sample, { pins: 1, orders: 6 });
assert.deepEqual(result.confident, { orders: 37, share: 0.661 });
assert.deepEqual(result.groups.map((g) => [g.public.district, g.observed.orders, g.observed.pins]), [
  ["MUMBAI", 23, ["400001", "400050"]], ["BARMER", 10, ["344001", "344022"]], ["THANE", 4, ["400612"]],
]);
for (const g of result.groups) assert.deepEqual(Object.keys(g), ["observed", "public"]);
for (const g of result.groups) assert.ok(!("population" in g.public) && !("demand" in g.public));
assert.equal(result.review.length, 6);
assert.equal(result.review.reduce((s, r) => s + r.observed.orders, 0) + result.confident.orders, result.totals.orders, "every order is either grouped or queued for review");
assert.match(result.limitations.join(" "), /observed orders/);
assert.throws(() => parseOrderPinCsv("pin,orders\n400001,2.5\n"), /whole number/);

// Committed sample output matches the current code
const committed = JSON.parse(readFileSync("fixtures/geography/sample-output.synthetic.json", "utf8"));
assert.deepEqual(committed.byStatus, result.byStatus);
assert.deepEqual(committed.groups, JSON.parse(JSON.stringify(result.groups)));

// Access: local demo needs development + opt-in + no auth backend
assert.equal(localGeographyDemoAllowed({ NODE_ENV: "development", THREADFLO_GEOGRAPHY_DEMO: "1" }, false), true);
assert.equal(localGeographyDemoAllowed({ NODE_ENV: "production", THREADFLO_GEOGRAPHY_DEMO: "1" }, false), false);
assert.equal(localGeographyDemoAllowed({ NODE_ENV: "development", THREADFLO_GEOGRAPHY_DEMO: "1" }, true), false);
assert.equal(localGeographyDemoAllowed({ NODE_ENV: "development" }, false), false);

// Route handler
const deps = (ok: boolean) => ({ authorize: async () => ok, loadDirectory: async () => dir, loadDemoOrders: async () => orders });
const url = "http://localhost:3000/api/internal/geography/pin-lookup";
const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
(async () => {
  assert.equal((await handlePinLookup(new Request(url), deps(false))).status, 404, "merchants and signed-out users get 404");
  assert.equal((await handlePinLookup(post({ csv: orders }), deps(false))).status, 404);
  const demo = await handlePinLookup(new Request(url), deps(true));
  assert.equal(demo.status, 200);
  assert.equal(demo.headers.get("cache-control"), "private, no-store");
  const demoBody = await demo.json();
  assert.equal(demoBody.demo, true);
  assert.equal(demoBody.source.provenance, "synthetic");
  assert.match(demoBody.source.notes, /invented/, "full source manifest, including its caveat, reaches the client");
  const posted = await (await handlePinLookup(post({ rows: [{ pin: "400001", orders: 3 }, { pin: "344708", orders: 1 }] }), deps(true))).json();
  assert.equal(posted.confident.orders, 3);
  assert.equal(posted.review[0].status, "spans_districts");
  assert.equal((await handlePinLookup(post({ csv: orders }, { origin: "https://evil.example" }), deps(true))).status, 403);
  assert.equal((await handlePinLookup(new Request(url, { method: "POST", headers: { "content-type": "text/plain" }, body: "x" }), deps(true))).status, 415);
  assert.equal((await handlePinLookup(post({ rows: [{ pin: "400001", orders: -1 }] }), deps(true))).status, 400);
  assert.equal((await handlePinLookup(post("{"), deps(true))).status, 400);
  assert.equal((await handlePinLookup(post({ rows: Array.from({ length: MAX_PREVIEW_ROWS + 1 }, () => ({ pin: "400001", orders: 1 })) }), deps(true))).status, 413);
  console.log("geography PIN lookup tests passed");
})().catch((error) => { console.error(error); process.exit(1); });

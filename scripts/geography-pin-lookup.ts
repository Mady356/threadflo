/**
 * Import a bounded slice of an India Post pincode directory CSV and resolve an
 * aggregate order-PIN sample against it.
 *
 *   node --import tsx scripts/geography-pin-lookup.ts \
 *     --directory fixtures/geography/india-pin-directory.synthetic.csv \
 *     --source fixtures/geography/india-pin-directory.synthetic.source.json \
 *     --prefix 400,344 \
 *     --orders fixtures/geography/sample-orders.synthetic.csv \
 *     [--out fixtures/geography/sample-output.synthetic.json] [--snapshot out.json]
 *
 * With an official download, pass a source manifest with provenance "official",
 * the download URL, version (the portal's "updated" date) and retrievedAt.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { importPinDirectory, parseOrderPinCsv, resolveOrderPins, type PinSource } from "../lib/geography/india-pin";

function arg(name: string) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}
const list = (v?: string) => (v ? v.split(",").map((s) => s.trim()).filter(Boolean) : []);

const directoryPath = arg("directory"), sourcePath = arg("source"), ordersPath = arg("orders");
if (!directoryPath || !sourcePath) {
  console.error("Usage: --directory <csv> --source <manifest.json> [--prefix 400,344] [--state Maharashtra] [--orders <csv>] [--out <json>] [--snapshot <json>]");
  process.exit(2);
}
const source = JSON.parse(readFileSync(sourcePath, "utf8")) as PinSource;
if (!["official", "mirror", "synthetic"].includes(source.provenance)) throw new Error("Source manifest needs provenance official, mirror or synthetic.");
const directory = importPinDirectory(readFileSync(directoryPath, "utf8"), source, { pinPrefixes: list(arg("prefix")), states: list(arg("state")) });
const r = directory.report;
console.log(`Source: ${source.title} [${source.provenance}] version ${source.version}`);
console.log(`Input sha256 ${r.inputSha256}`);
console.log(`Rows read ${r.rowsRead}, kept ${r.rowsKept}, outside sample ${r.rowsOutsideSample}, duplicates dropped ${r.duplicateRowsDropped}, rejected ${r.rejected.length}`);
for (const x of r.rejected) console.log(`  rejected row ${x.row}: ${x.reason}`);
console.log(`PINs ${r.pins}: ${r.pinsWithSeveralOffices} with several offices, ${r.pinsSpanningDistricts} spanning districts, ${r.pinsSpanningStates} spanning states; ${r.officesWithoutPoint} offices without coordinates, ${r.officesWithoutPlace} without district or state`);
const snapshot = arg("snapshot");
if (snapshot) writeFileSync(snapshot, JSON.stringify(directory, null, 2) + "\n");

if (ordersPath) {
  const result = resolveOrderPins(directory, parseOrderPinCsv(readFileSync(ordersPath, "utf8")));
  const pct = (n: number) => `${Math.round((n / (result.totals.orders || 1)) * 100)}%`;
  console.log(`\nOrders ${result.totals.orders} across ${result.totals.pins} PINs (${result.totals.inputRows} input rows)`);
  console.log(`Confidently grouped: ${result.confident.orders} orders (${pct(result.confident.orders)})`);
  console.log("\nBy status");
  for (const [k, v] of Object.entries(result.byStatus)) if (v.pins) console.log(`  ${k.padEnd(20)} ${String(v.pins).padStart(3)} PINs ${String(v.orders).padStart(4)} orders ${pct(v.orders).padStart(5)}`);
  console.log("By level");
  for (const [k, v] of Object.entries(result.byLevel)) if (v.pins) console.log(`  ${k.padEnd(20)} ${String(v.pins).padStart(3)} PINs ${String(v.orders).padStart(4)} orders ${pct(v.orders).padStart(5)}`);
  console.log("\nGroups (observed orders | public place)");
  for (const g of result.groups) console.log(`  ${String(g.observed.orders).padStart(4)} | ${g.public.district}, ${g.public.state}  [${g.observed.pins.join(", ")}]`);
  console.log("\nNeeds review");
  for (const x of result.review) console.log(`  ${x.observed.pin.padEnd(8)} ${String(x.observed.orders).padStart(3)} ${x.status.padEnd(16)} ${x.reason}`);
  console.log("\nLimitations");
  for (const l of result.limitations) console.log(`  - ${l}`);
  const out = arg("out");
  if (out) writeFileSync(out, JSON.stringify({ importReport: r, coverage: directory.coverage, ...result }, null, 2) + "\n");
}

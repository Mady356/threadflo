/**
 * Check complete, sanitized exports from the authorized synthetic OAuth exercise.
 * The marker file must contain one unshared synthetic value per line. It and any
 * raw logs must stay in restricted scratch storage.
 */
import { readFileSync } from "node:fs";

const [markerFile, ...logs] = process.argv.slice(2);
if (!markerFile || logs.length === 0) throw new Error("Supply a synthetic marker file and at least one OAuth log export");
const markers = readFileSync(markerFile, "utf8").split(/\r?\n/).filter(Boolean);
if (markers.length < 2 || markers.some(marker => !/^[A-Za-z0-9._~-]{16,200}$/.test(marker))) {
  throw new Error("Supply at least two distinct synthetic OAuth markers of 16 to 200 safe characters");
}
if (new Set(markers).size !== markers.length) throw new Error("OAuth markers must be distinct");
const forms = new Set(markers.flatMap(marker => [
  marker, Buffer.from(marker).toString("base64"), Buffer.from(marker).toString("base64url"),
  [...Buffer.from(marker)].map(byte => "%" + byte.toString(16).padStart(2, "0")).join(""),
]));
let failed = 0;
for (const [index, file] of logs.entries()) {
  const log = readFileSync(file, "utf8");
  if (!log.trim()) throw new Error(`OAuth log export ${index + 1} is empty`);
  const lower = log.toLowerCase();
  if ([...forms].some(marker => lower.includes(marker.toLowerCase()))) {
    console.error(`FAIL OAuth log export ${index + 1} contains a synthetic credential marker`);
    failed++;
  }
}
if (failed) process.exitCode = 1;
else console.log(`PASS ${logs.length} OAuth log exports contain no synthetic credential markers`);

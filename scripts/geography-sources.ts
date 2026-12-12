/**
 * Lists the public geography sources and checks downloaded copies against the
 * recorded SHA-256 hashes (fixtures/geography/sources/manifest.json).
 *
 *   npm run geography:sources              # list
 *   npm run geography:sources -- --verify  # hash every cached file that the manifest pins
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";

type Source = { id: string; title: string; provenance: string; licence: string; vintage: string; cachePath?: string; sha256?: string; committed: string; fetch: string };
const { sources } = JSON.parse(readFileSync("fixtures/geography/sources/manifest.json", "utf8")) as { sources: Source[] };
const verify = process.argv.includes("--verify");
let mismatches = 0;
for (const s of sources) {
  let status = "";
  if (verify && s.sha256 && s.cachePath && existsSync(s.cachePath)) {
    const got = createHash("sha256").update(readFileSync(s.cachePath)).digest("hex");
    status = got === s.sha256 ? "hash OK" : `HASH CHANGED (${got.slice(0, 12)}…)`;
    if (got !== s.sha256) mismatches++;
  } else if (verify && s.sha256 && s.committed.startsWith("full:")) {
    // Committed as gzip: the decompressed bytes must match the recorded hash.
    const file = s.committed.match(/fixtures\/geography\/[\w./-]+\.gz/)?.[0];
    const got = file && existsSync(file) ? createHash("sha256").update(gunzipSync(readFileSync(file))).digest("hex") : null;
    status = got === s.sha256 ? "hash OK (committed)" : "COMMITTED COPY DIFFERS";
    if (got !== s.sha256) mismatches++;
  } else if (verify && s.sha256) status = "not downloaded";
  console.log(`${s.id.padEnd(26)} ${s.provenance.padEnd(8)} ${s.vintage.slice(0, 40).padEnd(40)} ${status}`);
  if (!verify) console.log(`  fetch: ${s.fetch}\n  committed: ${s.committed}\n  licence: ${s.licence}`);
}
if (mismatches) {
  console.error(`${mismatches} cached file(s) differ from the manifest. Sources such as the NOAA station list change upstream; re-run the importers and update the manifest deliberately.`);
  process.exit(1);
}

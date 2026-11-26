/** Assert that a database's catalog equals a manifest baseline plus the effects of the given phases (exact).
 * Usage: node --import tsx scripts/release/compare-catalog.ts <db-url> <manifest.json> <phase,...|none> */
import { readFile } from "node:fs/promises";
import { Client } from "pg";
import { facts, liveFacts, parseAudit } from "./target-migration-analysis";
import { differences, expectedFacts } from "./apply-release-package";

async function main() {
  const [url, manifestPath, phases] = process.argv.slice(2);
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  const include = phases === "none" ? [] : phases.split(",");
  const baseline = facts(parseAudit(await readFile(manifest.baseline.catalog, "utf8")));
  const db = new Client({ connectionString: url }); await db.connect();
  try {
    const diff = differences(expectedFacts(baseline, manifest.entries.filter((e: any) => include.includes(e.phase))), await liveFacts(db));
    const history = (await db.query("select count(*)::int n from supabase_migrations.schema_migrations")).rows[0].n;
    if (diff.length) { console.error(`DIFFERENT (${diff.length}): ${diff.slice(0, 10).join("; ")}`); process.exitCode = 1; return; }
    console.log(`PASS catalog equals baseline + [${include.join(",") || "nothing"}] exactly; history rows ${history}`);
  } finally { await db.end(); }
}
void main().catch((e) => { console.error(e); process.exitCode = 1; });

/**
 * Seed the loopback External Intelligence database with the competitor
 * studies (three analyst-assisted V2 studies and one automatic V3 study) (observed public-listing evidence), so they can be reviewed in the
 * existing review screen. Refuses anything but the loopback fixture database.
 *
 *   THREADFLO_INTELLIGENCE_TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55441/threadflo_intelligence_20261001 \
 *     node --import tsx scripts/competitor-intelligence-seed.ts
 *
 * Add --reset to remove them again (the synthetic External Intelligence e2e expects only its own cases).
 *
 * The caps study is imported twice: the first collection and the 4.7-hour-later
 * recollection, as two runs of one investigation.
 */
import { closeIntelligenceDB, intelligenceLocalDB } from "../lib/server/intelligence-database";
import { createInvestigation, importRun } from "../lib/server/external-intelligence/store";
import { LOCAL_USERS } from "../lib/server/external-intelligence/access";
import { parseRunFile } from "../lib/intelligence/external-research/import";
import { studyToRunFile } from "../lib/intelligence/competitor/export-run";
import { loadStudy } from "../lib/intelligence/competitor/files";
import { applySchema } from "./external-intelligence-seed";

export const STUDY_MERCHANT = { id: "30000000-0000-4000-8000-0000000000c3", name: "Competitor studies (public listings)" };
const ROOT = "fixtures/competitor-intelligence";
export const STUDIES: { file: string; recollection: string | null; path?: string; captures?: string }[] = [
  { file: "caps", recollection: `${ROOT}/recollection-2026-12-12` },
  { file: "sarees", recollection: null },
  { file: "tshirts", recollection: null },
  // V3: a study the automatic pipeline built (evaluation round 2), with no analyst checks.
  { file: "auto-cap", recollection: null, path: `${ROOT}/eval/round-2/cap-study.json`, captures: `${ROOT}/eval/round-2/captures` },
];
const operator = { userId: LOCAL_USERS.operator };

export async function resetStudies() {
  await intelligenceLocalDB()!.query("delete from external_intelligence_investigations where business_id = $1", [STUDY_MERCHANT.id]);
}

export async function seedStudies() {
  await applySchema();
  const db = intelligenceLocalDB()!;
  await db.query("insert into businesses(id, name) values ($1, $2) on conflict (id) do update set name = excluded.name", [STUDY_MERCHANT.id, STUDY_MERCHANT.name]);
  await db.query("delete from external_intelligence_investigations where business_id = $1", [STUDY_MERCHANT.id]);
  const ids: Record<string, string> = {};
  for (const s of STUDIES) {
    const path = s.path ?? `${ROOT}/studies/${s.file}.json`;
    const first = loadStudy(path, s.captures);
    const anchor = first.anchor.observation;
    const inv = await createInvestigation(operator, {
      business_id: STUDY_MERCHANT.id,
      decision: `${first.spec.merchant.label}: ${first.spec.decision}`,
      product_scope: [{ label: anchor?.title ?? first.spec.anchor.listing_id, url: anchor?.url }],
      evidence_class: "observed",
    });
    await importRun(operator, inv.id, parseRunFile(studyToRunFile(first)));
    if (s.recollection) await importRun(operator, inv.id, parseRunFile(studyToRunFile(loadStudy(path, s.recollection))));
    ids[s.file] = inv.id;
  }
  return ids;
}

if (import.meta.url === `file://${process.argv[1]}` && process.argv.includes("--reset")) {
  resetStudies().then(() => console.log("Removed the competitor study investigations.")).finally(closeIntelligenceDB);
} else if (import.meta.url === `file://${process.argv[1]}`) {
  seedStudies()
    .then((ids) => {
      console.log("Seeded competitor studies (observed public listings):");
      for (const [k, v] of Object.entries(ids)) console.log(`  ${k}: /internal/intelligence/external/${v}`);
    })
    .finally(closeIntelligenceDB);
}

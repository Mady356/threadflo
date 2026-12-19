import { assertLoginRole, createResearchPool } from "../../lib/research/db";

const url = process.env.RESEARCH_RETENTION_DATABASE_URL;
if (!url) throw new Error("RESEARCH_RETENTION_DATABASE_URL is required");
const db = createResearchPool(url, 1);
try {
  await assertLoginRole(db, "retention");
  const { rows } = await db.query("select research.purge_expired_evidence() as purged");
  console.log(`[research-retention] purged ${rows[0].purged} expired tenant(s)`);
} catch {
  console.error("[research-retention] failed; verify the isolated database and retention-only role");
  process.exitCode = 1;
} finally {
  await db.end();
}

/**
 * CLI: seed demo snapshot into the configured Supabase project.
 * Requires SUPABASE_* env + SATVASEEKR_APP_ENV=demo|development.
 *
 * Usage: npm run seed:demo-db
 */
import { loadDemoSeed, getDemoSeedStatus } from "../lib/server/demo/seed-database";
import { getAppEnvironment, validateEnvironmentDatabaseBinding } from "../lib/server/environment";

async function main() {
  const env = getAppEnvironment();
  const binding = validateEnvironmentDatabaseBinding();
  console.log(JSON.stringify({ environment: env, binding }, null, 2));
  if (!binding.ok) {
    console.error("Strict environment binding failed.");
    process.exit(1);
  }
  const force = process.argv.includes("--force");
  const result = await loadDemoSeed({ force });
  const status = await getDemoSeedStatus();
  console.log(JSON.stringify({ result: { ok: result.ok, duplicate: result.duplicate }, status }, null, 2));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});

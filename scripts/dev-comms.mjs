#!/usr/bin/env node
/**
 * Local Communications environment: private Postgres + real Production and
 * Communications services + the local test provider (nothing reaches WhatsApp).
 *
 *   npm run dev:comms            # reuse the local database
 *   npm run dev:comms -- --reset # start again from the seeded shop
 */
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createDatabase } from "./comms-local-db.mjs";

const port = process.env.PORT || "3000";
const reset = process.argv.includes("--reset");
const { url, created } = await createDatabase("threadflo_production_isolated_comms_dev", { fresh: reset });
const token = randomBytes(18).toString("base64url");
const env = {
  ...process.env,
  NEXT_PUBLIC_SUPABASE_URL: "",
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "",
  SUPABASE_SERVICE_ROLE_KEY: "",
  NEXT_PUBLIC_OPERATIONAL_BACKEND: "",
  SATVASEEKR_STRICT_ENV: "",
  SATVASEEKR_EXPECTED_DB_HINT: "",
  SATVASEEKR_APP_ENV: "development",
  NEXT_PUBLIC_SATVASEEKR_APP_ENV: "development",
  THREADFLO_PRODUCTION_TEST_DATABASE_URL: url,
  THREADFLO_PRODUCTION_TEST_TOKEN: token,
  NEXT_DIST_DIR: ".next-comms",
};
if (created) {
  const seed = spawnSync("npx", ["tsx", "scripts/communications-dev-seed.ts"], { stdio: "inherit", env });
  if (seed.status !== 0) process.exit(seed.status ?? 1);
}
console.log("\nThreadflo Communications — local test environment (no WhatsApp, no Supabase).");
console.log(`  Open:   http://localhost:${port}/api/dev/local-session?token=${token}`);
console.log("  Then:   More → Communications; Production for jobs.\n");
const worker = spawn("npx", ["tsx", "scripts/communications-worker.ts"], { stdio: "inherit", env });
const app = spawn("npx", ["next", "dev", "-p", port], { stdio: "inherit", env });
const stop = () => { worker.kill("SIGTERM"); app.kill("SIGTERM"); };
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
app.on("exit", (code) => { worker.kill("SIGTERM"); process.exit(code ?? 0); });

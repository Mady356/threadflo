#!/usr/bin/env node
/**
 * Local Intelligence fixture server: `dev:test` (no Supabase) plus the explicit,
 * isolated loopback PostgreSQL fixture and the labelled deterministic planner.
 * The Intelligence adapter itself refuses non-loopback hosts, other database
 * names and production mode. Never point this at a hosted database.
 */
import { spawn } from "node:child_process";

const url =
  process.env.THREADFLO_INTELLIGENCE_TEST_DATABASE_URL ||
  "postgresql://postgres@127.0.0.1:55441/threadflo_intelligence_20261001";
const env = {
  ...process.env,
  THREADFLO_INTELLIGENCE_TEST_DATABASE_URL: url,
  THREADFLO_PRODUCTION_TEST_DATABASE_URL: url,
  INTELLIGENCE_TEST_PROVIDER: "deterministic",
  // Ask is off by default; these fixture tests ask questions on purpose.
  INTELLIGENCE_ASK_ENABLED: "1",
  THREADFLO_INTELLIGENCE_TEST_TOKEN: process.env.THREADFLO_INTELLIGENCE_TEST_TOKEN || "intelligence-local-test-only",
  INTELLIGENCE_RUNS_PER_MINUTE: "30",
  PORT: process.env.PORT || "3146",
  OPENAI_API_KEY: "",
};
console.log(`Intelligence fixture server using ${new URL(url).host}${new URL(url).pathname} (deterministic planner, no provider key).`);
const child = spawn("node", ["scripts/dev-test.mjs"], { stdio: "inherit", env });
child.on("exit", (code) => process.exit(code ?? 0));

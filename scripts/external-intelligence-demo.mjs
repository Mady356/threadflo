#!/usr/bin/env node
/**
 * One-command local demo of External Intelligence V1. No provider credentials,
 * no Supabase, no network calls: a throwaway loopback PostgreSQL, the three
 * synthetic cases, and the app in local test mode.
 *
 *   npm run demo:external-intelligence
 *
 * Then open http://localhost:3147/login, sign in with any email and an 8+
 * character password, and open the operator link this script prints.
 */
import { spawn, spawnSync } from "node:child_process";
import { startDatabase } from "./external-intelligence-local-db.mjs";

const port = process.env.PORT || "3147";
const token = process.env.THREADFLO_INTELLIGENCE_TEST_TOKEN || "external-intelligence-local-demo";
const OPERATOR = "30000000-0000-4000-8000-0000000000a1"; // LOCAL_USERS.operator
const url = startDatabase();
const env = { ...process.env, THREADFLO_INTELLIGENCE_TEST_DATABASE_URL: url, THREADFLO_INTELLIGENCE_TEST_TOKEN: token, THREADFLO_OPERATOR_USER_IDS: OPERATOR, MONID_API_KEY: "", OPENAI_API_KEY: "", PORT: port };

if (!process.argv.includes("--no-seed")) {
  const seed = spawnSync("node", ["--import", "tsx", "scripts/external-intelligence-seed.ts"], { stdio: "inherit", env });
  if (seed.status !== 0) process.exit(seed.status ?? 1);
  // Opt-in: the three observed competitor studies (npm run demo:competitor-intelligence).
  if (process.argv.includes("--competitor-studies")) {
    const studies = spawnSync("node", ["--import", "tsx", "scripts/competitor-intelligence-seed.ts"], { stdio: "inherit", env });
    if (studies.status !== 0) process.exit(studies.status ?? 1);
  }
}
const base = `http://localhost:${port}`;
console.log(`
External Intelligence local demo (synthetic evidence only)
  1. Sign in:            ${base}/login   (any email, any 8+ character password)
  2. Act as operator:    ${base}/internal/intelligence/external/local-session?as=operator&token=${token}
     Ordinary merchant:  ${base}/internal/intelligence/external/local-session?as=merchant&token=${token}   (sees "not found")
`);
const child = spawn("node", ["scripts/dev-test.mjs"], { stdio: "inherit", env });
child.on("exit", (code) => process.exit(code ?? 0));
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => child.kill(s));

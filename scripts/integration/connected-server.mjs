#!/usr/bin/env node
/** Local connected-test server: Next dev bound to an explicit loopback PostgreSQL
 * fixture via the existing Production/Sales test adapters. No Supabase, no hosted data.
 * Usage: node scripts/integration/connected-server.mjs <port> <loopback-db-url> <test-token> [production|sales]
 * Sales mode also binds the Sales adapter (its actor then wins for shared routes such as /api/share). */
import { spawn } from "node:child_process";
const [port, db, token, mode = "production"] = process.argv.slice(2);
if (!port || !token || !/^postgres:\/\/[^@]+@127\.0\.0\.1:\d+\/threadflo_[a-z0-9_]+$/.test(db || ""))
  throw Error("usage: <port> <postgres://user@127.0.0.1:port/threadflo_*> <token>");
const env = { ...process.env, NEXT_PUBLIC_SUPABASE_URL: "", NEXT_PUBLIC_SUPABASE_ANON_KEY: "", SUPABASE_SERVICE_ROLE_KEY: "",
  NEXT_PUBLIC_OPERATIONAL_BACKEND: "", SATVASEEKR_STRICT_ENV: "", SATVASEEKR_EXPECTED_DB_HINT: "",
  SATVASEEKR_APP_ENV: "development", NEXT_PUBLIC_SATVASEEKR_APP_ENV: "development", BRIDGE_USE_MEMORY: "1",
  THREADFLO_PRODUCTION_TEST_DATABASE_URL: db, THREADFLO_PRODUCTION_TEST_TOKEN: token,
  ...(mode === "sales" ? { THREADFLO_SALES_TEST_DATABASE_URL: db, THREADFLO_SALES_TEST_TOKEN: token } : {}),
  NEXT_DIST_DIR: `.next-connected-${port}`, LC_ALL: "en_US.UTF-8" };
spawn("npx", ["next", "dev", "-H", "127.0.0.1", "-p", port], { stdio: "inherit", env }).on("exit", c => process.exit(c ?? 0));

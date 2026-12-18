#!/usr/bin/env node
/** Next bound to a task-owned LOCAL Supabase stack (real Auth, PostgREST, Storage).
 * Usage: node scripts/integration/real-auth-server.mjs <port> <supabase-status.json> [dev|build|start]
 * Refuses any non-loopback API/database. No test adapters are bound. */
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
const [port, statusFile, mode = "dev"] = process.argv.slice(2);
if (!["dev", "build", "start"].includes(mode)) throw Error("Choose dev, build or start");
const status = JSON.parse(readFileSync(statusFile, "utf8"));
for (const u of [status.API_URL, status.DB_URL]) if (new URL(u).hostname !== "127.0.0.1") throw Error("loopback Supabase only");
const env = { ...process.env, NEXT_PUBLIC_SUPABASE_URL: status.API_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY: status.ANON_KEY,
  SUPABASE_SERVICE_ROLE_KEY: status.SERVICE_ROLE_KEY, SATVASEEKR_APP_ENV: "development", NEXT_PUBLIC_SATVASEEKR_APP_ENV: "development",
  NEXT_PUBLIC_OPERATIONAL_BACKEND: "supabase", SATVASEEKR_STRICT_ENV: "", SATVASEEKR_EXPECTED_DB_HINT: "",
  THREADFLO_PRODUCTION_TEST_DATABASE_URL: "", THREADFLO_SALES_TEST_DATABASE_URL: "", NEXT_DIST_DIR: `.next-realauth-${mode === "dev" ? "" : "prod-"}${port}`, LC_ALL: "en_US.UTF-8" };
const args = mode === "build" ? [] : ["-H", "127.0.0.1", "-p", port];
const next = spawn(process.execPath, [resolve("node_modules/next/dist/bin/next"), mode, ...args], { stdio: "inherit", env });
process.on("SIGTERM", () => next.kill("SIGTERM"));
next.on("exit", (code) => process.exit(code ?? 1));

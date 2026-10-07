#!/usr/bin/env node
/**
 * Local test mode: runs the app with no Supabase connection so you can sign in
 * with any email and an 8+ character password (development-only auth) and use
 * a browser-local workspace. Nothing is read from or written to staging.
 *
 * Usage: npm run dev:test   (then open http://localhost:3000)
 */
import { spawn } from "node:child_process";

const port = process.env.PORT || "3000";

// Shell env wins over .env.local in Next.js, so blanking these disables Supabase.
// Bridge is served on 127.0.0.1 (a separate origin from localhost) because
// Safari and some other browsers do not resolve print.localhost.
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
  BRIDGE_USE_MEMORY: "1",
  THREADFLO_BRIDGE_HOSTS: "127.0.0.1",
  NEXT_PUBLIC_THREADFLO_BRIDGE_URL: `http://127.0.0.1:${port}`,
  NEXT_PUBLIC_THREADFLO_APP_URL: `http://localhost:${port}`,
  NEXT_DIST_DIR: ".next-test",
};

console.log("\nThreadflo local test mode — no database connected.");
console.log(`  App:    http://localhost:${port}  (any email, any password of 8+ characters)`);
console.log(`  Bridge: http://127.0.0.1:${port}\n`);

const child = spawn("npx", ["next", "dev", "-p", port], { stdio: "inherit", env });
child.on("exit", (code) => process.exit(code ?? 0));

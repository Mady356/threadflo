import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { openState } from "./engineering-control-plane/local-state.mjs";

const environment = process.env;
const origin = environment.THREADFLO_ENGINEERING_ORIGIN ?? "";
const port = /^http:\/\/127\.0\.0\.1:(\d{1,5})$/.exec(origin)?.[1];
const checkOnly = process.argv.slice(2).join() === "--check";
if ((!checkOnly && process.argv.length > 2) || !port || Number(port) < 1 || Number(port) > 65535 ||
    environment.SATVASEEKR_APP_ENV !== "development" || environment.VERCEL || environment.VERCEL_ENV) {
  process.stderr.write("Use the founder workspace in development with THREADFLO_ENGINEERING_ORIGIN set to an HTTP loopback address.\n");
  process.exit(1);
}
const required = ["THREADFLO_ENGINEERING_STATE_DIR", "THREADFLO_OPERATOR_USER_IDS", "THREADFLO_ENGINEERING_FOUNDER_IDS",
  "NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY"];
const missing = required.filter(name => !environment[name]?.trim());
if (missing.length) {
  process.stderr.write("Set the required environment variables: " + missing.join(", ") + "\n");
  process.exit(1);
}
try {
  const { store } = openState(environment.THREADFLO_ENGINEERING_STATE_DIR);
  store.close();
} catch {
  process.stderr.write("The configured private ledger directory is unavailable. Check its ownership, permissions, and location.\n");
  process.exit(1);
}
process.stdout.write("Private ledger available. Sign in and open " + origin + "/internal/control-room/map\n");
if (checkOnly) process.exit(0);
const require = createRequire(import.meta.url);
const web = spawn(process.execPath, [require.resolve("next/dist/bin/next"), "dev", "--hostname", "127.0.0.1", "--port", port], {
  stdio: "inherit", env: environment,
});
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => web.kill(signal));
web.once("error", () => {
  process.stderr.write("The local workspace could not start.\n");
  process.exitCode = 1;
});
web.once("exit", (status, signal) => { process.exitCode = status ?? (signal ? 130 : 1); });

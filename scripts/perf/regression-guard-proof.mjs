/** Proves injected failures are visible, then leaves the guard clean. These are diagnostic checks, not production timings. */
import { spawnSync } from "node:child_process";

const guard = new URL("./regression-guard.mjs", import.meta.url);
const cases = [
  ["PERF_GUARD_MISSING_CATALOGUE", "1"],
  ["PERF_GUARD_BAD_STOCK", "1"],
  ["PERF_GUARD_BAD_PRICE", "1"],
  ["PERF_GUARD_FALSE_SAVE", "1"],
  ["PERF_GUARD_LOST_DRAFT", "1"],
  ["PERF_GUARD_DUP_REQUEST", "1"],
  ["PERF_GUARD_BIG_PAYLOAD", "1"],
  ["PERF_GUARD_EXTRA_QUERY", "1"],
];
for (const [key, value] of cases) {
  const run = spawnSync(process.execPath, [guard.pathname], { env: { ...process.env, [key]: value }, encoding: "utf8" });
  if (run.status === 0) {
    console.error(`FAIL ${key} was not detected`);
    process.exit(1);
  }
  console.log(`DETECTED ${key}`);
}
const slow = spawnSync(process.execPath, [guard.pathname], { env: { ...process.env, THREADFLO_PERF_GATE: "1", PERF_GUARD_SLOW_SEARCH: "1" }, encoding: "utf8" });
if (slow.status === 0) { console.error("FAIL slow search was not detected"); process.exit(1); }
console.log("DETECTED PERF_GUARD_SLOW_SEARCH");
const clean = spawnSync(process.execPath, [guard.pathname], { env: process.env, encoding: "utf8" });
if (clean.status !== 0) { console.error(clean.stderr || clean.stdout); process.exit(1); }
console.log("PASS injected failures were removed and the reporting guard is clean");

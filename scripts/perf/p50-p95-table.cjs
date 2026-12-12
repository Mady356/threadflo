/**
 * p50/p95 and API request counts for two mobile-shopkeeper-timings result files.
 * With 5 samples per cell, p95 is the slowest sample (nearest-rank).
 * Usage: node scripts/perf/p50-p95-table.cjs <before.json> <after.json>
 */
const fs = require("node:fs");
const [beforeFile, afterFile] = process.argv.slice(2);
const read = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
const before = read(beforeFile), after = read(afterFile);
const rank = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s[Math.max(0, Math.ceil(p * s.length) - 1)]; };
const sec = (ms) => (ms / 1000).toFixed(2) + " s";
const cell = (runs) => {
  const ms = runs.map((r) => r.ms), api = runs.map((r) => (r.api || []).length);
  return { p50: rank(ms, 0.5), p95: rank(ms, 0.95), n: ms.length, req: rank(api, 0.5) };
};
console.log(`Network: ${after.network}. CPU ${after.cpuSlowdown}x. p95 is nearest-rank.`);
console.log("| Journey | Visit | Before p50 / p95 | After p50 / p95 | p50 change | API requests before → after (median) | Samples |");
console.log("|---|---|---|---|---|---|---|");
for (const [journey, visits] of Object.entries(after.journeys)) {
  for (const visit of Object.keys(visits)) {
    const b = before.journeys[journey]?.[visit];
    const a = cell(visits[visit]);
    if (!b) { console.log(`| ${journey} | ${visit} | n/a | ${sec(a.p50)} / ${sec(a.p95)} | | ${a.req} | ${a.n} |`); continue; }
    const c = cell(b);
    console.log(`| ${journey} | ${visit} | ${sec(c.p50)} / ${sec(c.p95)} | ${sec(a.p50)} / ${sec(a.p95)} | ${Math.round(((a.p50 - c.p50) / c.p50) * 100)}% | ${c.req} → ${a.req} | ${c.n} / ${a.n} |`);
  }
}

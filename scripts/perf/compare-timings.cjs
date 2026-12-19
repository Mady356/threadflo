/** Markdown table of before/after medians. Usage: node compare-timings.cjs <before.json> <after.json> */
const [beforeFile, afterFile] = process.argv.slice(2);
const before = require(require("node:path").resolve(beforeFile));
const after = require(require("node:path").resolve(afterFile));
const s = (ms) => (ms / 1000).toFixed(2) + " s";
const steps = (marks) => {
  const keys = Object.keys(marks);
  return keys.map((k, i) => `${k} ${s(marks[k] - (i ? marks[keys[i - 1]] : 0))}`).join(", ");
};
console.log(`Network: ${after.network}. CPU ${after.cpuSlowdown}x. Samples per cell: ${after.runs}.`);
console.log("| Journey | Visit | Before median (min–max) | After median (min–max) | Change |");
console.log("|---|---|---|---|---|");
for (const [journey, v] of Object.entries(after.summary)) {
  for (const phase of ["cold", "repeat"]) {
    const b = before.summary[journey]?.[phase], a = v[phase];
    if (!b) continue;
    const change = Math.round(((a.medianMs - b.medianMs) / b.medianMs) * 100);
    console.log(`| ${journey} | ${phase} | ${s(b.medianMs)} (${s(b.minMs)}–${s(b.maxMs)}) | ${s(a.medianMs)} (${s(a.minMs)}–${s(a.maxMs)}) | ${change > 0 ? "+" : ""}${change}% |`);
  }
}
console.log("\nStep medians (time since previous step):");
for (const [journey, v] of Object.entries(after.summary))
  for (const phase of ["cold", "repeat"])
    if (before.summary[journey]) console.log(`- ${journey} ${phase}: before ${steps(before.summary[journey][phase].medianMarks)}; after ${steps(v[phase].medianMarks)}`);

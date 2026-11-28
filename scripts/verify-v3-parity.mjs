import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = fileURLToPath(new URL("../docs/implementation/2026-11-27-v3/parity/", import.meta.url));
const read = async name => JSON.parse(await readFile(path.join(root, name), "utf8"));
const { states, summary } = await read("state-registry.json");
const inventory = new Map((await read("figma-inventory.json")).map(frame => [frame.node, frame]));
const stages = ["PASS", "PARTIAL", "FAIL", "BLOCKED"];
const counts = {};
const seen = new Set();
const rows = [];
let images = 0;

async function verifyImage(file, hash) {
  assert.match(file, /^(actual|reference)\/[\w-]+\.png$/);
  const bytes = await readFile(path.join(root, file));
  assert.equal(bytes.readUInt32BE(0), 0x89504e47, file);
  assert.equal(createHash("sha256").update(bytes).digest("hex"), hash, file);
  return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
}

for (const state of states) {
  const frame = inventory.get(state.node);
  assert(frame && !seen.has(state.node), state.node);
  seen.add(state.node);
  assert.equal(frame.state, state.state);
  assert.equal(frame.module, state.module);
  assert(stages.includes(state.status));
  assert.deepEqual(await verifyImage(state.reference, state.referenceSha256), [frame.width, frame.height]);
  for (const evidence of state.actual) {
    await verifyImage(evidence.file, evidence.sha256);
    images++;
  }
  if (state.baselineEvidence) {
    assert.match(state.baselineEvidence.commit, /^[0-9a-f]{8,40}$/);
    assert(stages.includes(state.baselineEvidence.status));
    for (const earlier of state.baselineEvidence.actual) await verifyImage(earlier.file, earlier.sha256);
  }
  if (state.status !== "BLOCKED") assert(state.actual.length > 0, state.node);
  const countsForModule = counts[state.module] ||= {};
  countsForModule[state.status] = (countsForModule[state.status] || 0) + 1;
  if (!rows.length || state.module !== rows.at(-1).module || state.family !== rows.at(-1).family) {
    rows.push({ module: state.module, family: state.family, body: [] });
  }
  const escape = value => value.replaceAll("|", "\\|").replaceAll("\n", " ");
  const actual = state.actual.map(a => `[${a.source === "Authenticated local Supabase" ? "Authenticated" : a.source.startsWith("Desktop") ? "Desktop fixture" : a.source.startsWith("Connected PostgreSQL") ? "Connected database" : "HTTP fixture"}](${a.file})`).join(" · ");
  rows.at(-1).body.push(`| [${escape(state.state)}](${state.figma}) | ${state.status} | [Design](${state.reference}) | ${actual || "—"} | ${escape(state.discrepancy)} |`);
}
assert.equal(inventory.size, 595);
assert.equal(seen.size, inventory.size);
assert.deepEqual(counts, summary);
const index = [
  "# Threadflo V3 state registry", "",
  "Each row links to the approved Figma state, its exported image, and the available application captures. The machine-readable registry includes screenshot hashes, capture provenance, source routes and test suites. The verification report lists functional checks and known backend limitations.", "",
  "[Verification report](verification.md) · [Machine-readable registry](state-registry.json) · [Native frame inventory](figma-inventory.json)", "",
  "| Module | States | PASS | PARTIAL | FAIL | BLOCKED |", "| --- | ---: | ---: | ---: | ---: | ---: |",
];
for (const [module, values] of Object.entries(counts)) {
  index.push(`| ${module} | ${Object.values(values).reduce((a,b) => a+b, 0)} | ${stages.map(key => values[key] || 0).join(" | ")} |`);
}
index.push("", "PASS requires a reviewed visual and functional match. PARTIAL indicates relevant rendered evidence with outstanding checks or discrepancies. FAIL identifies an observed mismatch in layout or behavior. BLOCKED identifies an exact state that still lacks verified evidence.", "");
let module = "";
for (const group of rows) {
  if (module !== group.module) {
    module = group.module;
    index.push(`## ${module}`, "");
  }
  index.push(`### ${group.family}`, "", "| State | Verdict | Reference | Actual | Review |", "| --- | --- | --- | --- | --- |", ...group.body, "");
}
const markdown = index.join("\n");
if (process.argv.includes("--write-index")) await writeFile(path.join(root, "README.md"), markdown);
else assert.equal(await readFile(path.join(root, "README.md"), "utf8"), markdown);
console.log(`Verified ${seen.size} native frames, ${images} rendered images, status totals and the Markdown registry.`);

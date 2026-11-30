import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { access, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = fileURLToPath(new URL("../docs/implementation/2026-11-27-v3/parity/", import.meta.url));
const repo = fileURLToPath(new URL("../", import.meta.url));
const read = async name => JSON.parse(await readFile(path.join(root, name), "utf8"));
const { states, summary, families } = await read("state-registry.json");
const inventory = new Map((await read("figma-inventory.json")).map(frame => [frame.node, frame]));
const results = new Map((await read("functional-results.json")).map(run => [run.suite, run.result]));
const visual = ["PASS", "PARTIAL", "FAIL", "BLOCKED"];
const functionality = ["VERIFIED", "PARTIAL", "FAIL", "BLOCKED"];
const readiness = ["UNASSESSED", "UNVERIFIED", "BLOCKED", "READY"];
const familyByName = new Map(families.map(family => [family.family, family]));
const byNode = new Map(states.map(state => [state.node, state]));
const counts = {};
let images = 0;
assert.equal(inventory.size, 595);
assert.equal(byNode.size, inventory.size);
assert.equal(states.length, inventory.size);
assert.equal(familyByName.size, 34);
assert.equal(families.length, familyByName.size);

async function verifyImage(file, hash) {
  assert.match(file, /^(actual|reference)\/[\w-]+\.png$/);
  const bytes = await readFile(path.join(root, file));
  assert.equal(bytes.readUInt32BE(0), 0x89504e47, file);
  assert.equal(createHash("sha256").update(bytes).digest("hex"), hash, file);
  return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
}

for (const state of states) {
  const frame = inventory.get(state.node);
  assert(frame, state.node);
  assert.equal(frame.state, state.state);
  assert.equal(frame.module, state.module);
  assert.equal(familyByName.get(state.family)?.module, state.module);
  assert(visual.includes(state.status) && state.visualReview, state.node);
  assert(functionality.includes(state.functionalStatus), state.node);
  assert(readiness.includes(state.productionReadiness), state.node);
  if (state.productionReadiness === "READY") assert(state.releaseEvidence, state.node);
  if (["UNVERIFIED", "BLOCKED"].includes(state.productionReadiness)) assert(state.dependency, state.node);
  if (state.functionalStatus === "VERIFIED") {
    assert(state.test && state.functionalReview, state.node);
    assert.equal(results.get(state.test), "PASS", state.test);
  }
  if (state.functionalEvidence) {
    const { script, corroboratingSuite } = state.functionalEvidence;
    assert.match(script, /^(scripts|bridge-desktop\/tests)\/[\w/.-]+\.(ts|cjs|mjs)$/);
    assert(!script.includes(".."), script);
    await access(path.join(repo, script));
    if (corroboratingSuite) assert.equal(results.get(corroboratingSuite), "PASS", corroboratingSuite);
  }
  assert.deepEqual(await verifyImage(state.reference, state.referenceSha256), [frame.width, frame.height]);
  for (const evidence of state.actual) {
    await verifyImage(evidence.file, evidence.sha256);
    images++;
  }
  for (const older of state.checkpointEvidence || []) await verifyImage(older.file, older.sha256);
  if (state.baselineEvidence) {
    assert.match(state.baselineEvidence.commit, /^[0-9a-f]{8,40}$/);
    assert(visual.includes(state.baselineEvidence.status));
    for (const earlier of state.baselineEvidence.actual) await verifyImage(earlier.file, earlier.sha256);
  }
  if (state.status !== "BLOCKED") assert(state.actual.length > 0, state.node);
  const module = counts[state.module] ||= {};
  module[state.status] = (module[state.status] || 0) + 1;
}
assert.deepEqual(counts, summary);
const escape = value => value.replaceAll("|", "\\|").replaceAll("\n", " ");
const link = (label, url) => "[" + escape(label) + "](" + url + ")";
const tally = (rows, key, order) => order.map(value => {
  const count = rows.filter(row => row[key] === value).length;
  return count ? count + " " + value : "";
}).filter(Boolean).join(", ");
function evidenceLabel(evidence) {
  if (evidence.source === "Authenticated local Supabase") return "Authenticated";
  if (evidence.source === "Authenticated local owner with simulated Zoho HTTP responses") return "Signed-in owner · provider fixture";
  if (evidence.source === "Desktop component with simulated Zoho model") return "Offline component";
  if (evidence.source.startsWith("Desktop")) return "Desktop fixture";
  if (evidence.source.startsWith("Connected PostgreSQL")) return "Connected database";
  return "HTTP fixture";
}
const actual = s => s.actual.map(a => link(evidenceLabel(a), a.file)).join(" · ");
const index = [
  "# Threadflo V3 acceptance by screen family", "",
  "The 34 families cover all 595 approved frames. Each state has three independent verdicts. The links pair the Figma export with its rendered application evidence. The JSON records the capture route, suite, observation and file hash.", "",
  "[Verification report](verification.md) · [Current regression results](capability-regressions.json) · [29 November checkpoint](remaining-state-regressions.json) · [Earlier consolidated run](final-regressions.json) · [Recorded test results](functional-results.json) · [Machine-readable registry](state-registry.json) · [Figma inventory](figma-inventory.json)", "",
  "**Visual parity.** PASS records a reviewed match in layout, typography, controls and the displayed variant. PARTIAL leaves a visual question or discrepancy open. FAIL identifies a demonstrated wrong surface or significant mismatch. BLOCKED identifies a missing comparison. Sample identities, record counts, real product imagery and the native status bar are excluded from visual scoring.", "",
  "**Functional verification.** VERIFIED names the tested behavior and its passing suite. PARTIAL has family-level or fixture coverage with individual behavior still open. BLOCKED lacks verification for the flow. Simulated adapters can verify desktop interactions.", "",
  "**Production readiness.** UNASSESSED means release acceptance is outstanding. UNVERIFIED names an external dependency. BLOCKED names a known missing capability. Visual acceptance carries no release approval.", "",
  "| Screen family | States | Visual | Functional | Production readiness |",
  "| --- | ---: | --- | --- | --- |",
];
const details = [];
let acceptedFamilies = 0;
for (const [i, f] of families.entries()) {
  const rows = states.filter(s => s.family === f.family);
  assert(rows.length && f.review && f.implementation.length && f.tests.length, f.family);
  for (const owner of f.implementation) {
    assert.match(owner, /^components\/[\w/.-]+\.tsx$/);
    await access(path.join(repo, owner));
  }
  for (const suite of f.tests) assert(results.has(suite), suite);
  for (const node of f.representatives) assert.equal(byNode.get(node)?.family, f.family);
  if (rows.every(s => s.status === "PASS")) acceptedFamilies++;
  const anchor = "family-" + (i + 1);
  index.push("| " + [link(f.module + " · " + f.family, "#" + anchor), rows.length, tally(rows, "status", visual), tally(rows, "functionalStatus", functionality), tally(rows, "productionReadiness", readiness)].join(" | ") + " |");
  details.push('<a id="' + anchor + '"></a>', "", "## " + f.module + " · " + f.family, "", f.review, "");
  if (f.remaining) details.push("**Open visual work.** " + f.remaining, "");
  details.push("**Shared implementation.** " + f.implementation.map(file => link(path.basename(file), "../../../../" + file)).join(", "), "",
    "**Family regressions.** " + f.tests.map(escape).join(", ") + ". " + link("Results", "functional-results.json"), "",
    "**Representative comparisons.** " + f.representatives.map(node => {
      const s = byNode.get(node);
      return link(node, s.reference) + (s.actual.length ? " / " + actual(s) : " / missing capture");
    }).join(" · "), "",
    "| State | Visual | Functional | Readiness | Design and actual | Visual review |", "| --- | --- | --- | --- | --- | --- |");
  for (const s of rows) {
    details.push("| " + [link(s.state, s.figma), s.status, s.functionalStatus + (s.test ? " · " + escape(s.functionalReview) : ""), s.productionReadiness + (s.dependency ? " · " + escape(s.dependency) : ""), [link("Figma", s.reference), actual(s)].filter(Boolean).join(" · "), escape(s.visualReview)].join(" | ") + " |");
  }
  details.push("");
}
index.splice(2, 0, "**" + acceptedFamilies + " of " + families.length + " families have a visual PASS for every variant.** The " + states.length + " states record " + tally(states, "functionalStatus", functionality) + " for functionality. Production readiness records " + tally(states, "productionReadiness", readiness) + ".", "");
const markdown = index.concat("", details).join("\n");
if (process.argv.includes("--write-index")) await writeFile(path.join(root, "README.md"), markdown);
else assert.equal(await readFile(path.join(root, "README.md"), "utf8"), markdown);
console.log("Verified " + families.length + " families, " + states.length + " native frames, " + images + " rendered images, three verdicts per state and the Markdown index.");

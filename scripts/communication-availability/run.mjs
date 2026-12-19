import assert from "node:assert/strict";
import { access, mkdir, readFile } from "node:fs/promises";
import { assess, exactReply } from "./candidate.mjs";
import { localPredictor } from "./local-model.mjs";
import { assessReferent } from "./referent.mjs";

const [split = "development", cache, mode = "hybrid"] = process.argv.slice(2);
assert.ok(["development", "holdout", "fresh-pairs", "review"].includes(split) && cache && ["hybrid", "model", "referent"].includes(mode),
  "Usage: node scripts/communication-availability/run.mjs development|holdout|fresh-pairs|review CACHE_DIR [hybrid|model|referent]");
// The blinded review set stays unread by any model until independent human labels are committed.
if (split === "review") await access("scripts/fixtures/communication-availability/review/labels.json");
const corpus = await readFile("scripts/fixtures/communication-availability/" + (split === "review" ? "review/cases" : split) + ".jsonl", "utf8");
await mkdir(cache, { recursive: true });
const examples = corpus.trim().split("\n").map(line => JSON.parse(line));
for (const example of examples) {
  const question = example.question ?? "Do you have the " + example.item + "?";
  const start = performance.now();
  const trace = { cached: false, usage: null };
  const predict = localPredictor(cache, example.reply, trace);
  const read = mode === "referent" ? assessReferent : assess;
  const result = await read({ question, reply: example.reply, linked: true }, predict, { routeExact: mode !== "model" });
  console.log(JSON.stringify({ id: example.id, actual: result.status, expected: example.expected, via: result.via,
    evidence: result.evidence, refersTo: result.refersTo, fastPath: exactReply(example.reply), ...trace, ms: Math.round(performance.now() - start) }));
}

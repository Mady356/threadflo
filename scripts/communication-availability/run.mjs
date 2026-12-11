import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { assess, exactReply } from "./candidate.mjs";
import { localPredictor } from "./local-model.mjs";

const [split = "development", cache, mode = "hybrid"] = process.argv.slice(2);
assert.ok(["development", "holdout"].includes(split) && cache && ["hybrid", "model"].includes(mode),
  "Usage: node scripts/communication-availability/run.mjs development|holdout CACHE_DIR [hybrid|model]");
const corpus = await readFile("scripts/fixtures/communication-availability/" + split + ".jsonl", "utf8");
await mkdir(cache, { recursive: true });
const examples = corpus.trim().split("\n").map(line => JSON.parse(line));
for (const example of examples) {
  const question = "Do you have the " + example.item + "?";
  const start = performance.now();
  const trace = { cached: false, usage: null };
  const predict = localPredictor(cache, example.reply, trace);
  const result = await assess({ question, reply: example.reply, linked: true }, predict, { routeExact: mode === "hybrid" });
  console.log(JSON.stringify({ id: example.id, actual: result.status, expected: example.expected, via: result.via,
    evidence: result.evidence, fastPath: exactReply(example.reply), ...trace, ms: Math.round(performance.now() - start) }));
}

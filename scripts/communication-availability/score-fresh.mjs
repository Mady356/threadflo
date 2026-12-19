/** node scripts/communication-availability/score-fresh.mjs EXISTING.jsonl CANDIDATE.jsonl */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const lines = f => readFileSync(f, "utf8").trim().split("\n").map(l => JSON.parse(l));
const cases = lines("scripts/fixtures/communication-availability/fresh-pairs.jsonl");
const versions = { existing: process.argv[2], candidate: process.argv[3] };
assert.ok(versions.existing && versions.candidate, "Give the existing and candidate result files");

export function judge(c, r) {
  assert.equal(r.expected, c.expected, c.id);
  const evidenceOk = r.evidence != null && c.support.some(s => r.evidence.includes(s));
  return {
    correct: r.actual === c.expected, evidenceOk,
    genuineStockout: c.expected === "unavailable" && r.actual === "unavailable",
    falseStockout: c.expected !== "unavailable" && r.actual === "unavailable",
    availableFound: c.expected === "available" && r.actual === "available",
    prematureClosure: c.expected === "unconfirmed" && r.actual !== "unconfirmed",
    clearLeftOpen: c.expected !== "unconfirmed" && r.actual === "unconfirmed",
  };
}

const out = {};
for (const [name, file] of Object.entries(versions)) {
  const rows = lines(file); assert.equal(rows.length, cases.length);
  const by = new Map(rows.map(r => [r.id, r]));
  const j = cases.map(c => ({ c, r: by.get(c.id), ...judge(c, by.get(c.id)) }));
  const n = k => j.filter(x => x[k]).length;
  const pairs = [...new Set(cases.map(c => c.pair))].filter(p => j.filter(x => x.c.pair === p).every(x => x.correct && x.evidenceOk));
  const fresh = rows.filter(r => r.via === "model" && !r.cached);
  out[name] = { j, summary: {
    correct: n("correct"), correctWithValidEvidence: j.filter(x => x.correct && x.evidenceOk).length,
    genuineStockouts: n("genuineStockout") + "/" + cases.filter(c => c.expected === "unavailable").length,
    falseStockouts: n("falseStockout"), availableFound: n("availableFound") + "/" + cases.filter(c => c.expected === "available").length,
    prematureClosures: n("prematureClosure") + "/" + cases.filter(c => c.expected === "unconfirmed").length, clearLeftUnconfirmed: n("clearLeftOpen"),
    pairsEntirelyRight: pairs.join(" ") || "none",
    freshCalls: fresh.length, cacheHits: rows.filter(r => r.cached).length, exactRule: rows.filter(r => r.via === "rule").length,
    promptTokens: fresh.reduce((s, r) => s + r.usage.prompt_tokens, 0), outputTokens: fresh.reduce((s, r) => s + r.usage.completion_tokens, 0),
    medianMs: fresh.map(r => r.ms).sort((a, b) => a - b)[Math.floor(fresh.length / 2)] ?? 0, totalMs: fresh.reduce((s, r) => s + r.ms, 0),
  } };
}
console.log(JSON.stringify({ existing: out.existing.summary, candidate: out.candidate.summary }, null, 2));
const show = r => r.actual + (r.refersTo ? " (" + r.refersTo + ")" : "") + " · " + JSON.stringify(r.evidence);
for (const [i, e] of out.existing.j.entries()) {
  const k = out.candidate.j[i];
  const label = e.correct && e.evidenceOk && !(k.correct && k.evidenceOk) ? "REGRESSION" : !(e.correct && e.evidenceOk) && k.correct && k.evidenceOk ? "fixed" : !(e.correct && e.evidenceOk) ? "both wrong" : null;
  if (label) console.log([label, e.c.id, e.c.question, e.c.reply, "expected " + e.c.expected, "existing " + show(e.r), "candidate " + show(k.r)].join(" | "));
}

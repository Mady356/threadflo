/** node scripts/communication-availability/score-review.mjs LABELS.json BASELINE.jsonl CANDIDATE.jsonl */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const DIR = "scripts/fixtures/communication-availability/review/";
const jsonl = f => readFileSync(f, "utf8").trim().split("\n").map(l => JSON.parse(l));

/** Human labels only: they must match the frozen cases and come from a named, independent reviewer. */
export function checkLabels(labels, casesRaw) {
  const cases = casesRaw.trim().split("\n").map(l => JSON.parse(l));
  assert.equal(labels.cases_sha256, createHash("sha256").update(casesRaw).digest("hex"), "Labels are for a different case file");
  assert.ok(labels.reviewer?.trim(), "Reviewer name missing");
  assert.equal(labels.independent, true, "Reviewer did not confirm independence");
  assert.deepEqual(labels.labels.map(l => l.id), cases.map(c => c.id), "Labels must cover every case in order");
  for (const l of labels.labels) assert.ok(["available", "unavailable", "unconfirmed", ""].includes(l.status), l.id);
  return cases;
}

const norm = s => s.toLowerCase().replace(/[.!?,;]+$/u, "").trim();
export const evidenceRight = (excerpt, support) => !!excerpt && !!support && (norm(excerpt).includes(norm(support)) || norm(support).includes(norm(excerpt)));

export function judge(label, r) {
  const scored = label.status !== "";
  const right = scored && r.actual === label.status;
  return { scored, right, rightWithEvidence: right && evidenceRight(r.evidence, label.support),
    genuineStockout: label.status === "unavailable" && r.actual === "unavailable",
    falseStockout: scored && label.status !== "unavailable" && r.actual === "unavailable",
    falseAvailable: scored && label.status !== "available" && r.actual === "available",
    clearLeftOpen: (label.status === "available" || label.status === "unavailable") && r.actual === "unconfirmed" };
}

export function summarize(labels, pairKey, rows) {
  const by = new Map(rows.map(r => [r.id, r]));
  const j = labels.map(l => ({ l, r: by.get(l.id), ...judge(l, by.get(l.id)) }));
  const n = k => j.filter(x => x[k]).length;
  const pairs = [...new Set(pairKey.map(p => p.pair))].filter(p => pairKey.filter(k => k.pair === p).every(k => j.find(x => x.l.id === k.id).rightWithEvidence));
  const model = rows.filter(r => r.via === "model" && !r.cached).map(r => r.ms).sort((a, b) => a - b);
  return { j, summary: { scored: n("scored"), right: n("right"), rightWithEvidence: n("rightWithEvidence"),
    genuineStockouts: n("genuineStockout") + "/" + labels.filter(l => l.status === "unavailable").length,
    falseStockouts: n("falseStockout"), falseAvailabilityClaims: n("falseAvailable"), clearAnswersLeftOpen: n("clearLeftOpen"),
    pairsDecisionsAndEvidenceRight: pairs.length + "/12", modelCalls: model.length, cacheHits: rows.filter(r => r.cached).length,
    exactRule: rows.filter(r => r.via === "rule").length, medianModelMs: model[Math.floor(model.length / 2)] ?? null } };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [labelsFile, baseFile, candFile] = process.argv.slice(2);
  assert.ok(labelsFile && baseFile && candFile, "Usage: score-review.mjs LABELS.json BASELINE.jsonl CANDIDATE.jsonl");
  const labels = JSON.parse(readFileSync(labelsFile, "utf8"));
  const cases = checkLabels(labels, readFileSync(DIR + "cases.jsonl", "utf8"));
  const pairKey = jsonl(DIR + "pair-key.jsonl");
  const base = summarize(labels.labels, pairKey, jsonl(baseFile)), cand = summarize(labels.labels, pairKey, jsonl(candFile));
  console.log(JSON.stringify({ reviewer: labels.reviewer, bilingual: labels.bilingual, baseline: base.summary, candidate: cand.summary }, null, 2));
  const show = r => r.actual + " · " + JSON.stringify(r.evidence);
  for (const [i, c] of cases.entries()) {
    const l = labels.labels[i], b = base.j[i], k = cand.j[i];
    const tag = b.rightWithEvidence && !k.rightWithEvidence ? "REGRESSION" : !b.rightWithEvidence && k.rightWithEvidence ? "fixed" : null;
    if (tag || l.ambiguous || !b.scored) console.log([tag ?? "", l.ambiguous ? "AMBIGUOUS" : "", b.scored ? "" : "UNSCORED", c.id,
      "Q: " + c.question, "A: " + c.reply, "label " + (l.status || "none") + " · " + JSON.stringify(l.support) + (l.note ? " · " + l.note : ""),
      "baseline " + show(b.r), "candidate " + show(k.r)].filter(Boolean).join(" | "));
  }
}

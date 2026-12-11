#!/usr/bin/env node
/**
 * Score a signal-versus-noise triage against the labelled Monid set.
 * No provider calls, no credentials, no database.
 *
 *   node scripts/external-intelligence-signal-eval.mjs                 # score the reference triage
 *   node scripts/external-intelligence-signal-eval.mjs --predictions p.json
 *        p.json: { "<row id>": "support" | "needs_more_evidence" | "discard", ... }
 *   --fixture <path>      another labelled set with the same schema
 *   --min-accuracy 0.85   fail below this accuracy (default 0.85)
 *   --json                machine-readable report
 *
 * Exit 1 on any critical error (a discard item predicted as support), a missing
 * prediction, a wrong retrieval status, or accuracy below the threshold.
 */
import { readFileSync } from "node:fs";
import { LABELS, retrievalStatus, triage } from "../lib/intelligence/external-research/signal-triage.mjs";

const DEFAULT_FIXTURE = new URL("../fixtures/external-intelligence-eval/monid-signal-eval.json", import.meta.url);

export function loadFixture(path = DEFAULT_FIXTURE) {
  const f = JSON.parse(readFileSync(path, "utf8"));
  if (f.schema !== "threadflo.external-intelligence.signal-eval/v1") throw new Error(`Unexpected schema ${f.schema}`);
  for (const [id, l] of Object.entries(f.labels)) if (!LABELS.includes(l.label)) throw new Error(`${id}: unknown label ${l.label}`);
  return f;
}

/** Reference predictions from the baseline triage. */
export function referencePredictions(fixture) {
  const decisions = triage(fixture.runs.map((r) => r.result), { collectedAt: fixture.collected_at, windowMonths: fixture.policy?.window_months });
  return { predictions: Object.fromEntries(decisions.map((d) => [d.id, d.label])), reasons: Object.fromEntries(decisions.map((d) => [d.id, d.reason])) };
}

export function score(fixture, predictions, { reasons = {}, minAccuracy = 0.85 } = {}) {
  const ids = Object.keys(fixture.labels);
  const matrix = Object.fromEntries(LABELS.map((g) => [g, Object.fromEntries([...LABELS, "missing"].map((p) => [p, 0]))]));
  const rows = [];
  for (const id of ids) {
    const gold = fixture.labels[id];
    const got = LABELS.includes(predictions[id]) ? predictions[id] : "missing";
    matrix[gold.label][got]++;
    const severity = got === gold.label ? null : got === "missing" ? "missing" : gold.label === "discard" && got === "support" ? "critical" : gold.label === "support" && got === "discard" ? "major" : "minor";
    rows.push({ id, gold: gold.label, gold_reason: gold.reason, predicted: got, predicted_reason: reasons[id] ?? null, severity });
  }
  const unexpected = Object.keys(predictions).filter((id) => !fixture.labels[id]);
  const perLabel = Object.fromEntries(LABELS.map((l) => {
    const tp = matrix[l][l];
    const predicted = LABELS.reduce((n, g) => n + matrix[g][l], 0);
    const actual = Object.values(matrix[l]).reduce((a, b) => a + b, 0);
    return [l, { precision: predicted ? tp / predicted : null, recall: actual ? tp / actual : null, support: actual }];
  }));
  const correct = rows.filter((r) => !r.severity).length;
  const retrievals = fixture.runs.map((r) => ({ id: r.id, expected: r.expected_status, got: retrievalStatus(r.result) }));
  const count = (s) => rows.filter((r) => r.severity === s).length;
  const accuracy = correct / ids.length;
  const failures = [];
  if (count("critical")) failures.push(`${count("critical")} critical (noise counted as signal)`);
  if (count("missing")) failures.push(`${count("missing")} rows without a prediction`);
  if (retrievals.some((r) => r.expected !== r.got)) failures.push("retrieval status mismatch");
  if (accuracy < minAccuracy) failures.push(`accuracy ${accuracy.toFixed(2)} below ${minAccuracy}`);
  return { items: ids.length, correct, accuracy, perLabel, matrix, errors: { critical: count("critical"), major: count("major"), minor: count("minor"), missing: count("missing") }, rows, unexpected, retrievals, pass: failures.length === 0, failures };
}

function format(report) {
  const pct = (x) => (x == null ? "  n/a" : `${(x * 100).toFixed(0).padStart(4)}%`);
  const lines = [`Signal vs noise: ${report.correct}/${report.items} correct (${(report.accuracy * 100).toFixed(1)}%)`, ""];
  lines.push("label                 precision  recall  n");
  for (const [l, m] of Object.entries(report.perLabel)) lines.push(`${l.padEnd(22)}${pct(m.precision)}     ${pct(m.recall)}  ${m.support}`);
  lines.push("", "gold \\ predicted      support  needs_more  discard  missing");
  for (const [g, row] of Object.entries(report.matrix)) lines.push(`${g.padEnd(22)}${String(row.support).padStart(7)}${String(row.needs_more_evidence).padStart(12)}${String(row.discard).padStart(9)}${String(row.missing).padStart(9)}`);
  lines.push("", `errors: critical ${report.errors.critical}, major ${report.errors.major}, minor ${report.errors.minor}, missing ${report.errors.missing}`);
  for (const r of report.rows.filter((x) => x.severity)) lines.push(`  ${r.severity.padEnd(8)} ${r.id}: expected ${r.gold} (${r.gold_reason}), got ${r.predicted}${r.predicted_reason ? ` (${r.predicted_reason})` : ""}`);
  lines.push("", "retrievals: " + report.retrievals.map((r) => `${r.id}=${r.got}${r.got === r.expected ? "" : ` (expected ${r.expected})`}`).join(", "));
  if (report.unexpected.length) lines.push(`ignored predictions for unknown ids: ${report.unexpected.join(", ")}`);
  lines.push("", report.pass ? "PASS" : `FAIL: ${report.failures.join("; ")}`);
  return lines.join("\n");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const opt = (name) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const fixture = loadFixture(opt("--fixture") ?? DEFAULT_FIXTURE);
  const supplied = opt("--predictions");
  const ref = supplied ? { predictions: JSON.parse(readFileSync(supplied, "utf8")), reasons: {} } : referencePredictions(fixture);
  const report = score(fixture, ref.predictions, { reasons: ref.reasons, minAccuracy: Number(opt("--min-accuracy") ?? 0.85) });
  console.log(args.includes("--json") ? JSON.stringify(report, null, 2) : format(report));
  if (!report.pass) process.exitCode = 1;
}

/**
 * V4 evaluation CLI.
 *
 *   npx tsx scripts/competitor-eval-v4.ts sheet <run.json> <out-sheet.json>
 *       Blind sheet for an evaluator (no pipeline verdicts, shuffled).
 *   npx tsx scripts/competitor-eval-v4.ts score <run.json> <labels-A.json> [labels-B.json]
 *       Precision, pooled recall, false positives and rejection accuracy per
 *       evaluator, agreement between two evaluators, and extraction checks.
 *
 * Label files: [{ anchor, id, label: "yes" | "borderline" | "no", reason }].
 * They record who labelled them in a sibling "evaluator" field; AI evaluator
 * labels are never reported as human ground truth.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { agreement, blindSheet, scoreRun, type EvalRun, type Label } from "@/lib/intelligence/competitor/evaluate";

const [cmd, runPath, ...rest] = process.argv.slice(2);
const run = JSON.parse(readFileSync(runPath, "utf8")) as EvalRun;
const load = (p: string) => {
  const j = JSON.parse(readFileSync(p, "utf8"));
  return { evaluator: (j.evaluator as string) ?? p, labels: (j.labels ?? j) as Label[] };
};

if (cmd === "sheet") {
  writeFileSync(rest[0], JSON.stringify(blindSheet(run), null, 1) + "\n");
  console.log(`wrote ${rest[0]}`);
} else if (cmd === "score") {
  const sets = rest.map(load);
  const ok = run.records.filter((r) => !r.error);
  const ext = ok.flatMap((r) => r.extraction);
  const compared = ext.filter((e) => e.agree !== null);
  const flags: Record<string, number> = {};
  for (const e of ext) for (const f of e.flags) flags[f] = (flags[f] ?? 0) + 1;
  const cats = new Set(ok.map((r) => r.anchor.category));
  const sum = (f: (r: EvalRun["records"][number]) => number) => ok.reduce((s, r) => s + f(r), 0);
  const out = {
    anchors: run.records.length,
    failed: run.records.filter((r) => r.error).map((r) => ({ anchor: r.anchor.id, error: r.error })),
    categories: [...cats].sort(),
    with_two_or_more_competitors: ok.filter((r) => r.metrics.competitors >= 2).length,
    competitors: sum((r) => r.metrics.competitors),
    seconds_mean: Math.round((sum((r) => r.metrics.seconds) / ok.length) * 10) / 10,
    requests: sum((r) => r.metrics.requests),
    escalated_anchor_attributes: sum((r) => r.anchor.escalated.length),
    review_items_mean: Math.round((sum((r) => r.review_items) / ok.length) * 10) / 10,
    extraction: { listings: ext.length, price_sources_compared: compared.length, price_sources_agree: compared.filter((e) => e.agree).length, flags },
    evaluators: sets.map((s) => ({ evaluator: s.evaluator, ...scoreRun(run, s.labels) })),
    agreement: sets.length === 2 ? agreement(sets[0].labels, sets[1].labels) : null,
  };
  console.log(JSON.stringify(out, null, 1));
} else {
  console.error("usage: sheet|score");
  process.exit(1);
}

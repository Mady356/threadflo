// Human-readable diff. A disclosed case set can be tuned against, so its score
// is a regression signal only: output never calls it accuracy or readiness.
import type { EvaluationDiff } from "./diff";
import type { CaseSetVisibility } from "./registry";

const FORBIDDEN_FOR_DISCLOSED = /\b(accura\w*|readiness|ready)\b/i;

export function labelPolicyViolations(
  text: string,
  caseSet: CaseSetVisibility,
): string[] {
  if (caseSet !== "disclosed") return [];
  return text.split("\n").filter((line) => FORBIDDEN_FOR_DISCLOSED.test(line));
}

/** Data (ids, adapter paths) must not smuggle the forbidden labels in either. */
const neutral = (value: string) =>
  value.replace(
    new RegExp(FORBIDDEN_FOR_DISCLOSED.source, "gi"),
    "[term withheld]",
  );

const pct = (passed: number, cases: number) =>
  cases ? `${Math.round((passed / cases) * 100)}%` : "–";

export function renderDiff(diff: EvaluationDiff): string {
  const lines: string[] = [];
  lines.push(
    `${neutral(diff.evaluationId)} · adapter ${neutral(diff.adapter)} · ${diff.caseSet} cases`,
  );
  lines.push(
    `Current ${diff.scoreLabel}: ${diff.current.passed}/${diff.current.cases} (${pct(diff.current.passed, diff.current.cases)})`,
  );
  if (diff.baseline)
    lines.push(
      `Baseline ${diff.scoreLabel}: ${diff.baseline.passed}/${diff.baseline.cases} at ${diff.baseline.sha ?? "unknown revision"} (${neutral(diff.baseline.recordedAt)})`,
    );
  else lines.push("Baseline: none recorded for this evaluation and adapter");
  lines.push(`Verdict: ${diff.verdict} (${diff.reasons.join(", ")})`);
  const list = (title: string, items: readonly string[]) => {
    if (items.length) lines.push(`${title}: ${items.map(neutral).join(", ")}`);
  };
  list("Newly failing", diff.newlyFailing);
  list("Newly passing", diff.newlyPassing);
  list("Cases added", diff.addedCases);
  list("Cases removed", diff.removedCases);
  list(
    "Dimension drops",
    diff.dimensionDrops.map(
      (d) => `${d.dimension} ${d.baseline} → ${d.current}`,
    ),
  );
  list(
    "Condition drops",
    diff.conditionDrops.map(
      (c) =>
        `${c.condition} ${c.baseline.passed}/${c.baseline.cases} → ${c.current.passed}/${c.current.cases}`,
    ),
  );
  if (diff.caseSet === "disclosed")
    lines.push(
      "Note: the cases are disclosed in the repository, so this is a regression signal only and says nothing about unseen questions.",
    );
  const text = lines.join("\n");
  const violations = labelPolicyViolations(text, diff.caseSet);
  if (violations.length)
    throw new Error(`label policy violated: ${violations.length} line(s)`);
  return text;
}

// Compares a new run with the last recorded baseline for the same evaluation
// and adapter. Pure: no I/O, no clock.
import { createHash } from "node:crypto";
import type { HistoryRecord } from "./history";
import type { CaseSetVisibility } from "./registry";
import { DIMENSIONS, type Dimension, type Tally } from "./report";

export type Verdict = "improved" | "unchanged" | "regressed" | "incomparable";

export type DimensionChange = {
  dimension: Dimension;
  baseline: number;
  current: number;
  delta: number;
};

export type ConditionChange = {
  condition: string;
  baseline: Tally;
  current: Tally;
};

export type EvaluationDiff = {
  evaluationId: string;
  adapter: string;
  caseSet: CaseSetVisibility;
  /** Neutral wording for the headline score; see label policy. */
  scoreLabel: string;
  fingerprint: string;
  baseline: {
    sha: string | null;
    recordedAt: string;
    passed: number;
    cases: number;
  } | null;
  current: {
    sha: string | null;
    recordedAt: string;
    passed: number;
    cases: number;
  };
  verdict: Verdict;
  reasons: string[];
  newlyFailing: string[];
  newlyPassing: string[];
  addedCases: string[];
  removedCases: string[];
  dimensionDrops: DimensionChange[];
  dimensionRises: DimensionChange[];
  conditionDrops: ConditionChange[];
  conditionRises: ConditionChange[];
  caveats: string[];
  authorizedActions: [];
};

const EPSILON = 1e-9;
const round = (value: number) => Math.round(value * 1000) / 1000;
const rate = (tally: Tally) => (tally.cases ? tally.passed / tally.cases : 0);

export function scoreLabel(caseSet: CaseSetVisibility): string {
  return caseSet === "disclosed"
    ? "disclosed-set pass rate"
    : "held-out pass rate";
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.keys(value)
      .sort()
      .map(
        (key) =>
          `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`,
      )
      .join(",")}}`;
  return JSON.stringify(value ?? null);
}

export function diffAgainstBaseline(
  baseline: HistoryRecord | null,
  current: HistoryRecord,
): EvaluationDiff {
  const reasons: string[] = [];
  const caveats: string[] = [];
  const sorted = (values: Iterable<string>) => [...values].sort();

  const baseCases = baseline?.cases ?? {};
  const currentIds = new Set(Object.keys(current.cases));
  const baseIds = new Set(Object.keys(baseCases));
  const addedCases = baseline
    ? sorted([...currentIds].filter((id) => !baseIds.has(id)))
    : [];
  const removedCases = baseline
    ? sorted([...baseIds].filter((id) => !currentIds.has(id)))
    : [];
  const common = [...currentIds].filter((id) => baseIds.has(id));
  const newlyFailing = sorted(
    common.filter((id) => baseCases[id] && !current.cases[id]),
  );
  const newlyPassing = sorted(
    common.filter((id) => !baseCases[id] && current.cases[id]),
  );

  const dimensionDrops: DimensionChange[] = [];
  const dimensionRises: DimensionChange[] = [];
  const conditionDrops: ConditionChange[] = [];
  const conditionRises: ConditionChange[] = [];

  if (baseline) {
    for (const dimension of DIMENSIONS) {
      const before = baseline.summary.dimensions?.[dimension] ?? null;
      const after = current.summary.dimensions[dimension];
      if (before === null || after === null) {
        if (before !== after)
          caveats.push(`dimension_unavailable:${dimension}`);
        continue;
      }
      const change = {
        dimension,
        baseline: round(before),
        current: round(after),
        delta: round(after - before),
      };
      if (after < before - EPSILON) dimensionDrops.push(change);
      else if (after > before + EPSILON) dimensionRises.push(change);
    }
    const baseConditions = baseline.summary.byCondition ?? {};
    for (const condition of sorted(Object.keys(current.summary.byCondition))) {
      const before = baseConditions[condition];
      const after = current.summary.byCondition[condition];
      if (!before) continue;
      const change = { condition, baseline: before, current: after };
      if (rate(after) < rate(before) - EPSILON) conditionDrops.push(change);
      else if (rate(after) > rate(before) + EPSILON)
        conditionRises.push(change);
    }
  }

  let verdict: Verdict;
  if (!baseline) {
    verdict = "incomparable";
    reasons.push("no_baseline");
  } else {
    if (baseline.evaluationId !== current.evaluationId)
      reasons.push("evaluation_mismatch");
    if (baseline.adapter !== current.adapter) reasons.push("adapter_mismatch");
    if (baseline.caseSet !== current.caseSet)
      reasons.push("case_set_visibility_changed");
    if (addedCases.length || removedCases.length)
      reasons.push("case_set_changed");
    if (baseline.setVersion !== current.setVersion)
      reasons.push("case_set_version_changed");
    if (reasons.length) verdict = "incomparable";
    else if (
      newlyFailing.length ||
      dimensionDrops.length ||
      conditionDrops.length
    ) {
      verdict = "regressed";
      if (newlyFailing.length) reasons.push("cases_newly_failing");
      if (dimensionDrops.length) reasons.push("dimension_dropped");
      if (conditionDrops.length) reasons.push("condition_dropped");
      if (newlyPassing.length) reasons.push("mixed_some_cases_newly_passing");
    } else if (
      newlyPassing.length ||
      dimensionRises.length ||
      conditionRises.length
    ) {
      verdict = "improved";
      if (newlyPassing.length) reasons.push("cases_newly_passing");
      if (dimensionRises.length) reasons.push("dimension_rose");
    } else {
      verdict = "unchanged";
      reasons.push("same_results");
    }
  }
  if (current.sha === null) caveats.push("current_sha_unknown");
  if (baseline && baseline.sha === null) caveats.push("baseline_sha_unknown");
  if (current.caseSet === "disclosed")
    caveats.push("disclosed_cases_regression_signal_only");

  const fingerprint = createHash("sha256")
    .update(
      canonical({
        evaluationId: current.evaluationId,
        adapter: current.adapter,
        baseline: baseline && {
          sha: baseline.sha,
          recordedAt: baseline.recordedAt,
          cases: baseline.cases,
        },
        current: {
          sha: current.sha,
          cases: current.cases,
          summary: current.summary,
        },
      }),
    )
    .digest("hex")
    .slice(0, 32);

  return {
    evaluationId: current.evaluationId,
    adapter: current.adapter,
    caseSet: current.caseSet,
    scoreLabel: scoreLabel(current.caseSet),
    fingerprint,
    baseline: baseline && {
      sha: baseline.sha,
      recordedAt: baseline.recordedAt,
      passed: Object.values(baseline.cases).filter(Boolean).length,
      cases: Object.keys(baseline.cases).length,
    },
    current: {
      sha: current.sha,
      recordedAt: current.recordedAt,
      passed: current.summary.passed,
      cases: current.summary.cases,
    },
    verdict,
    reasons,
    newlyFailing,
    newlyPassing,
    addedCases,
    removedCases,
    dimensionDrops,
    dimensionRises,
    conditionDrops,
    conditionRises,
    caveats,
    authorizedActions: [],
  };
}

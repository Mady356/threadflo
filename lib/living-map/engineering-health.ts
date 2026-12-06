import { assessFreshness, type DiagnosticTask, type EngineeringCapability, type EngineeringEvidence,
  type EngineeringHandoff, type EngineeringReleaseEvidence, type EngineeringTask, type Finding } from "./engineering";
import { affectedEngineering, analyzeCoordination } from "./engineering-coordination";
import type { MetricResult } from "./metrics";

export type OperatorMetricCoverage = Pick<MetricResult, "id" | "nodeId" | "window" | "state" | "reason" | "coverage" | "metricsVersion">;
const runtimeCoverage: readonly OperatorMetricCoverage[] = [];

export type ReleaseAlignment = "exact_revision" | "working_tree_changed" | "ancestor_revision" | "different_history" | "history_unavailable";
export type ChangeEvidence = {
  base: string;
  paths: readonly string[] | null;
};

type Verified = Extract<EngineeringEvidence, { layer: "verified" }>;
type HealthInputs = {
  revision: string;
  change: ChangeEvidence;
  problems: readonly { code: string; detail: string }[];
  capabilities: readonly EngineeringCapability[];
  findings: readonly Finding[];
  tasks: readonly EngineeringTask[];
  handoffs: readonly EngineeringHandoff[];
  diagnostics: readonly DiagnosticTask[];
  release: EngineeringReleaseEvidence;
  releaseAlignment: ReleaseAlignment;
  changedSince: Parameters<typeof assessFreshness>[1];
};

export function pendingEngineeringApprovals(findings: readonly Finding[]) {
  return ["TF-02", "TF-15", "TF-17", "TF-D05", "TF-F01"]
    .flatMap(id => findings.filter(item => item.id === id && item.status !== "resolved")
      .map(item => ({ finding: item.id, owner: item.owner, status: "requires_human_review", acceptance: item.acceptance })));
}

export function engineeringHealth(input: HealthInputs) {
  const verification = input.capabilities.flatMap(capability => capability.evidence
    .filter((record): record is Verified => record.layer === "verified")
    .map(record => ({
      capability: capability.id, id: record.id, revision: record.revision, result: record.result,
      scope: record.scope, method: record.method, reference: record.reference,
      freshness: assessFreshness(record, input.changedSince),
    })));
  const findings = input.findings.map(({ id, severity, status, owner, summary, action, acceptance, evidence }) =>
    ({ id, severity, status, owner, summary, action, acceptance, evidence }));
  const coordination = analyzeCoordination(input.tasks, input.handoffs, input.tasks.map(task => task.id));
  const capabilityHealth = input.capabilities.map(({ id, owner, critical, coverage, nodeIds, invariants, limitations }) => {
    const records = verification.filter(record => record.capability === id);
    const current = records.filter(record => record.freshness.state === "current");
    const verificationState = current.some(record => record.result === "fail") ? "current_failure"
      : current.length ? "current_pass"
      : !records.length ? "missing"
      : records.some(record => record.freshness.state === "stale") ? "stale"
      : "history_unavailable";
    return { id, owner, critical, graphCoverage: coverage ?? "registered", nodeIds, invariants, verification: verificationState, limitations };
  });

  return {
    schemaVersion: 1 as const,
    revision: input.revision,
    changes: {
      base: input.change.base,
      status: input.change.paths === null ? "base_unavailable" : "tracked_paths_compared",
      paths: input.change.paths,
      impact: input.change.paths === null ? null : affectedEngineering(input.capabilities, input.change.paths),
    },
    defects: {
      architecturalContracts: input.problems,
      currentFailedVerifications: verification.filter(record => record.freshness.state === "current" && record.result === "fail"),
      taskOwnershipConflicts: coordination.overlaps,
    },
    evidence: {
      verification,
      stale: verification.filter(record => record.freshness.state === "stale").map(record => record.id),
      missing: capabilityHealth.filter(item => item.verification === "missing").map(item => item.id),
      unavailable: verification.filter(record => record.freshness.state === "unavailable").map(record => record.id),
      release: { ...input.release, alignment: input.releaseAlignment },
    },
    unresolvedCriticalFindings: findings.filter(item => ["P0", "P1"].includes(item.severity) && item.status !== "resolved"),
    coordination,
    controlRoom: {
      audience: "internal_operators",
      access: "read_only_repository_snapshot",
      capabilityHealth,
      findings,
      investigations: input.diagnostics.map(({ taskId, objective, findings, hypotheses, reproduction, recommendedVerification, diagnosis, review }) => ({
        taskId, objective, findings, hypotheses, reproduction, recommendedVerification, diagnosis, review,
      })),
      metricCoverage: {
        status: "requires_operator_runtime_read",
        endpoint: "/api/internal/living-map/nodes/{id}/metrics",
        contract: "lib/living-map/metrics.ts",
        // No aggregate or coverage can be inferred from static repository metadata.
        snapshots: runtimeCoverage,
      },
      benchmarks: [{ id: "synthetic-postgres", reference: "docs/architecture/threadflo-performance-phase-3.json", scope: "local_synthetic" }],
      outstandingApprovals: pendingEngineeringApprovals(input.findings),
    },
  };
}

export type EngineeringHealthSnapshot = ReturnType<typeof engineeringHealth>;

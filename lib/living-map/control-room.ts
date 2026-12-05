import benchmark from "@/docs/architecture/threadflo-performance-phase-3.json";
import { GRAPH_VERSION } from "./graph";
import { engineeringHealth, type EngineeringHealthSnapshot } from "./engineering-health";
import {
  ENGINEERING_CAPABILITIES, ENGINEERING_DIAGNOSTICS, ENGINEERING_FINDINGS, ENGINEERING_HANDOFFS,
  ENGINEERING_RELEASE_EVIDENCE, ENGINEERING_TASKS,
} from "./engineering-registry";
import { livingMapJson, withMetricQuery, type OperatorResolver } from "./http";
import { windowFor } from "./metrics";
import { readControlRoomSources } from "./control-room-sources";

const SHA = /^[a-f0-9]{40}$/;
const BENCHMARK_SOURCE = "docs/architecture/threadflo-performance-phase-3.json";
const WORKLOADS = new Set([
  "purchase_inventory", "sales_payment_posting", "production_workspace", "accounting_reconciliation",
  "intelligence_report", "canonical_projection", "background_worker_claim", "integration_sync", "observability_coverage",
]);

function revisionOrNull(input: string | undefined) {
  return input && SHA.test(input) ? input : null;
}

function currentRepositorySnapshot(revision: string | null): EngineeringHealthSnapshot {
  return engineeringHealth({
    revision: revision ?? "unavailable",
    change: { base: revision ?? "unavailable", paths: null },
    problems: [],
    capabilities: ENGINEERING_CAPABILITIES,
    findings: ENGINEERING_FINDINGS,
    tasks: ENGINEERING_TASKS,
    handoffs: ENGINEERING_HANDOFFS,
    diagnostics: ENGINEERING_DIAGNOSTICS,
    release: ENGINEERING_RELEASE_EVIDENCE,
    releaseAlignment: revision === ENGINEERING_RELEASE_EVIDENCE.revision ? "exact_revision" : "history_unavailable",
    changedSince: evidenceRevision => revision === evidenceRevision ? [] : null,
  });
}

function performanceEvidence() {
  return {
    source: BENCHMARK_SOURCE,
    scope: "local_synthetic" as const,
    state: "available" as const,
    sourceRevision: benchmark.sourceRevision,
    method: "disposable_postgres_query_shapes" as const,
    clientPeakRssMiB: benchmark.clientPeakRssMiB,
    profiles: benchmark.profiles.map(profile => ({
      sampleRowsPerSourceTable: profile.generatedRowsPerSourceTable,
      workloads: profile.workloads.filter(workload => WORKLOADS.has(workload.id)).map(workload => ({
        id: workload.id,
        warm: workload.warm.map(sample => ({
          concurrency: sample.concurrency,
          samples: sample.samples,
          failed: sample.failed,
          latencyP50Ms: sample.latencyMs.p50,
          latencyP95Ms: sample.latencyMs.p95,
          operationsPerSecond: sample.operationsPerSecond,
        })),
      })),
    })),
  };
}

function repositoryEvidence(revision: string | null) {
  const { controlRoom, evidence } = currentRepositorySnapshot(revision);
  return {
    source: "lib/living-map/engineering-registry.ts",
    scope: "bundled_repository" as const,
    state: revision ? "available" as const : "insufficient" as const,
    reason: revision ? null : "build_revision_unavailable",
    revision,
    graphVersion: GRAPH_VERSION,
    capabilities: controlRoom.capabilityHealth,
    findings: controlRoom.findings,
    verification: {
      source: "lib/living-map/engineering-registry.ts",
      state: evidence.unavailable.length || !revision ? "insufficient" as const : "available" as const,
      reason: evidence.unavailable.length || !revision ? "repository_history_unavailable_at_runtime" : null,
      records: evidence.verification,
      missing: evidence.missing,
      unavailable: evidence.unavailable,
    },
    changes: { source: "git_path_comparison", state: "unavailable" as const, reason: "git_comparison_requires_repository_checkout", value: null },
    release: {
      source: evidence.release.reference,
      sourceRevision: evidence.release.revision,
      scope: evidence.release.scope,
      method: evidence.release.method,
      result: evidence.release.result,
      alignment: evidence.release.alignment,
      state: evidence.release.alignment === "exact_revision" ? "available" as const : "insufficient" as const,
      reason: evidence.release.alignment === "exact_revision" ? null : "record_does_not_verify_build_revision",
    },
    performance: performanceEvidence(),
    investigations: controlRoom.investigations,
    outstandingApprovals: controlRoom.outstandingApprovals,
  };
}

export async function loadControlRoom(days: unknown, dependencies: {
  buildRevision?: string;
  now?: () => number;
  readLive?: typeof readControlRoomSources;
} = {}) {
  const window = windowFor(days, dependencies.now?.());
  const revision = revisionOrNull(dependencies.buildRevision ?? process.env.VERCEL_GIT_COMMIT_SHA);
  const live = await (dependencies.readLive ?? readControlRoomSources)(window);
  return {
    schemaVersion: 1 as const,
    readOnly: true as const,
    repository: repositoryEvidence(revision),
    runtime: { scope: "global_operator" as const, observedAt: window.to, window, ...live },
  };
}

export function controlRoomRequest(request: Request, dependencies: {
  resolveOperator?: OperatorResolver;
  load?: typeof loadControlRoom;
} = {}) {
  return withMetricQuery(request, false, async ({ days }) => {
    const parameters = [...new URL(request.url).searchParams.keys()];
    if (parameters.length > 1 || parameters.some(key => key !== "days")) {
      return livingMapJson({ error: "Provide only the optional days parameter once." }, 400);
    }
    return livingMapJson(await (dependencies.load ?? loadControlRoom)(days));
  }, dependencies.resolveOperator);
}

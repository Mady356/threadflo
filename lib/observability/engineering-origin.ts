import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { ENGINEERING_CAPABILITIES, ENGINEERING_DIAGNOSTICS, ENGINEERING_FINDINGS, ENGINEERING_TASKS } from "@/lib/living-map/engineering-registry";
import { readControlRoomMetricObservation } from "@/lib/living-map/control-room-sources";
import { git, gitEnv, safeGit, repository } from "@/scripts/engineering-control-plane/phase4/baseline.mjs";
import { containsPrivateMaterial } from "@/scripts/engineering-control-plane/phase2/profiles.mjs";

const repositoryUrl = "https://github.com/Mady356/threadflo.git";
const registryFiles = ["docs/architecture/engineering-backlog.json", "lib/living-map/engineering-registry.ts"];
const sha = /^[a-f0-9]{40}$/;
const digest = /^[a-f0-9]{64}$/;
const roomPaths = ["app/internal/control-room/evidence.tsx", "app/internal/control-room/control-room-model.ts", "app/internal/control-room/control-room.tsx"];
const metricPaths = ["lib/living-map/measurement.ts", "lib/living-map/metrics.ts", "lib/living-map/metric-reads.ts", "lib/living-map/sources.ts"];
const governedPaths: Record<string, string[]> = {
  "TF-13": roomPaths, "ENG-006": roomPaths,
  "TF-C01": [...roomPaths, ...metricPaths], "TF-C02": [...roomPaths, ...metricPaths], "ENG-001": [...roomPaths, ...metricPaths],
};

export type OriginKey = { kind: "finding" | "investigation"; id: string };
export type OriginSelection = OriginKey & { revision: string; digest: string; observationDays?: 1 | 7 | 30 };
type Reference = { reference: string; revision: string; method: string; result?: string };

export function supportsOriginExecution(key: OriginKey) {
  return Boolean(governedPaths[key.id]?.length);
}

export function originKey(kind: unknown, id: unknown): OriginKey {
  if (typeof id === "string" &&
      ((kind === "finding" && /^TF-[A-Z]?\d{2}$/.test(id)) || (kind === "investigation" && /^ENG-\d{3}$/.test(id)))) return { kind, id };
  throw new Error("invalid_origin");
}

export function originSelection(value: unknown): OriginSelection {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("invalid_origin");
  const row = value as Record<string, unknown>;
  if (Object.keys(row).some(key => !["kind", "id", "revision", "digest", "observationDays"].includes(key)) ||
      typeof row.revision !== "string" || !sha.test(row.revision) || typeof row.digest !== "string" || !digest.test(row.digest) ||
      (row.observationDays !== undefined && row.observationDays !== 1 && row.observationDays !== 7 && row.observationDays !== 30)) {
    throw new Error("invalid_origin");
  }
  return { ...originKey(row.kind, row.id), revision: row.revision, digest: row.digest,
    ...(row.observationDays === undefined ? {} : { observationDays: row.observationDays }) };
}

export function localOriginRevision(directory = process.cwd()) {
  try {
    const root = repository(directory);
    const revision = git(root, "rev-parse", "HEAD").trim();
    if (!sha.test(revision)) throw new Error("invalid_revision");
    // The bundled definitions must correspond to committed checkout bytes.
    execFileSync("/usr/bin/git", [...safeGit, "diff", "--quiet", "--no-ext-diff", revision, "--", ...registryFiles],
      { cwd: root, env: { ...gitEnv, NODE_ENV: "development" }, stdio: "ignore", timeout: 3000 });
    return revision;
  } catch {
    throw new Error("origin_source_unavailable");
  }
}

export function repositoryOrigin(key: OriginKey, revision: string, now = new Date()) {
  if (!sha.test(revision)) throw new Error("origin_source_unavailable");
  const finding = key.kind === "finding" ? ENGINEERING_FINDINGS.find(item => item.id === key.id) : undefined;
  const investigation = key.kind === "investigation" ? ENGINEERING_DIAGNOSTICS.find(item => item.taskId === key.id) : undefined;
  if (!finding && !investigation) throw new Error("origin_not_found");
  const task = ENGINEERING_TASKS.find(item => item.id === investigation?.taskId);
  const capabilities = ENGINEERING_CAPABILITIES.filter(item => item.id === task?.capabilityId ||
    (finding && item.findings.includes(finding.id)));
  const nodes = [...new Set(capabilities.flatMap(item => item.nodeIds))].slice(0, 30);
  const acceptance = finding ? [finding.acceptance] : [...(investigation?.recommendedVerification ?? [])];
  const evidence: Reference[] = finding
    ? finding.evidence.map(reference => ({ reference, revision, method: "repository_reference" }))
    : [...(investigation?.reproduction ?? []), ...(investigation?.permittedSources ?? []).map(item => ({
      reference: item.reference, revision, method: item.kind,
    }))];
  const record = {
    kind: key.kind, id: key.id, repository: repositoryUrl,
    title: finding?.owner ?? investigation!.objective,
    summary: finding?.summary ?? investigation!.diagnosis.conclusion,
    suggestedObjective: finding?.action ?? investigation!.objective,
    recordedStatus: finding?.status ?? investigation!.review.status,
    severity: finding?.severity ?? null,
    acceptance: acceptance.slice(0, 12), evidence: evidence.slice(0, 16),
    relatedFindings: [...(investigation?.findings ?? (finding ? [finding.id] : []))],
    capabilities: capabilities.map(item => item.id).slice(0, 12),
    nodes, limitations: investigation?.diagnosis.limitations ?? [
      "Repository evidence describes the recorded finding. It does not establish the current state of a deployment or runtime.",
    ],
    paths: governedPaths[key.id] ?? [],
  };
  const material = JSON.stringify({ record: { ...record, evidence: record.evidence.map(item =>
    item.method === "repository_reference" || item.method === "repository" || item.method === "synthetic_artifact" ? { ...item, revision: null } : item) },
    source: finding ?? investigation, task });
  if (Buffer.byteLength(JSON.stringify(record)) > 12_000 || containsPrivateMaterial(JSON.stringify(record))) {
    throw new Error("origin_source_unavailable");
  }
  return { ...record, revision, digest: createHash("sha256").update(material).digest("hex"), capturedAt: now.toISOString(),
    canObserve: record.capabilities.includes("observability") || nodes.some(node => node.startsWith("workflow:")) };
}

export type RepositoryOrigin = ReturnType<typeof repositoryOrigin>;

export function currentOrigin(key: OriginKey) {
  return repositoryOrigin(key, localOriginRevision());
}

export async function captureOrigin(selection: OriginSelection, current: RepositoryOrigin,
  readObservation = readControlRoomMetricObservation) {
  if (selection.kind !== current.kind || selection.id !== current.id || selection.revision !== current.revision || selection.digest !== current.digest) {
    throw new Error("origin_changed");
  }
  if (selection.observationDays === undefined) return { ...current, observation: null };
  if (!current.canObserve) throw new Error("invalid_origin");
  const { window, metric } = await readObservation(selection.observationDays);
  // Only bounded, curated aggregate measurements from the established operator source.
  const value = metric.value;
  const coverage = value?.inputs.map(input => ({
    source: input.source, recordsRead: input.recordsRead, rowLimit: input.rowLimit,
    truncated: input.truncated, reason: input.reason, consistency: input.consistency,
  })) ?? [];
  const results = value?.results.filter(result => current.nodes.includes(result.nodeId)).slice(0, 12).map(result => ({
    node: result.nodeId, state: result.state, value: result.value, numerator: result.numerator,
    denominator: result.denominator, sampleSize: result.sampleSize, reason: result.reason,
  })) ?? [];
  return { ...current, observation: { source: metric.source, environment: "local_operator_view" as const, scope: metric.scope, window,
    observedAt: metric.observedAt, state: metric.state, reason: metric.reason, coverage, results } };
}

export type CapturedOrigin = Awaited<ReturnType<typeof captureOrigin>>;

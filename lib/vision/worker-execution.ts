import { BASELINE_PIN } from "./evaluation";

export const MODEL_EXECUTION_SCHEMA = "threadflo.model-execution.v1";
export type ModelExecution = {
  schema: typeof MODEL_EXECUTION_SCHEMA;
  executionId: string;
  jobId: string | null;
  jobAttempt: number | null;
  modelId: string;
  modelVersion: string;
  checkpointSha256: string | null;
  preprocessing: string;
  recipe: string;
  dimension: number;
  measurement: "synchronized-forward-pass";
  timer: "perf_counter_ns";
  device: string | null;
  startedAt: string | null;
  endedAt: string | null;
  elapsedMs: number | null;
  status: "succeeded" | "failed" | "unavailable";
  error: string | null;
  failedAttempts?: { startedAt: string; endedAt: string; elapsedMs: number; status: "failed"; error: string; device: string }[];
};
export type ModelExecutionContext = { executionId: string; jobId: string; jobAttempt: number };

/** Accept only the pinned worker's model-only measurement tied to this exact job attempt. */
export function verifiedModelExecution(value: unknown, job: { id: string; attempt?: number }) {
  if (!value || typeof value !== "object") return null;
  const row = value as ModelExecution;
  if (row.schema !== MODEL_EXECUTION_SCHEMA || !row.executionId || row.jobId !== job.id || !Number.isInteger(row.jobAttempt) || (row.jobAttempt ?? 0) < 1 || (job.attempt !== undefined && row.jobAttempt !== job.attempt)) return null;
  if (row.modelId !== BASELINE_PIN.modelId || row.modelVersion !== BASELINE_PIN.modelVersion || row.checkpointSha256 !== BASELINE_PIN.checkpointSha256 || row.preprocessing !== BASELINE_PIN.preprocessing || row.recipe !== BASELINE_PIN.recipe || row.dimension !== BASELINE_PIN.dimension) return null;
  if (row.measurement !== "synchronized-forward-pass" || row.timer !== "perf_counter_ns" || row.status !== "succeeded" || row.error !== null || !row.device) return null;
  if (!row.startedAt || !row.endedAt || !Number.isFinite(Date.parse(row.startedAt)) || !Number.isFinite(Date.parse(row.endedAt)) || Date.parse(row.endedAt) < Date.parse(row.startedAt)) return null;
  if (typeof row.elapsedMs !== "number" || !Number.isFinite(row.elapsedMs) || row.elapsedMs < 0) return null;
  // Wall clocks can move. Duration comes solely from perf_counter_ns, not these timestamps.
  return row;
}

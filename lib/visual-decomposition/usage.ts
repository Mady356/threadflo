import type { Decomposition, PretrainedRuntime } from './contracts';

export type StageUsage = {
  stage: 'normalize' | 'classical' | 'sam' | 'dino' | 'qwen' | 'specialists' | 'category_head';
  status: 'complete' | 'failed' | 'reused';
  wallMs: number | null;
  cpuMs: number | null;
  device: string | null;
  initMs: number | null;
  inferenceMs: number | null;
  peakMemoryBytes: number | null;
};

export type VisionUsage = { attempt: number; elapsedMs: number; stages: StageUsage[] };

export function stageUsage(
  stage: StageUsage['stage'], status: StageUsage['status'], wallMs: number | null = null,
  runtime?: Pick<PretrainedRuntime, 'device' | 'initMs' | 'inferMs'> & { peakMemoryBytes?: number | null; cpuMs?: number | null },
  cpuMs: number | null = null,
): StageUsage {
  const sampled = status === 'reused' ? undefined : runtime;
  return { stage, status, wallMs, cpuMs: cpuMs ?? sampled?.cpuMs ?? null, device: sampled?.device ?? null,
    initMs: sampled?.initMs ?? null, inferenceMs: sampled?.inferMs ?? null,
    peakMemoryBytes: sampled?.peakMemoryBytes ?? null };
}

/** Telemetry stays in the existing tenant-scoped run. Drop repeated writes of an attempt. */
export function attachUsage(result: Decomposition, attempt: number, elapsedMs: number, stages: StageUsage[]) {
  const history = (result.visionUsage ?? []).filter(entry => entry.attempt !== attempt);
  return { ...result, visionUsage: [...history, { attempt, elapsedMs, stages: [...stages] }] };
}

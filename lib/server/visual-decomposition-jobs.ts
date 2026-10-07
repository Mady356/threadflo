import type { Decomposition } from "@/lib/visual-decomposition/contracts";
import { decomposeImage } from "@/lib/visual-decomposition/engine";
import { attachPretrainedModels } from "@/lib/visual-decomposition/pretrained";
import { readSemanticAttributes } from "@/lib/intelligence/semantic-worker";
import { enqueueVisualWork, jobWithResult, locateJob, resumeInterruptedJobs, type VisualProcessor } from "@/lib/server/visual-store";
import { VISION_LAB_BUSINESS } from "@/lib/server/visual-access";
import {attachVisualInterpretations} from '@/lib/visual-decomposition/visual-only';

const extensionFor = (mime: string) => mime === "image/jpeg" ? "jpg" : mime === "image/webp" ? "webp" : "png";

export const runHybridPipeline: VisualProcessor = async (buffer, file, jobId, publish) => {
  const started = performance.now();
  // Geometry first; semantic reading sees only pixels and neutral proposals.
  const classical = await decomposeImage(buffer, { name: file.name, mime: file.type, runId: jobId });
  const semanticTask = readSemanticAttributes(buffer, extensionFor(file.type),undefined,classical);
  await publish?.(classical);
  const hybridTask = attachPretrainedModels(classical, buffer, extensionFor(file.type));
  const semantic = await semanticTask;
  await publish?.({ ...classical, semantic });
  const hybrid = await hybridTask;
  console.info("[visual] pipeline", { jobId, durationMs: Math.round(performance.now() - started) });
  return attachVisualInterpretations({ ...hybrid, semantic });
};

export async function createVisualJob(buffer: Buffer, file: { name: string; type: string }, scope?: { businessId?: string | null; productId?: string | null; draftLineId?: string | null; retry?: boolean }) {
  const saved = await enqueueVisualWork({
    businessId: scope?.businessId || VISION_LAB_BUSINESS,
    buffer, mime: file.type, name: file.name,
    productId: scope?.productId, draftLineId: scope?.draftLineId, retry: scope?.retry,
    processor: runHybridPipeline,
  });
  if (!saved) return null;
  return { ...(await jobWithResult(saved.job)), reused: saved.reused };
}

export async function enqueueStoredImage(businessId: string, imageId: string, retry = false) {
  const saved = await enqueueVisualWork({ businessId, imageId, retry, processor: runHybridPipeline });
  if (!saved) return null;
  return { ...(await jobWithResult(saved.job)), reused: saved.reused };
}

export async function visualJob(id: string) {
  const job = await locateJob(id);
  return job ? jobWithResult(job) : null;
}

export function beginVisualRecovery() {
  void resumeInterruptedJobs(runHybridPipeline);
}

// Importing a status route must never start/recover work. scripts/garment-worker.ts
// owns execution and recovery through database leases.

export type { Decomposition };

import { randomUUID } from "node:crypto";
import { decomposeImage } from "@/lib/visual-decomposition/engine";
import { attachPretrainedModels } from "@/lib/visual-decomposition/pretrained";
import type { DecompositionJob, PipelineStage } from "@/lib/visual-decomposition/contracts";

const store = globalThis as typeof globalThis & { __threadfloVisualJobs?: Map<string, DecompositionJob> };
const jobs = store.__threadfloVisualJobs || new Map<string, DecompositionJob>();
store.__threadfloVisualJobs = jobs;

const initialStages = (): PipelineStage[] => ["ingestion", "quality", "segmentation", "geometry", "color_texture", "explicit_embeddings", "relationship_graph"].map(id => ({ id, status: "queued", startedAt: null, completedAt: null, error: null }));

export function createVisualJob(buffer: Buffer, file: { name: string; type: string }) {
  const id = randomUUID(), createdAt = new Date().toISOString();
  const job: DecompositionJob = { id, status: "queued", stages: initialStages(), result: null, error: null, createdAt, completedAt: null };
  jobs.set(id, job);
  queueMicrotask(async () => {
    job.status = "processing";
    job.stages[0] = { ...job.stages[0], status: "processing", startedAt: new Date().toISOString() };
    try {
      const classical = await decomposeImage(buffer, { name: file.name, mime: file.type, runId: id });
      job.stages = classical.pipelineRun.stages.map(stage => stage.id === "pretrained_segmentation" || stage.id === "learned_embeddings" ? { ...stage, status: "processing", startedAt: new Date().toISOString() } : stage);
      const extension = file.type === "image/jpeg" ? "jpg" : file.type === "image/webp" ? "webp" : "png";
      const result = await attachPretrainedModels(classical, buffer, extension);
      Object.assign(job, { status: result.pipelineRun.status, stages: result.pipelineRun.stages, result, completedAt: new Date().toISOString() });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Processing failed";
      Object.assign(job, { status: "failed", error: message, completedAt: new Date().toISOString() });
      job.stages.find(stage => stage.status === "processing")!.status = "failed";
    }
  });
  return job;
}

export function visualJob(id: string) { return jobs.get(id) || null; }

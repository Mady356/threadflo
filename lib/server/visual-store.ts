import { createHash, randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import type { Decomposition, DecompositionJob, PipelineStage } from "@/lib/visual-decomposition/contracts";
import { ownerInputs } from "@/lib/threadflo/photo-review";
import { hasSupabaseAdminClient } from "@/lib/supabase/admin";
import { isUuid } from "@/lib/server/visual-hosted";
import { downloadHostedBytes, hostedCatalog, hostedProcessingJobs, hostedResult, hostedSchema, loadHostedImage, mirrorVisualImage, mirrorVisualRun, mirrorCorrection } from "@/lib/server/visual-supabase-mirror";

export const VISUAL_PIPELINE_VERSION = "threadflo-visual-hybrid-1.0.0";
const MAX_ATTEMPTS = 3;
const JOB_TIMEOUT_MS = 200_000;

export type VisualProcessor = (image: Buffer, file: { name: string; type: string }, jobId: string, publish?: (result: Decomposition) => Promise<void>) => Promise<Decomposition>;

export type StoredImage = {
  id: string;
  businessId: string;
  sha256: string;
  mime: string;
  name: string;
  width: number | null;
  height: number | null;
  bytes: number;
  productId: string | null;
  draftLineId: string | null;
  createdAt: string;
  uploadStatus: "stored";
  hosted?: boolean;
  objectPath?: string | null;
  createdBy?: string | null;
};

export type OwnerInputSummary = { observedHex: string; borderBands: number; motifGroups: number };

export type StoredJob = {
  id: string;
  businessId: string;
  imageId: string;
  sha256: string;
  pipelineVersion: string;
  status: DecompositionJob["status"];
  attempt: number;
  error: string | null;
  stages: PipelineStage[];
  createdAt: string;
  updatedAt: string;
  startedAt: string | null;
  completedAt: string | null;
  productId: string | null;
  draftLineId: string | null;
  inputs: OwnerInputSummary | null;
};

export type StoredCorrection = {
  id: string;
  businessId: string;
  productId: string | null;
  imageId: string | null;
  lineId: string;
  field: string;
  regionId: string;
  originalValue: string;
  correctedValue: string;
  source: string;
  reviewer: string;
  modelId: string;
  modelVersion: string;
  createdAt: string;
  verified: false;
  hosted: boolean;
};

type RunningState = { running: Set<string>; recoveryStarted: boolean };
const globalState = globalThis as typeof globalThis & { __threadfloVisualRuntime?: RunningState };
const runtime: RunningState = globalState.__threadfloVisualRuntime || { running: new Set<string>(), recoveryStarted: false };
globalState.__threadfloVisualRuntime = runtime;

const chains = new Map<string, Promise<unknown>>();
function exclusive<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const previous = chains.get(key) || Promise.resolve();
  const run = previous.then(fn, fn);
  chains.set(key, run.then(() => undefined, () => undefined));
  return run;
}

export function visualDataRoot() {
  return process.env.THREADFLO_VISUAL_DATA || path.join(process.cwd(), ".data", "threadflo-visual");
}

function businessDir(businessId: string) {
  return path.join(visualDataRoot(), businessId);
}

async function writeJson(file: string, value: unknown) {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`;
  await writeFile(temporary, JSON.stringify(value));
  await rename(temporary, file);
}

async function readJson<T>(file: string): Promise<T | null> {
  try { return JSON.parse(await readFile(file, "utf8")) as T; } catch { return null; }
}

function sha256(buffer: Buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

function extension(mime: string) {
  if (mime === "image/png") return "png";
  if (mime === "image/webp") return "webp";
  return "jpg";
}

const queuedStages = (): PipelineStage[] => ["ingestion", "quality", "segmentation", "geometry", "color_texture", "explicit_embeddings", "relationship_graph", "pretrained_segmentation", "learned_embeddings"].map(id => ({ id, status: "queued", startedAt: null, completedAt: null, error: null }));

async function saveImage(businessId: string, buffer: Buffer, file: { name: string; type: string }, link: { productId?: string | null; draftLineId?: string | null; userId?: string | null; imageId?: string | null }) {
  const hash = sha256(buffer);
  const existing = (await listImages(businessId)).find(image => image.sha256 === hash);
  if (existing) {
    const productId = existing.productId || link.productId || null;
    const draftLineId = existing.draftLineId || link.draftLineId || null;
    if (productId !== existing.productId || draftLineId !== existing.draftLineId) {
      const next = { ...existing, productId, draftLineId };
      await writeJson(path.join(businessDir(businessId), "images", `${existing.id}.json`), next);
      return next;
    }
    return existing;
  }
  const id = link.imageId || randomUUID();
  const meta = await sharp(buffer).metadata().catch(() => null);
  const record: StoredImage = {
    id, businessId, sha256: hash, mime: file.type, name: file.name.slice(0, 160),
    width: meta?.width || null, height: meta?.height || null, bytes: buffer.length,
    productId: link.productId || null, draftLineId: link.draftLineId || null,
    createdAt: new Date().toISOString(), uploadStatus: "stored", createdBy: link.userId || null,
  };
  try {
    await mkdir(path.join(businessDir(businessId), "blobs"), { recursive: true });
    await writeFile(path.join(businessDir(businessId), "blobs", hash), buffer);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "EROFS" && code !== "EACCES" && code !== "EPERM") throw error;
    record.hosted = await mirrorVisualImage(record, link.userId, buffer).catch(() => false);
    if (!record.hosted) throw error;
    return record;
  }
  await writeJson(path.join(businessDir(businessId), "images", `${id}.json`), record);
  await writeJson(path.join(visualDataRoot(), "indexes", "images", `${id}.json`), { businessId });
  record.hosted = await mirrorVisualImage(record, link.userId, buffer).catch(() => false);
  if (record.id !== id) {
    await rm(path.join(businessDir(businessId), "images", `${id}.json`), { force: true });
    await rm(path.join(visualDataRoot(), "indexes", "images", `${id}.json`), { force: true });
  }
  await writeJson(path.join(businessDir(businessId), "images", `${record.id}.json`), record);
  await writeJson(path.join(visualDataRoot(), "indexes", "images", `${record.id}.json`), { businessId });
  return record;
}

export async function storePhotograph(businessId: string, buffer: Buffer, file: { name: string; type: string }, link: { productId?: string | null; draftLineId?: string | null; userId?: string | null; imageId?: string | null }) {
  return exclusive(businessId, () => saveImage(businessId, buffer, file, link));
}

export async function listImages(businessId: string) {
  const dir = path.join(businessDir(businessId), "images");
  const names = await readdir(dir).catch(() => [] as string[]);
  const images = await Promise.all(names.filter(name => name.endsWith(".json")).map(name => readJson<StoredImage>(path.join(dir, name))));
  return images.filter((image): image is StoredImage => Boolean(image));
}

export async function imageRecord(businessId: string, imageId: string) {
  const image = await readJson<StoredImage>(path.join(businessDir(businessId), "images", `${imageId}.json`));
  if (!image || image.businessId !== businessId) return null;
  return image;
}

export async function readImageBytes(businessId: string, imageId: string) {
  const image = await imageRecord(businessId, imageId);
  if (!image) return loadHostedImage(businessId, imageId);
  const file = path.join(businessDir(businessId), "blobs", image.sha256);
  try {
    return { image, body: await readFile(file) };
  } catch { /* The local copy can be restored from the private bucket. */ }
  if (!image.objectPath) return null;
  const body = await downloadHostedBytes(businessId, image.objectPath).catch(() => null);
  if (!body) return null;
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, body);
  return { image, body };
}

async function linkImage(businessId: string, imageId: string, productId: string) {
  const image = await imageRecord(businessId, imageId);
  if (!image) return null;
  if (image.productId && image.productId !== productId) return image;
  const next = { ...image, productId };
  await writeJson(path.join(businessDir(businessId), "images", `${image.id}.json`), next);
  const jobs = await listJobs(businessId);
  for (const job of jobs.filter(item => item.imageId === image.id && !item.productId)) {
    await writeJob({ ...job, productId, updatedAt: new Date().toISOString() });
  }
  await mirrorVisualImage(next, next.createdBy).catch(() => false);
  return next;
}

export async function associateImage(businessId: string, imageId: string, productId: string) {
  return exclusive(businessId, () => linkImage(businessId, imageId, productId));
}

async function listJobs(businessId: string) {
  const dir = path.join(businessDir(businessId), "jobs");
  const names = await readdir(dir).catch(() => [] as string[]);
  const jobs = await Promise.all(names.filter(name => name.endsWith(".json")).map(name => readJson<StoredJob>(path.join(dir, name))));
  return jobs.filter((job): job is StoredJob => Boolean(job));
}

function latestJob(jobs: StoredJob[], imageId: string) {
  return jobs.filter(job => job.imageId === imageId && job.pipelineVersion === VISUAL_PIPELINE_VERSION).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0] || null;
}

async function writeJob(job: StoredJob) {
  await writeJson(path.join(businessDir(job.businessId), "jobs", `${job.id}.json`), job);
  await writeJson(path.join(visualDataRoot(), "indexes", "jobs", `${job.id}.json`), { businessId: job.businessId });
}

export async function locateJob(id: string) {
  const indexed = await readJson<{ businessId: string }>(path.join(visualDataRoot(), "indexes", "jobs", `${id}.json`));
  if (!indexed?.businessId) return null;
  const job = await readJson<StoredJob>(path.join(businessDir(indexed.businessId), "jobs", `${id}.json`));
  if (!job || job.businessId !== indexed.businessId) return null;
  return job;
}

export async function jobWithResult(job: StoredJob): Promise<DecompositionJob> {
  let result = job.status === "processing" || job.status === "ready" || job.status === "needs_review"
    ? await readJson<Decomposition>(path.join(businessDir(job.businessId), "results", `${job.id}.json`))
    : null;
  if (!result && (job.status === "ready" || job.status === "needs_review")) {
    result = await hostedResult(job.businessId, job.id).catch(() => null);
    if (result) await writeJson(path.join(businessDir(job.businessId), "results", `${job.id}.json`), result);
  }
  return {
    id: job.id, status: result || (job.status !== "ready" && job.status !== "needs_review") ? job.status : "failed",
    stages: job.stages, result, error: result ? null : job.error || (job.status === "ready" || job.status === "needs_review" ? "The analysis result is missing." : null),
    createdAt: job.createdAt, completedAt: job.completedAt, updatedAt: job.updatedAt, attempt: job.attempt,
    businessId: job.businessId, imageId: job.imageId, sha256: job.sha256, pipelineVersion: job.pipelineVersion, productId: job.productId,
  };
}

async function execute(job: StoredJob, processor: VisualProcessor) {
  if (runtime.running.has(job.id)) return;
  runtime.running.add(job.id);
  const current = { ...job, status: "processing" as const, attempt: job.attempt + 1, startedAt: new Date().toISOString(), updatedAt: new Date().toISOString(), error: null };
  try {
    await writeJob(current);
    const image = await readImageBytes(current.businessId, current.imageId);
    if (!image) throw new Error("The photograph is no longer available.");
    const result = await processor(image.body, { name: image.image.name, type: image.image.mime }, current.id, async preview => {
      // A preview is usable but not a completed/durably mirrored analysis.
      await writeJson(path.join(businessDir(current.businessId), "results", `${current.id}.json`), preview);
      current.stages = preview.pipelineRun.stages;
      current.updatedAt = new Date().toISOString();
      await writeJob(current);
    });
    const inputs = ownerInputs(result);
    const finished: StoredJob = {
      ...current,
      status: result.pipelineRun.status,
      stages: result.pipelineRun.stages,
      inputs,
      error: null,
      completedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    await writeJson(path.join(businessDir(finished.businessId), "results", `${finished.id}.json`), result);
    if (!image.image.width && result.image?.width) {
      await writeJson(path.join(businessDir(finished.businessId), "images", `${image.image.id}.json`), { ...image.image, width: result.image.width, height: result.image.height });
    }
    const mirrored = await mirrorVisualRun(finished, result).catch(() => false);
    if (!mirrored && hasSupabaseAdminClient() && isUuid(finished.businessId)) {
      finished.status = "failed";
      finished.error = "The analysis could not be saved to the hosted store.";
    }
    await writeJob(finished);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Processing failed";
    const failed: StoredJob = { ...current, status: current.attempt >= MAX_ATTEMPTS ? "failed" : "failed", error: message, completedAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
    failed.stages = failed.stages.map(stage => stage.status === "processing" || stage.status === "queued" ? { ...stage, status: "failed", error: message, completedAt: failed.completedAt } : stage);
    await writeJob(failed);
  } finally {
    runtime.running.delete(job.id);
  }
}

export async function enqueueVisualWork(input: {
  businessId: string;
  buffer?: Buffer;
  imageId?: string;
  mime?: string;
  name?: string;
  productId?: string | null;
  draftLineId?: string | null;
  retry?: boolean;
  processor: VisualProcessor;
}) {
  return exclusive(input.businessId, async () => {
    let image: StoredImage | null = null;
    if (input.buffer) image = await saveImage(input.businessId, input.buffer, { name: input.name || "garment.jpg", type: input.mime || "image/jpeg" }, input);
    else if (input.imageId) image = await imageRecord(input.businessId, input.imageId);
    if (!image) return null;
    if (input.productId && !image.productId) image = await linkImage(input.businessId, image.id, input.productId) || image;
    const existing = latestJob(await listJobs(input.businessId), image.id);
    const reusable = existing && (existing.status === "queued" || existing.status === "processing" || existing.status === "ready" || existing.status === "needs_review");
    if (existing && reusable) {
      if (!runtime.running.has(existing.id) && (existing.status === "queued" || existing.status === "processing")) void execute(existing, input.processor);
      return { image, job: existing, reused: true };
    }
    if (existing?.status === "failed" && !input.retry) return { image, job: existing, reused: true };
    const now = new Date().toISOString();
    const job: StoredJob = {
      id: randomUUID(), businessId: input.businessId, imageId: image.id, sha256: image.sha256, pipelineVersion: VISUAL_PIPELINE_VERSION,
      status: "queued", attempt: 0, error: null, stages: queuedStages(), createdAt: now, updatedAt: now, startedAt: null, completedAt: null,
      productId: image.productId, draftLineId: input.draftLineId || image.draftLineId, inputs: null,
    };
    await writeJob(job);
    void execute(job, input.processor);
    return { image, job, reused: false };
  });
}

export async function resumeInterruptedJobs(processor: VisualProcessor) {
  if (runtime.recoveryStarted) return;
  runtime.recoveryStarted = true;
  const businesses = await readdir(visualDataRoot()).catch(() => [] as string[]);
  for (const businessId of businesses) {
    if (businessId === "indexes") continue;
    const jobs = await listJobs(businessId).catch(() => [] as StoredJob[]);
    for (const job of jobs) {
      if (runtime.running.has(job.id)) continue;
      const stale = job.status === "processing" && job.startedAt && Date.now() - Date.parse(job.startedAt) > JOB_TIMEOUT_MS;
      const interrupted = job.status === "queued" || job.status === "processing";
      if (!interrupted && !stale) continue;
      if (job.attempt >= MAX_ATTEMPTS) {
        await writeJob({ ...job, status: "failed", error: job.error || "Stopped after repeated attempts.", updatedAt: new Date().toISOString(), completedAt: job.completedAt || new Date().toISOString() });
        continue;
      }
      const reset = job.status === "processing" ? { ...job, status: "queued" as const, updatedAt: new Date().toISOString() } : job;
      if (reset !== job) await writeJob(reset);
      void execute(reset, processor);
    }
  }
  for (const row of await hostedProcessingJobs().catch(() => [])) await recoverHostedJob(row, processor);
}

export async function recoverHostedJob(row: { jobId: string; businessId: string; imageId: string; attempt: number; objectPath: string; mime: string; name: string; productId: string | null }, processor: VisualProcessor) {
  if (runtime.running.has(row.jobId) || await locateJob(row.jobId)) return;
  if (row.attempt >= MAX_ATTEMPTS || !row.objectPath) return;
  const bytes = await downloadHostedBytes(row.businessId, row.objectPath).catch(() => null);
  if (!bytes) return;
  const image = await storePhotograph(row.businessId, bytes, { name: row.name, type: row.mime }, { productId: row.productId, imageId: row.imageId });
  const now = new Date().toISOString();
  const job: StoredJob = { id: row.jobId, businessId: row.businessId, imageId: image.id, sha256: image.sha256, pipelineVersion: VISUAL_PIPELINE_VERSION, status: "queued", attempt: row.attempt, error: null, stages: queuedStages(), createdAt: now, updatedAt: now, startedAt: null, completedAt: null, productId: image.productId, draftLineId: null, inputs: null };
  await writeJob(job);
  await execute(job, processor);
}

export async function saveCorrection(input: Omit<StoredCorrection, "id" | "verified" | "hosted" | "createdAt"> & { createdAt?: string; reviewerUserId?: string | null }) {
  const record: StoredCorrection = {
    ...input,
    id: randomUUID(),
    createdAt: input.createdAt || new Date().toISOString(),
    verified: false,
    hosted: false,
    originalValue: String(input.originalValue ?? ""),
    correctedValue: String(input.correctedValue ?? ""),
  };
  await writeJson(path.join(businessDir(input.businessId), "corrections", `${record.id}.json`), record);
  const hosted = await mirrorCorrection(record, input.reviewerUserId).catch(() => false);
  if (hosted) {
    record.hosted = true;
    await writeJson(path.join(businessDir(input.businessId), "corrections", `${record.id}.json`), record);
  }
  return record;
}

export async function correctionsFor(businessId: string, productId?: string | null, imageId?: string | null) {
  const dir = path.join(businessDir(businessId), "corrections");
  const names = await readdir(dir).catch(() => [] as string[]);
  const rows = await Promise.all(names.filter(name => name.endsWith(".json")).map(name => readJson<StoredCorrection>(path.join(dir, name))));
  return rows.filter((row): row is StoredCorrection => {
    if (!row) return false;
    if (productId && row.productId !== productId) return false;
    if (imageId && row.imageId !== imageId) return false;
    return true;
  }).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function catalog(businessId: string) {
  const remote = await hostedCatalog(businessId).catch(() => null);
  const images = (await listImages(businessId)).filter(image => image.productId);
  const jobs = await listJobs(businessId);
  const corrections = await correctionsFor(businessId);
  const masters = new Map<string, { image: StoredImage; job: StoredJob | null }>();
  for (const image of images.sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    if (!image.productId) continue;
    masters.set(image.productId, { image, job: latestJob(jobs, image.id) });
  }
  const local = Array.from(masters.values()).map(({ image, job }) => ({
    productId: image.productId as string,
    imageId: image.id,
    url: `/api/visual-decomposition/photos/${image.businessId}/${image.id}`,
    sha256: image.sha256,
    jobId: job?.id || null,
    jobStatus: job?.status || null,
    inputs: job?.inputs || null,
    corrections: corrections.filter(row => row.productId === image.productId && row.verified === false).map(row => ({ field: row.field, originalValue: row.originalValue, correctedValue: row.correctedValue, verified: false as const, createdAt: row.createdAt })),
  }));
  if (!remote?.length) return local;
  const seen = new Set(local.map(item => item.productId));
  return local.concat(remote.filter(item => !seen.has(item.productId)).map(({ objectPath: _objectPath, ...item }) => item));
}

export async function cloneFinishedAnalysis(targetBusinessId: string, targetImage: StoredImage, sourceBusinessId: string, sourceImageId: string) {
  const source = latestJob(await listJobs(sourceBusinessId), sourceImageId);
  if (!source || (source.status !== "ready" && source.status !== "needs_review")) return null;
  const result = await readJson<Decomposition>(path.join(businessDir(sourceBusinessId), "results", `${source.id}.json`));
  if (!result) return null;
  const existing = latestJob(await listJobs(targetBusinessId), targetImage.id);
  if (existing && existing.status !== "failed") return existing;
  const now = new Date().toISOString();
  const copy: StoredJob = { ...source, id: randomUUID(), businessId: targetBusinessId, imageId: targetImage.id, sha256: targetImage.sha256, productId: targetImage.productId, draftLineId: targetImage.draftLineId, updatedAt: now };
  await writeJson(path.join(businessDir(targetBusinessId), "results", `${copy.id}.json`), result);
  await writeJob(copy);
  void mirrorVisualRun(copy, result).catch(() => undefined);
  return copy;
}

export async function catalogUsesHostedStore(businessId: string) {
  const schema = await hostedSchema();
  return schema !== "none" && /^[0-9a-f-]{36}$/i.test(businessId);
}

export async function saveDraft(businessId: string, key: string, savedAt: number, doc: unknown) {
  const file = path.join(businessDir(businessId), "drafts", `${sha256(Buffer.from(key))}.json`);
  await writeJson(file, { key, savedAt, doc });
}

export async function readDraft(businessId: string, key: string) {
  return readJson<{ key: string; savedAt: number; doc: unknown }>(path.join(businessDir(businessId), "drafts", `${sha256(Buffer.from(key))}.json`));
}

export async function deleteDraft(businessId: string, key: string) {
  await rm(path.join(businessDir(businessId), "drafts", `${sha256(Buffer.from(key))}.json`), { force: true });
}

export function supabaseWritesEnabled() {
  return hasSupabaseAdminClient();
}

export function resetVisualRuntimeForTests() {
  runtime.running.clear();
  runtime.recoveryStarted = false;
}

import {enqueueGarment,getGarmentJob,garmentJobsForBusiness,localGarmentDB,type GarmentJob} from './garment-queue';
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import type { Decomposition, DecompositionJob, PipelineStage } from "@/lib/visual-decomposition/contracts";
import { ownerInputs } from "@/lib/threadflo/photo-review";
import { hasSupabaseAdminClient } from "@/lib/supabase/admin";
import { downloadHostedBytes, hostedCatalog, hostedResult, hostedSchema, loadHostedImage, mirrorVisualImage, mirrorCorrection } from "@/lib/server/visual-supabase-mirror";

export const VISUAL_PIPELINE_VERSION = "surface-v1";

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
  queueOutput?: Decomposition | null;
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
  if(localGarmentDB()||hasSupabaseAdminClient()) return (await garmentJobsForBusiness(businessId)).map(queueStoredJob);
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
  if(localGarmentDB()||hasSupabaseAdminClient()){const queued=await getGarmentJob(id);if(queued)return queueStoredJob(queued);}
  const indexed = await readJson<{ businessId: string }>(path.join(visualDataRoot(), "indexes", "jobs", `${id}.json`));
  if (!indexed?.businessId) return null;
  const job = await readJson<StoredJob>(path.join(businessDir(indexed.businessId), "jobs", `${id}.json`));
  if (!job || job.businessId !== indexed.businessId) return null;
  return job;
}

export async function jobWithResult(job: StoredJob): Promise<DecompositionJob> {
  let result = job.queueOutput || await readJson<Decomposition>(path.join(businessDir(job.businessId), "results", `${job.id}.json`));
  if (!result && (job.status === "ready" || job.status === "needs_review")) {
    result = await hostedResult(job.businessId, job.id).catch(() => null);
  }
  return {
    id: job.id, status: result || (job.status !== "ready" && job.status !== "needs_review") ? job.status : "failed",
    stages: job.stages, result, error: job.error || (!result && (job.status === "ready" || job.status === "needs_review") ? "The analysis result is missing." : null),
    createdAt: job.createdAt, completedAt: job.completedAt, updatedAt: job.updatedAt, attempt: job.attempt,
    businessId: job.businessId, imageId: job.imageId, sha256: job.sha256, pipelineVersion: job.pipelineVersion, productId: job.productId,
  };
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
  processor?: VisualProcessor; // Legacy caller compatibility; execution belongs to the worker.
}) {
  return exclusive(input.businessId, async () => {
    let image: StoredImage | null = null;
    if (input.buffer) image = await saveImage(input.businessId, input.buffer, { name: input.name || "garment.jpg", type: input.mime || "image/jpeg" }, input);
    else if (input.imageId) image = await imageRecord(input.businessId, input.imageId);
    if (!image) return null;
    if (input.productId && !image.productId) image = await linkImage(input.businessId, image.id, input.productId) || image;
    const existing = latestJob(await listJobs(input.businessId), image.id);
    const reusable = existing && (existing.status === "queued" || existing.status === "processing" || existing.status === "ready" || existing.status === "needs_review");
    if (existing && reusable) return { image, job: existing, reused: true };
    if (existing?.status === "failed" && !input.retry) return { image, job: existing, reused: true };
    const queue=await enqueueGarment({businessId:input.businessId,imageId:image.id,key:`${image.id}:${VISUAL_PIPELINE_VERSION}${input.retry?':retry:'+randomUUID():''}`,payload:{kind:'visual',businessId:input.businessId,imageId:image.id,sha256:image.sha256,productId:image.productId,draftLineId:image.draftLineId,previousJobId:existing?.id||null}});
    return {image,job:queueStoredJob(queue),reused:false};
  });
}

/** Recovery is worker-only. A status read never executes or reclaims a job. */
export async function resumeInterruptedJobs(_processor: VisualProcessor) { /* retired: worker uses atomic claim RPC */ }
export async function recoverHostedJob(_row: unknown, _processor: VisualProcessor) { return null; }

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

export async function cloneFinishedAnalysis(_targetBusinessId: string, _targetImage: StoredImage, _sourceBusinessId: string, _sourceImageId: string):Promise<StoredJob|null> {
  // No unfenced copy/identity merge. A new authorised enqueue preserves provenance.
  return null;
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

}

function queueStoredJob(j:GarmentJob):StoredJob {return {id:j.id,businessId:j.job_input.businessId||j.business_id,imageId:j.image_id||'',sha256:j.job_input.sha256||'',pipelineVersion:j.output?.pipelineRun?.version||(j.job_key.includes("surface-v1")?"surface-v1":"garment-worker-v1"),status:j.status as StoredJob['status'],attempt:j.attempts,error:j.error,stages:j.stages,createdAt:j.created_at,updatedAt:j.completed_at||j.started_at||j.created_at,startedAt:j.started_at,completedAt:j.completed_at,productId:j.job_input.productId||null,draftLineId:j.job_input.draftLineId||null,inputs:j.output?ownerInputs(j.output):null,queueOutput:j.output||null};}

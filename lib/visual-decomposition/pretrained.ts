import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Decomposition, Embedding, PretrainedRuntime, Region } from "./contracts";
import {runtimeFailure} from './runtime-error';
import {runPersistentModel} from '@/lib/server/model-process';
import { verifiedModelExecution, type ModelExecution, type ModelExecutionContext } from '@/lib/vision/worker-execution';

const PYTHON = process.env.THREADFLO_VISION_PYTHON || path.join(process.cwd(), ".venv-vision", "bin", "python");
const WORKER = path.join(process.cwd(), "scripts", "vision_pretrained.py");
export const DINO_MODEL = "threadflo.dinov2-vits14-384";
export const DINO_VERSION = "1.0.0";
export const DINO_PREPROCESS = "imagenet-resize-224-bicubic@1.0.0";
export const DINO_CHECKPOINT_SHA256 = "b938bf1bc15cd2ec0feacfe3a1bb553fe8ea9ca46a7e1d8d00217f29aef60cd9";

type Prompt = { id: string; label: string | null; level: Embedding["level"]; box: Region["bboxOriginal"]; sam: boolean; dino: boolean };
type WorkerPayload = {
  sam?: {
    ok?: boolean; device?: string | null; requestedDevice?: string | null; initMs?: number | null; inferMs?: number | null; cpuMs?: number | null;
    peakMemoryBytes?: number | null; fallbackReason?: string | null; error?: string | null; checkpointSha256?: string | null;
    source?: string | null; license?: string | null; revision?: string | null; config?: string | null;
    masks?: { id: string; label?: string | null; level?: string; score: number; area: number; valid: boolean; bbox: Region["bboxOriginal"] | null; runs: number[][]; overlapWithClassicalGarment?: number | null; insideClassicalGarment?: number | null }[];
  };
  dino?: {
    ok?: boolean; device?: string | null; requestedDevice?: string | null; initMs?: number | null; inferMs?: number | null; cpuMs?: number | null;
    peakMemoryBytes?: number | null; fallbackReason?: string | null;     error?: string | null; dimension?: number; checkpointSha256?: string | null; checkpointVerified?: boolean;
    preprocessing?: Record<string, unknown>;
    modelExecution?: ModelExecution;
    embeddings?: { id: string; level: Embedding["level"]; vector: number[]; box: Region["bboxOriginal"] }[];
  };
};

function fractionInsideBox(runs: number[][], box: Region["bboxOriginal"]) {
  let inside = 0, total = 0;
  for (const [y, x1, x2] of runs) {
    total += x2 - x1 + 1;
    if (y < box.y || y >= box.y + box.height) continue;
    const start = Math.max(x1, box.x), end = Math.min(x2, box.x + box.width - 1);
    if (end >= start) inside += end - start + 1;
  }
  return total ? inside / total : null;
}
function leavesPrompt(mask: { runs: number[][]; insideClassicalGarment?: number | null }, source?: Region) {
  const insidePrompt = source ? fractionInsideBox(mask.runs, source.bboxOriginal) : null;
  return (mask.insideClassicalGarment != null && mask.insideClassicalGarment < .55) || (insidePrompt != null && insidePrompt < .9);
}

export function pretrainedPrompts(result: Decomposition): Prompt[] {
  if(result.surfaceAnalysis){
    const photo:Prompt={id:result.image.id,label:null,level:'whole',box:{x:0,y:0,width:result.image.width,height:result.image.height},sam:false,dino:true};
    const surfaces=result.regions.filter(r=>r.kind==='surface'&&!r.model.id.includes('sam2')).slice(0,6);
    const details=result.regions.filter(r=>(r.kind==='decorative_region'||r.kind==='motif')&&!r.model.id.includes('sam2')).slice(0,12);
    return [photo,...[...surfaces,...details].map(r=>({id:r.id,label:null,level:(r.kind==='surface'?'surface':r.kind==='motif'?'motif':'decorative') as Embedding['level'],box:r.bboxOriginal,sam:r.kind!=='motif',dino:true}))];
  }
  const wanted = /collar|neckline|sleeve|hem|border|decorative area/i;
  const selected = result.regions.filter(region => region.kind === "garment" || ((region.kind === "component" || region.kind === "decorative_region" || region.kind === "border_band") && wanted.test(region.label || "")));
  const border = selected.find(region => region.kind === "border_band");
  const prompts = selected.filter(region => region.kind !== "border_band" || region.id === border?.id);
  const motifs = result.regions.filter(region => region.kind === "motif").slice(0, 6);
  return [...prompts, ...motifs].map(region => ({
    id: region.id,
    label: region.label,
    level: region.kind === "garment" ? "whole" : region.kind === "motif" ? "motif" : region.kind === "decorative_region" || region.kind === "border_band" ? "decorative" : "component",
    box: region.bboxOriginal,
    sam: region.kind !== "motif" && region.kind !== "border_band",
    dino: true,
  }));
}

function runtime(modelId: string, version: string, source: WorkerPayload["sam"], extra: Partial<PretrainedRuntime> = {}): PretrainedRuntime {
  return {
    modelId, version, device: source?.device || null, requestedDevice: source?.requestedDevice || null,
    initMs: source?.initMs ?? null, inferMs: source?.inferMs ?? null, cpuMs: source?.cpuMs ?? null, peakMemoryBytes: source?.peakMemoryBytes ?? null,
    fallbackReason: source?.fallbackReason || null, error: source?.ok === false ? (source.error || "Pretrained inference failed") : null,
    ...extra,
  };
}

export function applyPretrainedPayload(result: Decomposition, payload: WorkerPayload | null, failure?: string): Decomposition {
  const next: Decomposition = structuredClone(result);
  const sam = payload?.sam, dino = payload?.dino;
  const samFailed = Boolean(failure) || !sam?.ok;
  const dinoFailed = Boolean(failure) || !dino?.ok;
  const samError = samFailed ? runtimeFailure(failure || sam?.error || 'SAM did not return a mask') : null;
  const dinoError = dinoFailed ? runtimeFailure(failure || dino?.error || 'DINO did not return an embedding') : null;
  next.runtime = {
    sam2: runtime("facebookresearch/sam2.1-hiera-tiny", sam?.revision || "sam2.1", sam, { checkpointSha256: sam?.checkpointSha256 || null, source: sam?.source || null, license: sam?.license || "Apache-2.0", error: samFailed ? (failure || sam?.error || "SAM2.1 did not return a mask") : null }),
    dinov2: runtime(DINO_MODEL, DINO_VERSION, dino, { source: "https://github.com/facebookresearch/dinov2", license: "Apache-2.0", error: dinoFailed ? (failure || dino?.error || "DINOv2 did not return an embedding") : null }),
  };
  if (next.runtime.sam2) {next.runtime.sam2.error=samError?.message||null;if(next.runtime.sam2.fallbackReason)next.runtime.sam2.fallbackReason='Requested device unavailable; worker used a fallback device.';}
  if (next.runtime.dinov2) {next.runtime.dinov2.error=dinoError?.message||null;if(next.runtime.dinov2.fallbackReason)next.runtime.dinov2.fallbackReason='Requested device unavailable; worker used a fallback device.';}
  const stamp = new Date().toISOString();
  for (const stage of next.pipelineRun.stages) {
    if (stage.id === "pretrained_segmentation") Object.assign(stage, { status: samFailed ? "unavailable" : "needs_review", startedAt: stage.startedAt || stamp, completedAt: stamp, error: samError?.code || null });
    if (stage.id === "learned_embeddings") Object.assign(stage, { status: dinoFailed ? "unavailable" : "ready", startedAt: stage.startedAt || stamp, completedAt: stamp, error: dinoError?.code || null });
  }
  const samCapability = next.capabilities.find(item => item.id === "pretrained_segmentation");
  const dinoCapability = next.capabilities.find(item => item.id === "learned_embedding");
  if (samCapability) Object.assign(samCapability, samFailed
    ? { state: "unavailable", detail: next.runtime.sam2?.error || "SAM2.1 is unavailable." }
    : { state: "experimental", detail: `SAM 2.1 Hiera Tiny ran on ${sam?.device}. ${sam?.fallbackReason ? 'A device fallback was required. ' : ""}Masks are model predictions and still need review.` });
  if (dinoCapability) Object.assign(dinoCapability, dinoFailed
    ? { state: "unavailable", detail: next.runtime.dinov2?.error || "DINOv2 is unavailable." }
    : { state: "experimental", detail: `DINOv2 ViT-S/14 produced 384D embeddings on ${dino?.device}. Stored as ${DINO_MODEL}@${DINO_VERSION}, separate from the 64D explicit descriptors.` });

  if (!samFailed) {
    for (const mask of sam?.masks || []) {
      if (!mask.valid || !mask.bbox || !mask.runs.length) continue;
      const source = next.regions.find(region => region.id === mask.id);
      const id = `region:sam2:${mask.id}`;
      if (next.regions.some(region => region.id === id)) continue;
      const width = result.image.width, height = result.image.height;
      next.regions.push({
        id, parentId: source?.id || null, kind: result.surfaceAnalysis?'surface_patch':source?.kind || "component", label: `SAM2.1 mask · ${source?.label || "region"}${leavesPrompt(mask, source) ? " · leaves the prompted area" : ""}`,
        semanticStatus: "detected", bboxOriginal: mask.bbox,
        bboxNormalized: { x: mask.bbox.x / width, y: mask.bbox.y / height, width: mask.bbox.width / width, height: mask.bbox.height / height },
        polygonOriginal: [{ x: mask.bbox.x, y: mask.bbox.y }, { x: mask.bbox.x + mask.bbox.width, y: mask.bbox.y }, { x: mask.bbox.x + mask.bbox.width, y: mask.bbox.y + mask.bbox.height }, { x: mask.bbox.x, y: mask.bbox.y + mask.bbox.height }],
        mask: { encoding: "row_runs", width, height, runs: mask.runs }, visibility: "visible", confidence: mask.score,
        model: { id: "facebookresearch/sam2.1-hiera-tiny", version: sam?.revision || "sam2.1", kind: "pretrained", parameters: { config: sam?.config || "configs/sam2.1/sam2.1_hiera_t.yaml", device: sam?.device, prompt: "classical-bbox", overlapWithClassicalGarment: mask.overlapWithClassicalGarment ?? null, insideClassicalGarment: mask.insideClassicalGarment ?? null, insidePrompt: source ? fractionInsideBox(mask.runs, source.bboxOriginal) : null, promptCheck: leavesPrompt(mask, source) ? "extends_outside_garment" : "inside_garment" } },
      });
    }
  }
  if (!dinoFailed) {
    for (const embedding of dino?.embeddings || []) {
      if (embedding.vector.length !== 384 || embedding.vector.some(value => !Number.isFinite(value))||!Math.hypot(...embedding.vector)) continue;
      if(result.surfaceAnalysis&&embedding.id!==result.image.id&&!result.regions.some(r=>r.id===embedding.id))continue;
      if(next.embeddings.some(e=>e.subjectId===embedding.id&&e.modelId===DINO_MODEL&&e.modelVersion===DINO_VERSION))continue;
      next.embeddings.push({
        id: `${embedding.id}:dino:${result.pipelineRun.version}`, subjectType: embedding.id===result.image.id?'image':"region", subjectId: embedding.id, level: embedding.level, modelId: DINO_MODEL, modelVersion: DINO_VERSION,
        dimension: 384, preprocessing: { ...(dino?.preprocessing || {}), device: dino?.device, pipelineVersion:result.pipelineRun.version,regionCropIncludesContext:true }, normalization: "l2", vector: embedding.vector, sourceBox: embedding.box,
        provenance:result.surfaceAnalysis?{pipelineVersion:result.pipelineRun.version,runId:result.pipelineRun.id,modelId:DINO_MODEL,modelVersion:DINO_VERSION,sourceAssetId:result.featureIdentity?.sourceAssetId??result.surfaceAnalysis.surfaces[0]?.provenance.sourceAssetId??result.image.id,sourceRegionId:embedding.id===result.image.id?null:embedding.id,createdAt:stamp,mode:'VISUAL_ONLY',evidenceChannel:'pixels'}:undefined,
      });
    }
  }
  for(const surface of next.surfaceAnalysis?.surfaces||[])surface.embeddingIds=next.embeddings.filter(e=>e.subjectId===surface.id).map(e=>e.id);
  const surfaces=next.surfaceAnalysis?.surfaces||[];
  for(let i=0;i<surfaces.length;i++)for(let j=i+1;j<surfaces.length;j++){
    const a=next.embeddings.find(e=>e.subjectId===surfaces[i].id&&e.modelId===DINO_MODEL),b=next.embeddings.find(e=>e.subjectId===surfaces[j].id&&e.modelId===DINO_MODEL);
    if(!a||!b)continue;const cosine=a.vector.reduce((n,v,k)=>n+v*b.vector[k],0)/(Math.hypot(...a.vector)*Math.hypot(...b.vector));
    const id=`dino:${surfaces[i].id}:${surfaces[j].id}`;
    if(cosine>.85&&!next.relationships.some(r=>r.id===id))next.relationships.push({id,sourceRegionId:surfaces[i].id,targetRegionId:surfaces[j].id,type:'VISUALLY_SIMILAR_TO',properties:{},confidence:.5,method:'DINO-compatible-crops; possible grouping only, not identity or attachment'});
  }
  if (!next.summary.reviewRequired.some(item => item.includes("SAM2.1"))) next.summary.reviewRequired.push("SAM2.1 and DINOv2 outputs are pretrained predictions, not verified textile labels.");
  if (next.regions.some(region => region.model.parameters.promptCheck === "extends_outside_garment") && !next.summary.reviewRequired.some(item => item.startsWith("At least one SAM mask"))) next.summary.reviewRequired.push("At least one SAM mask extends outside its proposal. A model score does not verify a textile boundary or semantic role.");
  return next;
}

export async function attachPretrainedModels(result: Decomposition, image: Buffer, extension = "png", signal?: AbortSignal): Promise<Decomposition> {
  const directory = await mkdtemp(path.join(tmpdir(), "threadflo-vision-"));
  const imagePath = path.join(directory, `input.${extension}`), requestPath = path.join(directory, "request.json"), outputPath = path.join(directory, "output.json");
  const skipSam = Boolean(result.runtime?.sam2 && !result.runtime.sam2.error);
  const skipDino = Boolean(result.runtime?.dinov2 && !result.runtime.dinov2.error);
  const apply = (payload: WorkerPayload | null, failure?: string) => {
    const next = applyPretrainedPayload(result, payload, failure);
    for (const [skip, key, stageId, capabilityId] of [
      [skipSam, 'sam2', 'pretrained_segmentation', 'pretrained_segmentation'],
      [skipDino, 'dinov2', 'learned_embeddings', 'learned_embedding'],
    ] as const) {
      if (!skip) continue;
      next.runtime![key] = result.runtime![key];
      const stage = result.pipelineRun.stages.find(s => s.id === stageId);
      const capability = result.capabilities.find(c => c.id === capabilityId);
      if (stage) next.pipelineRun.stages = next.pipelineRun.stages.map(s => s.id === stageId ? stage : s);
      if (capability) next.capabilities = next.capabilities.map(c => c.id === capabilityId ? capability : c);
    }
    return next;
  };
  try {
    await writeFile(imagePath, image);
    const garment = result.regions.find(region => region.kind === "garment");
    await writeFile(requestPath, JSON.stringify({ image: imagePath, skipSam, skipDino, prompts: pretrainedPrompts(result), classicalGarmentRuns: garment?.mask?.runs || [] }));
    const { code, stderr } = await runWorker(requestPath, outputPath, signal);
    if (code !== 0) return apply(null, stderr || `Vision worker exited ${code}`);
    return apply(JSON.parse(await readFile(outputPath, "utf8")) as WorkerPayload);
  } catch (error) {
    return apply(null, error instanceof Error ? error.message : "Pretrained worker failed");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

export async function refineMask(image: Buffer, extension: string, box: Region["bboxOriginal"] | null, points: { x: number; y: number; label: number }[]) {
  const directory = await mkdtemp(path.join(tmpdir(), "threadflo-vision-"));
  const imagePath = path.join(directory, `input.${extension}`), requestPath = path.join(directory, "request.json"), outputPath = path.join(directory, "output.json");
  try {
    await writeFile(imagePath, image);
    await writeFile(requestPath, JSON.stringify({ image: imagePath, skipDino: true, prompts: [{ id: "refine", label: "refined selection", level: "component", box, points, sam: true, dino: false }] }));
    const { code, stderr } = await runWorker(requestPath, outputPath);
    if (code !== 0) return { ok: false as const, error: stderr || "The outline could not be updated." };
    const payload = JSON.parse(await readFile(outputPath, "utf8")) as WorkerPayload;
    const mask = payload.sam?.masks?.find(item => item.valid && item.runs.length);
    if (!mask?.bbox) return { ok: false as const, error: payload.sam?.error || "No outline was returned." };
    return { ok: true as const, bbox: mask.bbox, runs: mask.runs, width: 0, height: 0 };
  } catch (error) {
    return { ok: false as const, error: error instanceof Error ? error.message : "The outline could not be updated." };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

/** One crop through the existing frozen DINOv2 worker. Missing weights or Python return null. */
export type PinnedRegionEmbedding = { vector: number[]; modelId: string; modelVersion: string; preprocessing: string; source: "dinov2-worker"; device: string | null; checkpointSha256: string | null; checkpointVerified: boolean; modelExecution?: ModelExecution | null };
export async function embedPinnedRegion(image: Buffer, box: Region["bboxOriginal"], executionContext?: ModelExecutionContext): Promise<PinnedRegionEmbedding | null> {
  const directory = await mkdtemp(path.join(tmpdir(), "threadflo-region-dino-"));
  const imagePath = path.join(directory, "input.png");
  const requestPath = path.join(directory, "request.json");
  const outputPath = path.join(directory, "output.json");
  try {
    await writeFile(imagePath, image);
    await writeFile(requestPath, JSON.stringify({
      image: imagePath, skipSam: true, executionContext,
      prompts: [{ id: "region", label: null, level: "component", box, sam: false, dino: true }],
    }));
    const { code } = await runWorker(requestPath, outputPath);
    if (code !== 0) return null;
    const payload = JSON.parse(await readFile(outputPath, "utf8")) as WorkerPayload;
    const vector = payload.dino?.embeddings?.[0]?.vector;
    if (!payload.dino?.ok || !vector || vector.length !== 384 || vector.some(value => !Number.isFinite(value)) || !Math.hypot(...vector)) {
      if (payload.dino?.modelExecution) throw new PinnedRegionExecutionFailure(payload.dino.modelExecution);
      return null;
    }
    const checkpointVerified = payload.dino.checkpointVerified === true && payload.dino.checkpointSha256 === DINO_CHECKPOINT_SHA256;
    const modelExecution = executionContext ? verifiedModelExecution(payload.dino.modelExecution, { id: executionContext.jobId, attempt: executionContext.jobAttempt }) : null;
    return { vector, modelId: DINO_MODEL, modelVersion: DINO_VERSION, preprocessing: DINO_PREPROCESS, source: "dinov2-worker" as const, device: payload.dino.device || null, checkpointSha256: checkpointVerified ? DINO_CHECKPOINT_SHA256 : null, checkpointVerified, modelExecution };
  } catch (error) {
    if (error instanceof PinnedRegionExecutionFailure) throw error;
    return null;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

export class PinnedRegionExecutionFailure extends Error {
  constructor(public readonly modelExecution: ModelExecution) { super("model_forward_failed"); }
}

function runWorker(requestPath: string, outputPath: string, signal?: AbortSignal) {
  if(process.env.THREADFLO_PERSISTENT_MODELS==='1')return runPersistentModel('pretrained',['--request',requestPath,'--output',outputPath],signal).then(()=>({code:0,stderr:''}));
  return new Promise<{ code: number; stderr: string }>((resolve, reject) => {
    signal?.throwIfAborted();
    const child = spawn(PYTHON, [WORKER, "--request", requestPath, "--output", outputPath], { cwd: process.cwd(), env: process.env, signal, killSignal:'SIGKILL' });
    let stderr = "";
    const timer = setTimeout(() => { child.kill("SIGKILL"); resolve({ code: 1, stderr: "Pretrained worker timed out after 180s" }); }, 180_000);
    child.stderr.on("data", chunk => { stderr += chunk.toString(); });
    child.on("error", error => { clearTimeout(timer); reject(error); });
    child.on("close", code => { clearTimeout(timer); resolve({ code: code ?? 1, stderr: stderr.slice(-4000) }); });
  });
}

import { createHash, randomUUID } from "node:crypto";
import { AuthError } from "./auth";
import { captureAsset, captureDB, sourceBytes } from "./smart-capture";
import type { GarmentJob } from "./garment-queue";
import { LostGarmentLease, type WorkerContext } from "./garment-worker";
import { embedPinnedRegion, PinnedRegionExecutionFailure } from "@/lib/visual-decomposition/pretrained";
import { BASELINE_PIN } from "@/lib/vision/evaluation";
import { MODEL_EXECUTION_SCHEMA, verifiedModelExecution, type ModelExecution } from "@/lib/vision/worker-execution";
import { acceptWorkerEmbedding, featureJobKey, motifGalleryEnabled } from "@/lib/vision/motif-gallery";
import { regionCropBox, type RegionSource } from "@/lib/vision/region-specialists";
import type { OperationalActor } from "./operational/authz";

type FeatureInput = {
  kind: "motif_feature";
  businessId: string;
  userId: string;
  role: OperationalActor["role"];
  businessGroupId: string;
  isDemo: boolean;
  sessionId: string;
  observationId: string;
  revision: number;
  assetId: string;
  sha256: string;
  box: { x: number; y: number; width: number; height: number };
};

function inputOf(job: GarmentJob): FeatureInput {
  return job.job_input as FeatureInput;
}

async function loadAuthorizedSource(input: FeatureInput) {
  const actor: OperationalActor = { businessId: input.businessId, userId: input.userId, role: input.role, businessGroupId: input.businessGroupId, isDemo: input.isDemo };
  const asset = await captureAsset(actor, input.assetId);
  const { data: observation, error } = await captureDB().from("vision_region_observations").select("id,revision,review_status,geometry,image_width,image_height,original_sha256,asset_id,region_type").eq("id", input.observationId).eq("business_id", input.businessId).maybeSingle();
  if (error) throw new AuthError("The motif photograph could not be checked.", 503);
  if (!observation || observation.review_status !== "saved" || observation.revision !== input.revision || observation.original_sha256 !== input.sha256 || observation.asset_id !== input.assetId || observation.region_type !== "motif") return null;
  if (asset.status !== "stored" || asset.mode !== "product" || asset.removal_requested_at || asset.metadata?.original?.sha256 !== input.sha256) return null;
  const box = regionCropBox({ geometry: observation.geometry, width: observation.image_width, height: observation.image_height } as RegionSource);
  if (box.x !== input.box.x || box.y !== input.box.y || box.width !== input.box.width || box.height !== input.box.height) return null;
  return sourceBytes(actor, asset);
}

export async function enqueueMotifFeature(actor: OperationalActor, sessionId: string, region: RegionSource) {
  if (!motifGalleryEnabled() || region.regionType !== "motif") return null;
  const box = regionCropBox(region);
  const key = featureJobKey(region.observationId, region.revision);
  const payload = {
    kind: "motif_feature", businessId: actor.businessId, userId: actor.userId, role: actor.role, businessGroupId: actor.businessGroupId, isDemo: actor.isDemo, sessionId,
    observationId: region.observationId, revision: region.revision, assetId: region.assetId, sha256: region.originalSha256, box,
  };
  const { data, error } = await captureDB().rpc("enqueue_motif_feature_job", {
    p_id: randomUUID(), p_business: actor.businessId, p_session: sessionId, p_key: key, p_input: payload,
  });
  if (error) throw new AuthError("The motif feature could not be queued. The photograph is unchanged.", 503);
  return { jobId: data as string, jobKey: key, status: "queued" as const };
}

/** Integrated path. The HTTP request only queues this; the leased garment worker runs it. */
function assertOwned(ctx: WorkerContext) {
  if (ctx.signal.aborted) throw new LostGarmentLease();
}

export async function runMotifFeatureJob(job: GarmentJob, ctx: WorkerContext, embed: typeof embedPinnedRegion = embedPinnedRegion, load: typeof loadAuthorizedSource = loadAuthorizedSource) {
  const input = inputOf(job);
  const executionContext = { executionId: randomUUID(), jobId: job.id, jobAttempt: job.attempts };
  const missing: ModelExecution = { schema: MODEL_EXECUTION_SCHEMA, ...executionContext, ...BASELINE_PIN, checkpointSha256: null, measurement: "synchronized-forward-pass", timer: "perf_counter_ns", device: null, startedAt: null, endedAt: null, elapsedMs: null, status: "unavailable", error: "worker_measurement_unavailable" };
  const unavailable = { status: "not_run" as const, checkpointVerified: false, checkpointSha256: null, vector: null, vectorCanonical: null, modelExecution: missing, reason: "No eligible feature was published. Model execution availability is recorded separately; no synthetic feature was substituted." };
  assertOwned(ctx);
  let bytes: Buffer | null;
  try { bytes = await load(input); } catch { bytes = null; }
  assertOwned(ctx);
  if (!bytes) {
    await ctx.publish(`${job.claim_token}:complete`, { status: "needs_review", stages: [], output: { ...unavailable, reason: "The saved region changed before the model ran." } });
    return;
  }
  let embedding: Awaited<ReturnType<typeof embedPinnedRegion>>;
  try { embedding = await embed(bytes, input.box, executionContext); }
  catch (error) {
    assertOwned(ctx);
    const modelExecution = error instanceof PinnedRegionExecutionFailure ? error.modelExecution : { ...missing, error: "worker_execution_failed" };
    await ctx.publish(`${job.claim_token}:complete`, { status: "failed", error: "model_execution_failed", stages: [], output: { ...unavailable, modelExecution } });
    return;
  }
  assertOwned(ctx);
  let stillCurrent = false;
  try { stillCurrent = Boolean(await load(input)); } catch { stillCurrent = false; }
  const verified = stillCurrent && embedding?.modelExecution?.status !== "failed" ? acceptWorkerEmbedding(embedding?.vector) : null;
  if (!verified || !embedding) {
    await ctx.publish(`${job.claim_token}:complete`, { status: stillCurrent ? "failed" : "needs_review", error: stillCurrent ? "model_execution_unavailable" : null, stages: [], output: { ...unavailable, modelExecution: embedding?.modelExecution ?? missing } });
    return;
  }
  const vectorCanonical = JSON.stringify(embedding.vector);
  await ctx.publish(`${job.claim_token}:complete`, {
    status: "needs_review", stages: [],
    output: {
      ...verified, status: "extracted", vector: embedding.vector, vectorCanonical, vectorSha256: createHash("sha256").update(vectorCanonical).digest("hex"),
      checkpointSha256: embedding.checkpointVerified ? embedding.checkpointSha256 : null, checkpointVerified: embedding.checkpointVerified === true, box: input.box,
      modelExecution: verifiedModelExecution(embedding.modelExecution, { id: job.id, attempt: job.attempts }) ?? missing,
      reason: embedding.checkpointVerified ? "The loaded DINOv2 checkpoint matched the pinned checksum." : "The model pin was declared. The checkpoint file was not loaded, so it is not verified.",
    },
  });
}

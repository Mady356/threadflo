import { randomUUID } from "node:crypto";
import { AuthError } from "./auth";
import { captureAsset, captureDB, sourceBytes } from "./smart-capture";
import type { GarmentJob } from "./garment-queue";
import type { WorkerContext } from "./garment-worker";
import { embedPinnedRegion } from "@/lib/visual-decomposition/pretrained";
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
export async function runMotifFeatureJob(job: GarmentJob, ctx: WorkerContext, embed: typeof embedPinnedRegion = embedPinnedRegion, load: typeof loadAuthorizedSource = loadAuthorizedSource) {
  const input = inputOf(job);
  const unavailable = { status: "not_run" as const, checkpointVerified: false, vector: null, reason: "DINOv2 ViT-S/14 did not run. No synthetic feature was substituted." };
  let bytes: Buffer | null;
  try { bytes = await load(input); } catch { bytes = null; }
  if (!bytes) {
    await ctx.publish(`${job.claim_token}:complete`, { status: "needs_review", stages: [], output: { ...unavailable, reason: "The saved region changed before the model ran." } });
    return;
  }
  const embedding = await embed(bytes, input.box);
  let stillCurrent = false;
  try { stillCurrent = Boolean(await load(input)); } catch { stillCurrent = false; }
  const verified = stillCurrent ? acceptWorkerEmbedding(embedding?.vector) : null;
  if (!verified) {
    await ctx.publish(`${job.claim_token}:complete`, { status: "needs_review", stages: [], output: unavailable });
    return;
  }
  await ctx.publish(`${job.claim_token}:complete`, {
    status: "needs_review", stages: [],
    output: { ...verified, status: "extracted", checkpointSha256: null, vector: embedding?.vector, reason: "Declared model pin. The loaded checkpoint checksum was not verified." },
  });
}

import { randomUUID } from "node:crypto";
import { AuthError } from "./auth";
import { captureAsset, captureDB, captureTarget, sourceBytes } from "./smart-capture";
import { captureActor } from "./vision-capture-session";
import { enqueueMotifFeature } from "./motif-feature-job";
import { exceptionAuthority } from "@/lib/vision/capture-session";
import {
  DINO_MODEL, DINO_VERSION, GALLERY_ID, GALLERY_VERSION, analyseRegion, evidenceHash, regionSpecialistsEnabled,
  type RegionSource, type SpecialistReport,
} from "@/lib/vision/region-specialists";

const KEY = /^[A-Za-z0-9:_-]{8,80}$/;

function enabled() {
  if (!regionSpecialistsEnabled()) throw new AuthError("Region specialists are not enabled.", 404);
}

function fail(error: { message?: string } | null) {
  const message = error?.message || "";
  if (!error) return;
  if (/region_denied/.test(message)) throw new AuthError("This photograph is outside your capture session.", 403);
  if (/session_not_found|region_source/.test(message)) throw new AuthError("Use the current stored photograph for this session.", 404);
  if (/region_scope|invalid_evidence|attributes_accepted/.test(message)) throw new AuthError("This specialist result does not match the saved region.", 400);
  if (/idempotency_conflict/.test(message)) throw new AuthError("This specialist request was already saved with different evidence.", 409);
  throw new AuthError("The specialist evidence could not be saved. The photograph and region are unchanged.", 503);
}

async function gate(actor: Awaited<ReturnType<typeof captureActor>>, sessionId: string) {
  enabled();
  const { data, error } = await captureDB().from("vision_capture_sessions").select("id,user_id,entity_id,target_type,target_id,line_id,workflow").eq("id", sessionId).eq("business_id", actor.businessId).maybeSingle();
  fail(error);
  if (!data || data.workflow === "abandoned") throw new AuthError("Use the current stored photograph for this session.", 404);
  await captureTarget(actor, { entity: data.entity_id, mode: "product", targetType: data.target_type, targetId: data.target_id, lineId: data.line_id || undefined });
  const owner = data.user_id === actor.userId;
  if (!owner && (!exceptionAuthority(actor.role) || data.target_type === "draft")) throw new AuthError("This photograph is outside your capture session.", 403);
  return data;
}

export async function listSpecialistEvidence(actor: Awaited<ReturnType<typeof captureActor>>, sessionId: string) {
  await gate(actor, sessionId);
  const { data, error } = await captureDB().rpc("list_vision_region_specialists", { p_business: actor.businessId, p_actor: actor.userId, p_role: actor.role, p_session: sessionId });
  fail(error);
  return data;
}

export async function runRegionSpecialist(actor: Awaited<ReturnType<typeof captureActor>>, sessionId: string, body: { observationId?: string; idempotencyKey?: string }) {
  const session = await gate(actor, sessionId);
  if (!body.observationId || !body.idempotencyKey || !KEY.test(body.idempotencyKey)) throw new AuthError("This specialist result does not match the saved region.", 400);
  const { data, error } = await captureDB().from("vision_region_observations").select("id,revision,region_type,review_status,geometry,asset_id,generation,asset_version,original_sha256,orientation,image_width,image_height,business_id").eq("id", body.observationId).eq("business_id", actor.businessId).eq("session_id", sessionId).maybeSingle();
  fail(error);
  if (!data) throw new AuthError("Use the current stored photograph for this session.", 404);
  const asset = await captureAsset(actor, data.asset_id);
  const link = await captureDB().from("vision_capture_session_assets").select("generation,asset_version,original_sha256,active").eq("session_id", sessionId).eq("business_id", actor.businessId).eq("asset_id", data.asset_id).eq("active", true).maybeSingle();
  fail(link.error);
  const current = link.data;
  const region: RegionSource = {
    businessId: actor.businessId, observationId: data.id, revision: data.revision, regionType: data.region_type, reviewStatus: data.review_status,
    geometry: data.geometry, assetId: data.asset_id, generation: data.generation, version: data.asset_version, originalSha256: data.original_sha256,
    orientation: data.orientation || 1, width: data.image_width, height: data.image_height,
    active: Boolean(current && current.active && current.generation === data.generation && current.asset_version === data.asset_version && current.original_sha256 === data.original_sha256 && asset.version === data.asset_version && asset.metadata?.original?.sha256 === data.original_sha256),
    stored: asset.status === "stored" && asset.mode === "product" && !asset.removal_requested_at, mode: asset.mode, removalPending: Boolean(asset.removal_requested_at),
  };
  let image: Buffer | undefined;
  try { image = await sourceBytes(actor, asset); } catch (cause) { if (!(cause instanceof AuthError) || cause.status !== 409) throw cause; }
  const report = await analyseRegion({
    businessId: actor.businessId, region, image,
    gallery: { id: GALLERY_ID, version: GALLERY_VERSION, validated: false, entries: [] },
  });
  if (report.refused || report.attributesAccepted || report.motifIdentityAccepted || report.modifiesOperations) throw new AuthError("This specialist result does not match the saved region.", 409);
  const { data: saved, error: saveError } = await captureDB().rpc("save_vision_region_specialist", {
    p_id: randomUUID(), p_business: actor.businessId, p_actor: actor.userId, p_role: actor.role, p_session: session.id,
    p_observation: region.observationId, p_revision: region.revision, p_key: body.idempotencyKey,
    p_model: DINO_MODEL, p_model_version: DINO_VERSION, p_gallery: GALLERY_ID, p_gallery_version: GALLERY_VERSION,
    p_evidence_sha: evidenceHash(report), p_evidence: report,
  });
  fail(saveError);
  const featureJob = image && region.regionType === "motif" ? await enqueueMotifFeature(actor, session.id, region) : null;
  return { evidence: saved as SpecialistReport, featureJob };
}

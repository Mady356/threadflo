import { randomUUID } from "node:crypto";
import { AuthError } from "./auth";
import { captureDB } from "./smart-capture";
import { captureActor } from "./vision-capture-session";
import { guidedCaptureEnabled } from "@/lib/vision/guided-capture";
import { COORDINATE_SPACE, REGION_KINDS, geometryError, type RegionGeometry, type RegionKind } from "@/lib/vision/region-geometry";

const KEY = /^[A-Za-z0-9:_-]{8,80}$/;

function enabled() {
  if (!guidedCaptureEnabled()) throw new AuthError("Specialist capture is not enabled.", 404);
}

function fail(error: { message?: string } | null) {
  const message = error?.message || "";
  if (!error) return;
  if (/region_denied/.test(message)) throw new AuthError("This photograph is outside your capture session.", 403);
  if (/session_not_found|region_source/.test(message)) throw new AuthError("Use the current stored photograph for this session.", 404);
  if (/revision_conflict/.test(message)) throw new AuthError("This region changed. Reload it before saving.", 409);
  if (/invalid_geometry|idempotency_conflict/.test(message)) throw new AuthError("The region does not fit the photograph.", 400);
  throw new AuthError("The region could not be saved. The original photograph is unchanged.", 503);
}

async function call<T>(name: string, args: Record<string, unknown>) {
  const { data, error } = await captureDB().rpc(name, args);
  fail(error);
  return data as T;
}

export async function listRegions(actor: Awaited<ReturnType<typeof captureActor>>, sessionId: string) {
  enabled();
  return call("list_vision_regions", { p_business: actor.businessId, p_actor: actor.userId, p_role: actor.role, p_session: sessionId });
}

export async function saveRegion(actor: Awaited<ReturnType<typeof captureActor>>, sessionId: string, body: {
  assetId?: string; generation?: number; version?: number; sha256?: string; regionType?: string;
  geometry?: RegionGeometry; width?: number; height?: number; orientation?: number; label?: string | null;
  supersedesId?: string | null; baseRevision?: number | null; idempotencyKey?: string;
}) {
  enabled();
  const regionType = body.regionType as RegionKind;
  if (!REGION_KINDS.includes(regionType) || geometryError(body.geometry) || !body.assetId || !body.idempotencyKey || !KEY.test(body.idempotencyKey)) {
    throw new AuthError("The region does not fit the photograph.", 400);
  }
  if (![1, 3, 6, 8].includes(body.orientation || 0) || !(body.width && body.width > 0) || !(body.height && body.height > 0)) {
    throw new AuthError("The region does not fit the photograph.", 400);
  }
  return call("save_vision_region", {
    p_id: randomUUID(), p_business: actor.businessId, p_actor: actor.userId, p_role: actor.role, p_session: sessionId,
    p_asset: body.assetId, p_generation: body.generation, p_version: body.version, p_sha: body.sha256, p_type: regionType,
    p_geometry: body.geometry, p_width: body.width, p_height: body.height, p_orientation: body.orientation, p_label: body.label || null,
    p_supersedes: body.supersedesId || null, p_base_revision: body.baseRevision || null, p_key: body.idempotencyKey,
  });
}

export async function removeRegion(actor: Awaited<ReturnType<typeof captureActor>>, sessionId: string, regionId: string, revision: number) {
  enabled();
  return call("remove_vision_region", { p_business: actor.businessId, p_actor: actor.userId, p_role: actor.role, p_session: sessionId, p_region: regionId, p_revision: revision });
}

export { COORDINATE_SPACE };

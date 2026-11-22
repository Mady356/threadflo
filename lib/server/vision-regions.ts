import { randomUUID } from "node:crypto";
import { AuthError } from "./auth";
import { UUID } from "./sales-workspace";
import { captureAsset, captureCheck, captureDB, captureTarget } from "./smart-capture";
import { captureActor } from "./vision-capture-session";
import { exceptionAuthority } from "@/lib/vision/capture-session";
import { guidedCaptureEnabled } from "@/lib/vision/guided-capture";
import { COORDINATE_SPACE, REGION_KINDS, geometryError, uprightSize, type RegionGeometry, type RegionKind } from "@/lib/vision/region-geometry";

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

async function gate(actor: Awaited<ReturnType<typeof captureActor>>, sessionId: string, write: boolean) {
  enabled();
  const {data, error} = await captureDB().from("vision_capture_sessions").select("id,user_id,entity_id,target_type,target_id,line_id").eq("id", sessionId).eq("business_id", actor.businessId).maybeSingle();
  fail(error);
  if (!data) throw new AuthError("Use the current stored photograph for this session.", 404);
  await captureTarget(actor, {entity: data.entity_id, mode: "product", targetType: data.target_type, targetId: data.target_id, lineId: data.line_id || undefined});
  const owner = data.user_id === actor.userId;
  if (!owner && !exceptionAuthority(actor.role)) throw new AuthError("This photograph is outside your capture session.", 403);
  if (write && !owner && data.target_type === "draft") throw new AuthError("This photograph is outside your capture session.", 403);
  return data;
}

/** A reviewer may open a product photograph already bound to a session in an entity they can access. */
export async function reviewCaptureAsset(actor: Awaited<ReturnType<typeof captureActor>>, id: string) {
  if (!exceptionAuthority(actor.role) || !UUID.test(id)) throw new AuthError("Asset not found.", 404);
  const row = captureCheck(await captureDB().from("capture_assets").select("*").eq("id", id).eq("business_id", actor.businessId).maybeSingle());
  if (!row || row.removal_requested_at || row.mode !== "product" || row.status !== "stored") throw new AuthError("Asset not found.", 404);
  const links = captureCheck(await captureDB().from("vision_capture_session_assets").select("session_id").eq("business_id", actor.businessId).eq("asset_id", id).limit(1));
  const session = links[0]
    ? captureCheck(await captureDB().from("vision_capture_sessions").select("entity_id,target_type,target_id,line_id").eq("id", links[0].session_id).eq("business_id", actor.businessId).maybeSingle())
    : null;
  if (!session || session.entity_id !== row.entity_id || session.target_type !== row.target_type || session.target_id !== row.target_id || (session.line_id || null) !== (row.line_id || null)) {
    throw new AuthError("Asset not found.", 404);
  }
  await captureTarget(actor, {entity: row.entity_id, mode: "product", targetType: row.target_type, targetId: row.target_id, lineId: row.line_id || undefined});
  return row;
}

export async function listRegions(actor: Awaited<ReturnType<typeof captureActor>>, sessionId: string) {
  await gate(actor, sessionId, false);
  return call("list_vision_regions", { p_business: actor.businessId, p_actor: actor.userId, p_role: actor.role, p_session: sessionId });
}

export async function saveRegion(actor: Awaited<ReturnType<typeof captureActor>>, sessionId: string, body: {
  assetId?: string; generation?: number; version?: number; sha256?: string; regionType?: string;
  geometry?: RegionGeometry; width?: number; height?: number; orientation?: number; label?: string | null;
  supersedesId?: string | null; baseRevision?: number | null; idempotencyKey?: string;
}) {
  const session = await gate(actor, sessionId, true);
  const regionType = body.regionType as RegionKind;
  if (!REGION_KINDS.includes(regionType) || geometryError(body.geometry) || !body.assetId || !body.idempotencyKey || !KEY.test(body.idempotencyKey)) {
    throw new AuthError("The region does not fit the photograph.", 400);
  }
  const asset = await captureAsset(actor, body.assetId);
  const original = asset.metadata?.original;
  const size = uprightSize(original?.width_px, original?.height_px, asset.orientation || 1);
  if (asset.mode !== "product" || asset.status !== "stored" || asset.removal_requested_at || !size
    || asset.entity_id !== session.entity_id || asset.target_type !== session.target_type || asset.target_id !== session.target_id || (asset.line_id || null) !== (session.line_id || null)
    || original?.sha256 !== body.sha256 || body.width !== size.width || body.height !== size.height || body.orientation !== (asset.orientation || 1)) {
    throw new AuthError("Use the current stored photograph for this session.", 404);
  }
  return call("save_vision_region", {
    p_id: randomUUID(), p_business: actor.businessId, p_actor: actor.userId, p_role: actor.role, p_session: sessionId,
    p_asset: body.assetId, p_generation: body.generation, p_version: body.version, p_sha: body.sha256, p_type: regionType,
    p_geometry: body.geometry, p_width: body.width, p_height: body.height, p_orientation: body.orientation, p_label: body.label || null,
    p_supersedes: body.supersedesId || null, p_base_revision: body.baseRevision || null, p_key: body.idempotencyKey,
  });
}

export async function removeRegion(actor: Awaited<ReturnType<typeof captureActor>>, sessionId: string, regionId: string, revision: number) {
  await gate(actor, sessionId, true);
  return call("remove_vision_region", { p_business: actor.businessId, p_actor: actor.userId, p_role: actor.role, p_session: sessionId, p_region: regionId, p_revision: revision });
}

export { COORDINATE_SPACE };

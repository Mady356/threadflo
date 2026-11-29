import sharp from "sharp";
import { createHash } from "node:crypto";
import { AuthError } from "./auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { EVIDENCE_BUCKET } from "./vision-storage";
import { sniffedMime } from "./invoice-upload";
import {
  validateCapture,
  type CaptureAsset,
} from "@/lib/smart-capture/validation";
import type { OperationalActor } from "./operational/authz";
type Target = {
  entity: string;
  order: string;
  line: string;
  asset: string;
  size: number;
  mime: string;
  action: "reserve" | "finish";
};
/** Called only after the Sales route has authorized this exact entity/target.
 * Sales reference storage is separate from permission to run product analysis;
 * it neither impersonates another role nor broadens Vision's authorization. */
export async function salesReferenceUpload(
  actor: OperationalActor,
  target: Target,
  db = createSupabaseAdminClient(),
) {
  const existing = await db
    .from("capture_assets")
    .select("*")
    .eq("id", target.asset)
    .maybeSingle();
  if (existing.error)
    throw new AuthError("Could not check the original photo upload.", 503);
  let row = existing.data;
  if (
    row &&
    (row.business_id !== actor.businessId ||
      row.user_id !== actor.userId ||
      row.entity_id !== target.entity ||
      !(row.target_type === "sales_order_reference" || row.target_type === "draft") ||
      row.target_id !== target.order ||
      row.line_id !== target.line ||
      row.expected_size !== target.size ||
      row.expected_mime !== target.mime ||
      row.removal_requested_at)
  )
    throw new AuthError(
      "The original photo upload has different contents or access.",
      409,
    );
  if (!row) {
    if (target.action !== "reserve")
      throw new AuthError("The original photo reservation is not found.", 404);
    const record = {
      id: target.asset,
      business_id: actor.businessId,
      user_id: actor.userId,
      entity_id: target.entity,
      mode: "product",
      target_type: "sales_order_reference",
      target_id: target.order,
      line_id: target.line,
      page_id: target.asset,
      version: 1,
      capture_method: "upload",
      original_path: `business/${actor.businessId}/capture/${target.asset}/original`,
      expected_size: target.size,
      expected_mime: target.mime,
    };
    const reserved = await db.rpc("reserve_capture_asset", {
      p_record: record,
    });
    if (reserved.error)
      throw new AuthError(
        "Photo reservation not confirmed. Retry this original upload.",
        503,
      );
    if (!reserved.data)
      throw new AuthError(
        "Daily photo storage limit reached. Keep the original and retry later.",
        429,
      );
    row = { ...record, status: "uploading" };
  }
  if (row.status === "stored") return { id: row.id, status: "stored" };
  if (row.status !== "uploading")
    throw new AuthError("Original photo is unavailable for this upload.", 409);
  if (target.action === "reserve") {
    const signed = await db.storage
      .from(EVIDENCE_BUCKET)
      .createSignedUploadUrl(row.original_path, { upsert: false });
    if (signed.error || !signed.data)
      throw new AuthError("Could not renew this original photo upload.", 503);
    return {
      id: row.id,
      status: "uploading",
      bucket: EVIDENCE_BUCKET,
      path: row.original_path,
      token: signed.data.token,
    };
  }
  const stored = await db.storage
    .from(EVIDENCE_BUCKET)
    .download(row.original_path);
  if (stored.error || !stored.data)
    throw new AuthError(
      "Photo has not reached storage. Retry this same original.",
      409,
    );
  const bytes = Buffer.from(await stored.data.arrayBuffer()),
    mime = sniffedMime(bytes);
  if (bytes.length !== target.size || mime !== target.mime)
    throw new AuthError(
      "Stored photo does not match its declared type or size.",
      400,
    );
  const image = await sharp(bytes, {
    limitInputPixels: 60_000_000,
    failOn: "error",
  }).metadata();
  if (!image.width || !image.height)
    throw new AuthError("Original photo cannot be decoded.", 400);
  const metadata: CaptureAsset = {
    schema_version: "1.0.0",
    asset_id: row.id,
    organisation_id: actor.businessId,
    mode: "product",
    origin: "upload",
    original: {
      storage_key: row.original_path,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      byte_size: bytes.length,
      mime_type: mime,
      width_px: image.width,
      height_px: image.height,
    },
    original_page_count: null,
    created_at: row.created_at || new Date().toISOString(),
    created_by_user_id: actor.userId,
    derivatives: [],
    quality_findings: [],
  };
  validateCapture(metadata);
  const saved = await db
    .from("capture_assets")
    .update({ status: "stored", metadata, orientation: image.orientation || 1 })
    .eq("id", row.id)
    .eq("business_id", actor.businessId)
    .eq("user_id", actor.userId)
    .eq("status", "uploading");
  if (saved.error)
    throw new AuthError(
      "Photo verification not confirmed. Retry this original upload.",
      503,
    );
  return { id: row.id, status: "stored" };
}

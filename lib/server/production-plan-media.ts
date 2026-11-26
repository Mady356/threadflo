import { createHash } from "node:crypto";
import { AuthError } from "./auth";
import {
  productionAccess,
  productionLimitedRows,
  productionLocalDB,
} from "./production-workspace";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import type { OperationalActor } from "./operational/authz";
import { UUID } from "./sales-workspace";
import { sniffedMime } from "./invoice-upload";

export const PLAN_MEDIA_BUCKET = "threadflo-production-private";
export const PLAN_MEDIA_LIMIT = 10 * 1024 * 1024;
/** Verify the container signature, not the supplied filename or extension.
 * These files are private evidence, never executable or model input. */
export function productionMediaType(bytes: Buffer, declared: string) {
  const image = sniffedMime(bytes);
  if (image)
    return { mime: image, kind: image === "application/pdf" ? "pdf" : "image" };
  if (bytes.length < 12) return null;
  const head = bytes.subarray(0, 4).toString();
  if (head === "RIFF" && bytes.subarray(8, 12).toString() === "WAVE")
    return { mime: "audio/wav", kind: "voice" };
  if (head === "OggS") return { mime: "audio/ogg", kind: "voice" };
  if (
    head.startsWith("ID3") ||
    (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)
  )
    return { mime: "audio/mpeg", kind: "voice" };
  if (
    bytes.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])) &&
    ["video/webm", "audio/webm"].includes(declared)
  )
    return {
      mime: declared,
      kind: declared.startsWith("audio/") ? "voice" : "video",
    };
  if (bytes.subarray(4, 8).toString() === "ftyp") {
    const brand = bytes.subarray(8, 12).toString();
    if (["M4A ", "M4B "].includes(brand))
      return { mime: "audio/mp4", kind: "voice" };
    if (brand === "qt  ") return { mime: "video/quicktime", kind: "video" };
    if (["isom", "iso2", "mp41", "mp42", "avc1", "M4V "].includes(brand))
      return {
        mime: declared === "audio/mp4" ? "audio/mp4" : "video/mp4",
        kind: declared === "audio/mp4" ? "voice" : "video",
      };
  }
  return null;
}
export async function stagePlanMedia(
  actor: OperationalActor,
  entity: string,
  order: string,
  id: string,
  file: File,
) {
  await productionAccess(actor, entity, "save");
  if (
    !UUID.test(order) ||
    !UUID.test(id) ||
    file.size <= 0 ||
    file.size > PLAN_MEDIA_LIMIT
  )
    throw new AuthError(
      "Choose a photo, PDF, video or voice file up to 10 MB.",
      400,
    );
  const bytes = Buffer.from(await file.arrayBuffer()),
    type = productionMediaType(bytes, file.type);
  if (!type)
    throw new AuthError(
      "Unsupported reference. Use JPEG, PNG, WebP, PDF, MP4, MOV, WebM, M4A, MP3, WAV or Ogg.",
      400,
    );
  const digest = createHash("sha256").update(bytes).digest("hex");
  const [prior] = await productionLimitedRows(
    "media_assets",
    { id, business_group_id: actor.businessGroupId },
    { limit: 1 },
  );
  const response = (asset: any) => ({
    id: asset.id,
    name: asset.file_name,
    mime: asset.mime_type,
    kind: asset.media_type,
    url: `/api/production/orders/media?${new URLSearchParams({ entity, order, id })}`,
  });
  if (prior) {
    if (
      prior.uploaded_by !== actor.userId ||
      prior.metadata?.productionPlan !== order ||
      prior.metadata?.entity !== entity ||
      prior.metadata?.sha256 !== digest
    )
      throw new AuthError(
        "Reference upload identity was reused. Keep the original file.",
        409,
      );
    return response(prior);
  }
  // New-plan uploads are staged under the real future plan UUID, never a fake
  // job. Existing plans only accept media while unissued and independently owned.
  const [plan] = await productionLimitedRows(
    "production_orders",
    { id: order },
    { limit: 1 },
  );
  if (
    plan &&
    (plan.business_id !== actor.businessId || plan.company_entity_id !== entity)
  )
    throw new AuthError("Plan unavailable.", 404);
  if (plan) {
    const doc = plan.document;
    if (
      doc.sourceOrderId ||
      doc.sourceVisitId ||
      doc.sourceAllocations ||
      doc.status !== "planned"
    )
      throw new AuthError(
        "Original source instructions are immutable. Use its approved amendment workflow.",
        409,
      );
    const local = productionLocalDB();
    const issued = local
      ? (
          await local.query(
            "select 1 from production_jobs where business_group_id=$1 and company_entity_id=$2 and workspace->'orderGroups' @> $3::jsonb limit 1",
            [
              actor.businessGroupId,
              entity,
              JSON.stringify([{ orderId: order }]),
            ],
          )
        ).rows
      : (
          await createSupabaseAdminClient()
            .from("production_jobs")
            .select("id")
            .eq("business_group_id", actor.businessGroupId)
            .eq("company_entity_id", entity)
            .contains("workspace", { orderGroups: [{ orderId: order }] })
            .limit(1)
        ).data;
    if (!issued || issued.length)
      throw new AuthError(
        "Issued instructions cannot be changed through plan upload.",
        409,
      );
  }
  const asset = await persistProductionEvidence(
    actor,
    entity,
    id,
    file,
    bytes,
    type,
    { productionPlan: order },
    `production-plans/${order}`,
  );
  return response(asset);
}
export async function persistProductionEvidence(
  actor: OperationalActor,
  entity: string,
  id: string,
  file: File,
  bytes: Buffer,
  type: { mime: string; kind: string },
  context: Record<string, string>,
  folder: string,
) {
  const path = `business/${actor.businessId}/${folder}/${id}`,
    local = productionLocalDB(),
    asset = {
      id,
      business_group_id: actor.businessGroupId,
      uploaded_by: actor.userId,
      media_type: type.kind,
      storage_url: path,
      file_name:
        file.name.replace(/[\r\n\u0000]/g, "").slice(0, 160) || "Reference",
      mime_type: type.mime,
      file_size: bytes.length,
      purpose: "job_issue",
      source: "upload",
      metadata: {
        ...context,
        entity,
        bucket: PLAN_MEDIA_BUCKET,
        objectPath: path,
        sha256: createHash("sha256").update(bytes).digest("hex"),
        ...(local ? { localFixtureBytes: bytes.toString("base64") } : {}),
      },
    };
  if (local)
    await local.query(
      "insert into media_assets(id,business_group_id,uploaded_by,media_type,storage_url,file_name,mime_type,file_size,purpose,source,metadata) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
      Object.values(asset),
    );
  else {
    const admin = createSupabaseAdminClient(),
      stored = await admin.storage
        .from(PLAN_MEDIA_BUCKET)
        .upload(path, bytes, { contentType: type.mime, upsert: false });
    if (stored.error) {
      // A prior upload can have succeeded even if its reply was lost. Reuse
      // only exactly the same private object bytes; never overwrite it.
      const prior = await admin.storage.from(PLAN_MEDIA_BUCKET).download(path);
      if (
        prior.error ||
        !prior.data ||
        createHash("sha256")
          .update(Buffer.from(await prior.data.arrayBuffer()))
          .digest("hex") !== asset.metadata.sha256
      )
        throw new AuthError(
          "Private upload was not confirmed. Retry the original file.",
          503,
        );
    }
    const result = await admin.from("media_assets").insert(asset);
    if (result.error) {
      // Never remove bytes after an uncertain metadata response: that insert
      // might have committed. The same UUID recovers its authoritative row.
      const confirmed = await admin
        .from("media_assets")
        .select("id,uploaded_by,storage_url,metadata")
        .eq("id", id)
        .eq("business_group_id", actor.businessGroupId)
        .maybeSingle();
      if (
        !confirmed.error &&
        confirmed.data?.uploaded_by === actor.userId &&
        confirmed.data.storage_url === path &&
        confirmed.data.metadata?.sha256 === asset.metadata.sha256
      )
        return asset;
      throw new AuthError(
        "Private reference metadata was not confirmed. Retry the original file.",
        503,
      );
    }
  }
  return asset;
}

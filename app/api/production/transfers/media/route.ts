import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import {
  productionActor,
  productionAccess,
  productionLimitedRows,
  productionLocalDB,
} from "@/lib/server/production-workspace";
import {
  productionMediaType,
  persistProductionEvidence,
  PLAN_MEDIA_LIMIT,
  PLAN_MEDIA_BUCKET,
} from "@/lib/server/production-plan-media";
import { boundedBody } from "@/lib/server/vision-storage";
import { UUID } from "@/lib/server/sales-workspace";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
export const runtime = "nodejs";
async function scope(request: Request) {
  const actor = await productionActor(request),
    q = new URL(request.url).searchParams,
    entity = q.get("entity") || "",
    transfer = q.get("transfer") || "";
  await productionAccess(
    actor,
    entity,
    request.method === "POST" ? "move" : "read",
  );
  if (!UUID.test(transfer)) throw new AuthError("Transfer unavailable.", 404);
  const [row] = await productionLimitedRows(
    "godown_transfers",
    { id: transfer, business_id: actor.businessId, company_entity_id: entity },
    { limit: 1 },
  );
  if (!row || row.status === "draft")
    throw new AuthError("Recorded transfer unavailable.", 404);
  return { actor, entity, transfer, row };
}
export async function POST(request: Request) {
  try {
    const { actor, entity, transfer, row } = await scope(request);
    const form = await (
        await boundedBody(request, PLAN_MEDIA_LIMIT + 65536)
      ).formData(),
      file = form.get("file"),
      id = String(form.get("id") || "");
    if (
      !(file instanceof File) ||
      !UUID.test(id) ||
      file.size <= 0 ||
      file.size > PLAN_MEDIA_LIMIT
    )
      throw new AuthError("Choose a photo up to 10 MB.", 400);
    const bytes = Buffer.from(await file.arrayBuffer()),
      type = productionMediaType(bytes, file.type);
    if (type?.kind !== "image")
      throw new AuthError("Choose a JPEG, PNG or WebP photo.", 400);
    const [prior] = await productionLimitedRows(
      "media_assets",
      { id, business_group_id: actor.businessGroupId },
      { limit: 1 },
    );
    if (
      prior &&
      (prior.uploaded_by !== actor.userId ||
        prior.metadata?.productionTransfer !== transfer ||
        prior.metadata?.entity !== entity ||
        prior.metadata?.sha256 !==
          createHash("sha256").update(bytes).digest("hex"))
    )
      throw new AuthError("Original upload identity changed.", 409);
    if (!prior && row.status !== "in_transit")
      throw new AuthError(
        "This transfer no longer has an open discrepancy.",
        409,
      );
    const asset =
      prior ||
      (await persistProductionEvidence(
        actor,
        entity,
        id,
        file,
        bytes,
        type,
        { productionTransfer: transfer },
        `production-transfers/${transfer}`,
      ));
    return NextResponse.json(
      { id: asset.id, name: asset.file_name },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    return authErrorResponse(error);
  }
}
export async function GET(request: Request) {
  try {
    const { actor, entity, transfer, row } = await scope(request),
      id = new URL(request.url).searchParams.get("id") || "";
    if (!UUID.test(id)) throw new AuthError("Photo unavailable.", 404);
    const [asset] = await productionLimitedRows(
      "media_assets",
      { id, business_group_id: actor.businessGroupId },
      { limit: 1 },
    );
    if (
      asset?.metadata?.entity !== entity ||
      asset?.metadata?.productionTransfer !== transfer ||
      asset.metadata?.bucket !== PLAN_MEDIA_BUCKET ||
      asset.media_type !== "image"
    )
      throw new AuthError("Photo unavailable.", 404);
    if (
      !(row.document.discrepancies || []).some((entry: any) =>
        entry.attachmentIds?.includes(id),
      ) &&
      !(row.status === "in_transit" && asset.uploaded_by === actor.userId)
    )
      throw new AuthError("Photo unavailable.", 404);
    const bytes = productionLocalDB()
      ? Buffer.from(asset.metadata.localFixtureBytes || "", "base64")
      : await createSupabaseAdminClient()
          .storage.from(PLAN_MEDIA_BUCKET)
          .download(asset.storage_url)
          .then(async (result) => {
            if (result.error || !result.data)
              throw new AuthError("Private photo unavailable.", 503);
            return new Uint8Array(await result.data.arrayBuffer());
          });
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        "Content-Type": asset.mime_type,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
      },
    });
  } catch (error) {
    return authErrorResponse(error);
  }
}

import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import {
  salesActor,
  allowedEntities,
  UUID,
} from "@/lib/server/sales-workspace";
import { captureDB } from "@/lib/server/smart-capture";
import { EVIDENCE_BUCKET } from "@/lib/server/vision-storage";
import { salesDatabase } from "@/lib/server/sales-database";
import { boundedBody } from "@/lib/server/vision-storage";
import { salesReferenceUpload } from "@/lib/server/sales-reference-uploads";
import { orderReferenceReader } from "@/lib/server/sales-reference-access";
export async function GET(request: Request) {
  try {
    const q = new URL(request.url).searchParams,
      entity = q.get("entity") || "",
      order = q.get("order") || "",
      line = q.get("line") || "",
      asset = q.get("asset") || "";
    const {actor,production}=await orderReferenceReader(request,{entity,order,line,asset},"photo");
    if (
      ![entity, order, line, asset].every((id) => UUID.test(id))
    )
      throw new AuthError("Reference not available.", 404);
    const db = captureDB(),
      stored = await db
        .from("capture_assets")
        .select(
          "id,business_id,user_id,entity_id,target_id,target_type,line_id,status,original_path,metadata,removal_requested_at",
        )
        .eq("id", asset)
        .eq("business_id", actor.businessId)
        .eq("entity_id", entity)
        .maybeSingle();
    const row = stored.data;
    if (
      stored.error ||
      !row ||
      row.status !== "stored" ||
      row.removal_requested_at ||
      !(row.target_type === "sales_order_reference" || row.target_type === "draft") ||
      row.target_id !== order ||
      row.line_id !== line
    )
      throw new AuthError("Reference not available.", 404);
    if (!production && row.user_id !== actor.userId) {
      const proof = await salesDatabase()
        .from("sales_order_reference_assets")
        .select("asset_id")
        .eq("business_id", actor.businessId)
        .eq("company_entity_id", entity)
        .eq("order_id", order)
        .eq("line_id", line)
        .eq("asset_id", asset)
        .maybeSingle();
      if (proof.error || !proof.data)
        throw new AuthError("Reference not available.", 404);
    }
    const signed = await db.storage
      .from(EVIDENCE_BUCKET)
      .createSignedUrl(row.original_path, 60);
    if (signed.error || !signed.data)
      throw new AuthError("Saved reference temporarily unavailable.", 503);
    return NextResponse.redirect(signed.data.signedUrl, {
      status: 307,
      headers: {
        "Cache-Control": "private, no-store",
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (e) {
    return authErrorResponse(e);
  }
}
export async function POST(request: Request) {
  try {
    if (
      request.headers.get("origin") &&
      request.headers.get("origin") !== new URL(request.url).origin
    )
      throw new AuthError("Request not allowed.", 403);
    const actor = await salesActor(true),
      body = await (await boundedBody(request, 8192)).json();
    if (
      ![body.entity, body.order, body.line, body.asset].every(
        (id) => typeof id === "string" && UUID.test(id),
      ) ||
      !(await allowedEntities(actor)).includes(body.entity)
    )
      throw new AuthError("Reference upload not authorised.", 403);
    if (
      !["reserve", "finish"].includes(body.action) ||
      !Number.isSafeInteger(body.size) ||
      body.size <= 0 ||
      body.size > 25 * 1024 * 1024 ||
      !["image/jpeg", "image/png", "image/webp"].includes(body.mime)
    )
      throw new AuthError(
        "Choose an original JPEG, PNG or WebP photo up to 25 MB.",
        400,
      );
    return NextResponse.json(await salesReferenceUpload(actor, body), {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (e) {
    return authErrorResponse(e);
  }
}

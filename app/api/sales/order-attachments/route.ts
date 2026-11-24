import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import {
  salesActor,
  allowedEntities,
  UUID,
} from "@/lib/server/sales-workspace";
import { salesDatabase, salesLocalDB } from "@/lib/server/sales-database";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { boundedBody } from "@/lib/server/vision-storage";
import { validOrderAttachment } from "@/lib/threadflo/sales-order-attachments";
import { verifyOrderAttachment } from "@/lib/server/sales-order-attachments";
import { orderReferenceReader } from "@/lib/server/sales-reference-access";
import {
  executionAttachmentActor,
  executionAttachmentCapability,
  assertExecutionUpload,
} from "@/lib/server/production-execution-attachments";
import { productionActor } from "@/lib/server/production-workspace";
const bucket = "threadflo-sales-private",
  headers = {
    "Cache-Control": "private, no-store",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
  };
function origin(request: Request) {
  if (
    request.headers.get("origin") &&
    request.headers.get("origin") !== new URL(request.url).origin
  )
    throw new AuthError("Request not allowed.", 403);
}
async function target(request: Request, write = false) {
  const q = new URL(request.url).searchParams;
  const entity = q.get("entity") || "",
    order = q.get("order") || "",
    line = q.get("line") || "",
    asset = q.get("asset") || "";
  const execution = q.get("productionDemand") === "1" && q.has("revision");
  if (
    execution &&
    (!/^[1-9][0-9]{0,8}$/.test(q.get("revision") || "") ||
      q.has("productionOrder") ||
      q.has("productionItem"))
  )
    throw new AuthError("Original execution upload not available.", 404);
  const { actor, production } = execution
    ? {
        actor: await executionAttachmentActor(request, entity),
        production: true,
      }
    : write
      ? { actor: await salesActor(true), production: false }
      : await orderReferenceReader(
          request,
          { entity, order, line, asset },
          "attachment",
        );
  if (
    ![entity, order, line, asset].every((id) => UUID.test(id)) ||
    (write && !execution && !(await allowedEntities(actor)).includes(entity))
  )
    throw new AuthError("Attachment not available in this store.", 404);
  const db = salesDatabase(),
    result = await db
      .from("sales_order_attachments")
      .select("*")
      .eq("id", asset)
      .eq("business_id", actor.businessId)
      .eq("business_group_id", actor.businessGroupId)
      .eq("entity_id", entity)
      .eq("order_id", order)
      .eq("line_id", line)
      .maybeSingle();
  if (result.error)
    throw new AuthError(
      "Private attachment storage is not ready. Keep the original and retry.",
      503,
    );
  const row = result.data;
  if (!row) throw new AuthError("Original reservation not found.", 404);
  if (execution)
    await assertExecutionUpload(actor, row, Number(q.get("revision")));
  if (!production && row.uploaded_by !== actor.userId) {
    if (write)
      throw new AuthError(
        "Only the original uploader may finish this upload.",
        403,
      );
    const claim = await db
      .from("sales_order_attachment_claims")
      .select("asset_id")
      .eq("order_id", order)
      .eq("line_id", line)
      .eq("asset_id", asset)
      .maybeSingle();
    if (claim.error || !claim.data)
      throw new AuthError("Attachment not available.", 404);
  }
  return { actor, row, db };
}
export async function GET(request: Request) {
  try {
    const q = new URL(request.url).searchParams;
    if (q.get("view") === "capability") {
      if (
        q.get("productionDemand") !== "1" ||
        !UUID.test(q.get("entity") || "") ||
        [...q.keys()].some(
          (key) => !["view", "entity", "productionDemand"].includes(key),
        )
      )
        throw new AuthError(
          "Invalid execution attachment capability scope.",
          400,
        );
      return NextResponse.json(
        await executionAttachmentCapability(
          await productionActor(request),
          q.get("entity")!,
        ),
        { headers },
      );
    }
    const { row } = await target(request);
    if (row.status !== "stored")
      throw new AuthError("The original is still uploading.", 409);
    if (salesLocalDB())
      return new NextResponse(
        new Uint8Array(Buffer.from(row.local_fixture_bytes || "", "base64")),
        {
          headers: {
            ...headers,
            "Content-Type": row.mime,
            "Content-Security-Policy": "default-src 'none'; sandbox",
          },
        },
      );
    const signed = await createSupabaseAdminClient()
      .storage.from(bucket)
      .createSignedUrl(
        row.object_path,
        60,
        row.mime === "application/pdf" ? { download: row.name } : undefined,
      );
    if (signed.error || !signed.data)
      throw new AuthError(
        "Original temporarily unavailable. Nothing has been removed.",
        503,
      );
    return NextResponse.redirect(signed.data.signedUrl, {
      status: 307,
      headers,
    });
  } catch (e) {
    return authErrorResponse(e);
  }
}
export async function POST(request: Request) {
  try {
    origin(request);
    const body = await (await boundedBody(request, 8192)).json();
    const execution = body.productionDemand === true;
    if (
      (body.productionDemand !== undefined && !execution) ||
      (execution &&
        (!Number.isSafeInteger(body.revision) ||
          body.revision < 1 ||
          body.revision > 999999999))
    )
      throw new AuthError("Choose the original pending source revision.", 400);
    const actor = execution
      ? await executionAttachmentActor(request, body.entity)
      : await salesActor(true);
    if (
      ![body.entity, body.order, body.line].every(
        (id) => typeof id === "string" && UUID.test(id),
      ) ||
      (!execution && !(await allowedEntities(actor)).includes(body.entity))
    )
      throw new AuthError("Attachment upload not authorised.", 403);
    if (
      !["reserve", "finish"].includes(body.action) ||
      !validOrderAttachment({
        id: body.id,
        kind: body.kind,
        mime: body.mime,
        name: body.name,
        size: body.size,
      }) ||
      !/^[a-f0-9]{64}$/.test(body.sha256)
    )
      throw new AuthError(
        "Choose an original supported attachment up to 25 MB.",
        400,
      );
    const result = await salesDatabase().rpc(
      execution
        ? "production_execution_attachment_reserve"
        : "sales_v2_attachment_reserve",
      {
        p_business: actor.businessId,
        p_group: actor.businessGroupId,
        p_entity: body.entity,
        p_actor: actor.userId,
        p_request: {
          id: body.id,
          order: body.order,
          line: body.line,
          kind: body.kind,
          mime: body.mime,
          name: body.name,
          size: body.size,
          sha256: body.sha256,
          ...(execution ? { revision: body.revision } : {}),
        },
      },
    );
    if (result.error)
      throw new AuthError(
        result.error.message.includes("operation_changed")
          ? "This upload has different contents. Retry the retained original."
          : result.error.message.includes("storage_limit")
            ? "Daily attachment storage limit reached. Keep the original and retry later."
            : /execution_source_changed|execution_line_not_pending|execution_source_not_open/.test(
                  result.error.message,
                )
              ? "The original pending Sales Order changed. Reload before attaching execution instructions."
              : /scope_denied/.test(result.error.message)
                ? "Execution attachment upload is not authorised in this store."
                : "Attachment reservation could not be verified. Keep the original and retry.",
        result.error.message.includes("operation_changed")
          ? 409
          : result.error.message.includes("storage_limit")
            ? 429
            : /execution_source_changed|execution_line_not_pending|execution_source_not_open/.test(
                  result.error.message,
                )
              ? 409
              : /scope_denied/.test(result.error.message)
                ? 403
                : 503,
      );
    const row = result.data;
    if (row.status === "stored")
      return NextResponse.json({ id: row.id, status: "stored" }, { headers });
    if (salesLocalDB()) {
      if (body.action === "finish")
        throw new AuthError("The original has not reached storage.", 409);
      return NextResponse.json(
        {
          id: row.id,
          status: "uploading",
          localUploadUrl: `/api/sales/order-attachments?${new URLSearchParams({ entity: body.entity, order: body.order, line: body.line, asset: body.id, ...(execution ? { productionDemand: "1", revision: String(body.revision) } : {}) })}`,
        },
        { headers },
      );
    }
    const admin = createSupabaseAdminClient();
    if (body.action === "reserve") {
      const signed = await admin.storage
        .from(bucket)
        .createSignedUploadUrl(row.object_path, { upsert: false });
      if (signed.error || !signed.data)
        throw new AuthError(
          "Could not renew the original attachment upload.",
          503,
        );
      return NextResponse.json(
        {
          id: row.id,
          status: "uploading",
          bucket,
          path: row.object_path,
          token: signed.data.token,
        },
        { headers },
      );
    }
    const saved = await admin.storage.from(bucket).download(row.object_path);
    if (saved.error || !saved.data)
      throw new AuthError(
        "The original has not reached storage. Retry the same upload.",
        409,
      );
    await verifyOrderAttachment(
      Buffer.from(await saved.data.arrayBuffer()),
      row,
    );
    const final = await admin
      .from("sales_order_attachments")
      .update({ status: "stored" })
      .eq("id", row.id)
      .eq("uploaded_by", actor.userId)
      .eq("status", "uploading");
    if (final.error)
      throw new AuthError(
        "Attachment verification not confirmed. Retry this same original.",
        503,
      );
    return NextResponse.json({ id: row.id, status: "stored" }, { headers });
  } catch (e) {
    return authErrorResponse(e);
  }
}
/** Deliberately loopback-test-only storage transport. Hosted clients upload
 * directly to signed private storage, never through a large Function body. */
export async function PUT(request: Request) {
  try {
    if (!salesLocalDB()) throw new AuthError("Not found.", 404);
    origin(request);
    const { row } = await target(request, true);
    const bytes = Buffer.from(
      await (await boundedBody(request, 25 * 1024 * 1024)).arrayBuffer(),
    );
    await verifyOrderAttachment(bytes, row);
    if (row.status !== "stored")
      await salesLocalDB()!.query(
        "update sales_order_attachments set status='stored',local_fixture_bytes=$2 where id=$1 and status='uploading'",
        [row.id, bytes.toString("base64")],
      );
    return NextResponse.json({ id: row.id, status: "stored" }, { headers });
  } catch (e) {
    return authErrorResponse(e);
  }
}

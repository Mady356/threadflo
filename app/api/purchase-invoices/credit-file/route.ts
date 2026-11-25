import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import {
  purchaseCreditTarget,
  requirePurchaseCreditContext,
  assertPurchaseCreditTarget,
} from "@/lib/server/purchase-credit-evidence";
import { boundedBody, EVIDENCE_BUCKET } from "@/lib/server/vision-storage";
import { sniffedMime } from "@/lib/server/invoice-upload";
import { UUID } from "@/lib/server/sales-workspace";
export const runtime = "nodejs";
export async function POST(request: Request) {
  try {
    if (
      request.headers.get("origin") &&
      request.headers.get("origin") !== new URL(request.url).origin
    )
      throw new AuthError("Request not allowed.", 403);
    const form = await (
        await boundedBody(request, 11 * 1024 * 1024)
      ).formData(),
      purchaseId = String(form.get("purchaseId") || ""),
      target = purchaseCreditTarget({
        batchId: form.get("batchId"),
        adjustmentId: form.get("adjustmentId"),
      }),
      { batchId, adjustmentId } = target,
      id = String(form.get("id") || ""),
      file = form.get("file");
    if (
      !UUID.test(id) ||
      !(file instanceof File) ||
      !file.size ||
      file.size > 10 * 1024 * 1024
    )
      throw new AuthError(
        "Choose a supplier credit photo or PDF up to 10 MB.",
        400,
      );
    const context = await requirePurchaseCreditContext(purchaseId, true);
    await assertPurchaseCreditTarget(context, purchaseId, target);
    const { db, actor } = context;
    const bytes = Buffer.from(await file.arrayBuffer()),
      mime = sniffedMime(bytes);
    if (
      !mime ||
      !["image/jpeg", "image/png", "image/webp", "application/pdf"].includes(
        mime,
      )
    )
      throw new AuthError("Choose a JPEG, PNG, WebP or PDF.", 400);
    const hash = createHash("sha256").update(bytes).digest("hex"),
      path = `business/${actor.businessId}/purchase_credit_notes/${batchId || adjustmentId || purchaseId}/${id}`,
      existing = await db
        .from("purchase_supplier_credit_files")
        .select("*")
        .eq("id", id)
        .maybeSingle();
    if (existing.error)
      throw new AuthError("Credit document storage unavailable.", 503);
    if (existing.data) {
      if (
        existing.data.business_id !== actor.businessId ||
        existing.data.purchase_id !== purchaseId ||
        (existing.data.return_batch_id || null) !== batchId ||
        (existing.data.adjustment_id || null) !== adjustmentId ||
        existing.data.sha256 !== hash
      )
        throw new AuthError(
          "This document identity belongs to another retained file.",
          409,
        );
      return NextResponse.json({ id });
    }
    const uploaded = await db.storage
      .from(EVIDENCE_BUCKET)
      .upload(path, bytes, { contentType: mime, upsert: false });
    if (uploaded.error) {
      const retained = await db.storage.from(EVIDENCE_BUCKET).download(path);
      if (
        retained.error ||
        !retained.data ||
        createHash("sha256")
          .update(Buffer.from(await retained.data.arrayBuffer()))
          .digest("hex") !== hash
      )
        throw new AuthError(
          "Could not retain this private credit document. Retry the same file.",
          503,
        );
    }
    const saved = await db.from("purchase_supplier_credit_files").insert({
      id,
      business_id: actor.businessId,
      purchase_id: purchaseId,
      return_batch_id: batchId,
      adjustment_id: adjustmentId,
      actor_id: actor.userId,
      object_path: path,
      sha256: hash,
      mime,
      bytes: file.size,
    });
    if (saved.error && saved.error.code !== "23505")
      throw new AuthError(
        "Document bytes retained; retry to finish linking this file.",
        503,
      );
    if (saved.error?.code === "23505") {
      const canonical = await db
        .from("purchase_supplier_credit_files")
        .select("business_id,purchase_id,return_batch_id,adjustment_id,sha256")
        .eq("id", id)
        .maybeSingle();
      if (canonical.error || !canonical.data)
        throw new AuthError(
          "Could not verify the retained document. Retry the same file.",
          503,
        );
      if (
        canonical.data.business_id !== actor.businessId ||
        canonical.data.purchase_id !== purchaseId ||
        (canonical.data.return_batch_id || null) !== batchId ||
        (canonical.data.adjustment_id || null) !== adjustmentId ||
        canonical.data.sha256 !== hash
      )
        throw new AuthError(
          "This document identity belongs to another retained file.",
          409,
        );
    }
    return NextResponse.json(
      { id },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    return authErrorResponse(error);
  }
}
export async function GET(request: Request) {
  try {
    const q = new URL(request.url).searchParams,
      purchaseId = q.get("purchase") || "",
      id = q.get("id") || "";
    if (!UUID.test(id)) throw new AuthError("Document unavailable.", 404);
    const { db, actor } = await requirePurchaseCreditContext(purchaseId, false),
      file = await db
        .from("purchase_supplier_credit_files")
        .select("*")
        .eq("id", id)
        .eq("business_id", actor.businessId)
        .eq("purchase_id", purchaseId)
        .maybeSingle();
    if (file.error || !file.data)
      throw new AuthError("Document unavailable.", 404);
    const linked = await db
      .from("purchase_supplier_credit_notes")
      .select("id")
      .eq("attachment_id", id)
      .eq("business_id", actor.businessId)
      .eq("purchase_id", purchaseId)
      .maybeSingle();
    if (linked.error || (!linked.data && file.data.actor_id !== actor.userId))
      throw new AuthError("Linked credit document unavailable.", 404);
    const bytes = await db.storage
      .from(EVIDENCE_BUCKET)
      .download(file.data.object_path);
    if (bytes.error || !bytes.data)
      throw new AuthError(
        "Private credit document unavailable. Retry without posting again.",
        503,
      );
    return new NextResponse(new Uint8Array(await bytes.data.arrayBuffer()), {
      headers: {
        "Content-Type": file.data.mime,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
      },
    });
  } catch (error) {
    return authErrorResponse(error);
  }
}

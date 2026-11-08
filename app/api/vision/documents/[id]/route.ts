import { NextResponse } from "next/server";
import { documentFor, EVIDENCE_BUCKET, visionContext, visionError, VisionError } from "@/lib/server/vision-storage";
import { AuthError } from "@/lib/server/auth";
import { requireOperationalActor } from "@/lib/server/operational/authz";
import { assertReceiptAccess } from "@/lib/server/purchase-record-access";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await visionContext(request);
    const id = (await params).id;
    let doc;
    try {
      doc = await documentFor(ctx, id);
    } catch (error) {
      if (!(error instanceof VisionError) || error.status !== 404 || !/^[0-9a-f-]{36}$/i.test(id)) throw error;
      const actor = await requireOperationalActor();
      const { data: receipts, error: lookupError } = await ctx.db.from("purchase_invoice_receipts")
        .select("document,stage,purchase_id,received_by")
        .eq("business_id", ctx.businessId).eq("business_group_id", actor.businessGroupId)
        .in("document->>sourceUrl", [`/api/vision/documents/${id}`, `/api/vision/documents/${id}?page=0`])
        .in("stage", ["received", "posted"]).limit(20);
      if (lookupError) throw lookupError;
      for (const receipt of receipts || []) {
        try {
          await assertReceiptAccess(ctx.db, actor, receipt);
          doc = await documentFor(ctx, id, receipt.received_by);
          break;
        } catch (failure) {
          if (!(failure instanceof AuthError || failure instanceof VisionError) || ![403, 404].includes(failure.status)) throw failure;
        }
      }
      if (!doc) throw error;
    }
    const index = Number(new URL(request.url).searchParams.get("page") || 0);
    const file = Number.isInteger(index) ? doc.files[index] : null;
    if (!file || !file.path.startsWith(`business/${ctx.businessId}/`)) throw new VisionError("Page not found", 404);
    const { data, error } = await ctx.db.storage.from(EVIDENCE_BUCKET).createSignedUrl(file.path, 60);
    if (error || !data) throw new Error("Document unavailable");
    return NextResponse.redirect(data.signedUrl, { headers: { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" } });
  } catch (error) { return visionError(error); }
}

import { NextResponse } from "next/server";
import { readHostedInvoice } from "@/lib/server/invoice-upload";
import { visionContext, visionError, VisionError } from "@/lib/server/vision-storage";

import { requireOperationalActor } from "@/lib/server/operational/authz";
import { assertCaptureAccess } from "@/lib/server/capture-access";

export const runtime = "nodejs";

export async function GET(request: Request, { params }: { params: Promise<{ businessId: string; id: string }> }) {
  try {
    const { businessId, id } = await params;
    const ctx = await visionContext(request);
    if (ctx.businessId !== businessId) throw new VisionError("Photograph not found", 404);
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new VisionError("Photograph not found", 404);
    const sourceUrl = `/api/uploads/file/${businessId}/${id}`;
    const draft = await ctx.db.from("voucher_drafts").select("user_id").eq("business_id", businessId)
      .eq("document->>sourceUrl", sourceUrl).neq("user_id", ctx.userId).limit(1).maybeSingle();
    if (draft.error) throw draft.error;
    if (draft.data) {
      const actor = await requireOperationalActor();
      const receipt = await ctx.db.from("purchase_invoice_receipts").select("document").eq("business_id", businessId)
        .eq("business_group_id", actor.businessGroupId).eq("received_by", draft.data.user_id)
        .eq("document->>sourceUrl", sourceUrl).in("stage", ["received", "posted"]).limit(1).maybeSingle();
      if (receipt.error) throw receipt.error;
      if (!receipt.data) throw new VisionError("Photograph not found", 404);
      await assertCaptureAccess(ctx.db, actor, String(receipt.data.document.h.company_entity_id || ""), "invoice")
        .catch(() => { throw new VisionError("Photograph not found", 404); });
    }
    const file = await readHostedInvoice(ctx, id);
    if (!file) throw new VisionError("Photograph not found", 404);
    return new NextResponse(new Uint8Array(file.body), {
      headers: {
        "Content-Type": file.mime,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return visionError(error);
  }
}

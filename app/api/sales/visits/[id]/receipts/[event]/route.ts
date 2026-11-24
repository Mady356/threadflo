import { NextResponse } from "next/server";
import { AuthError } from "@/lib/server/auth";
import { salesActor, visitDetails, UUID } from "@/lib/server/sales-workspace";
import { salesReceiptPdf } from "@/lib/server/share/sales-receipt";
import type { CollectionDocument } from "@/lib/threadflo/sales-visit";
import { fileSafe } from "@/lib/share/filename";
import { authorizeShare, auditShare } from "@/lib/server/share/access";
export const runtime = "nodejs";
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string; event: string }> },
) {
  try {
    const actor = await salesActor(),
      { id, event } = await context.params;
    if (!UUID.test(event)) throw new AuthError("Invalid receipt identity", 400);
    const record = await visitDetails(actor, id);
    if (!record.sale_id)
      throw new AuthError("The linked issued invoice is unavailable.", 409);
    const exportActor = {
      userId: actor.userId,
      businessGroupId: actor.businessGroupId,
      role: actor.role,
      deviceLocal: false,
      operational: actor,
    };
    await authorizeShare(exportActor, "sale", record.sale_id, "document");
    const receipt = record.collections.find(
      (row: CollectionDocument) => row.event_id === event,
    ) as CollectionDocument | undefined;
    if (!receipt)
      throw new AuthError("Receipt not found on this authorised invoice", 404);
    const bytes = await salesReceiptPdf(receipt, new URL(request.url).origin),
      filename = `Receipt-${fileSafe(receipt.reference)}.pdf`;
    await auditShare(exportActor, {
      source: "sale",
      sourceId: record.sale_id,
      intent: "document",
      format: "receipt_pdf",
      files: 1,
      phase: "prepared",
    });
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        "content-type": "application/pdf",
        "content-disposition": `${new URL(request.url).searchParams.get("download") === "1" ? "attachment" : "inline"}; filename="${filename}"`,
        "x-threadflo-filename": filename,
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
      },
    });
  } catch (e) {
    return NextResponse.json(
      {
        error:
          e instanceof AuthError
            ? e.message
            : "Could not prepare the saved receipt. Retry without recording payment again.",
      },
      {
        status: e instanceof AuthError ? e.status : 503,
        headers: { "cache-control": "private, no-store" },
      },
    );
  }
}

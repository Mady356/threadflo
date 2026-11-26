import { NextResponse } from "next/server";
import { AuthError } from "@/lib/server/auth";
import { salesActor, allowedEntities, UUID } from "@/lib/server/sales-workspace";
import { salesDatabase } from "@/lib/server/sales-database";
import { customerCustodyRecord } from "@/lib/threadflo/sales-custody-display";
import { custodyWorkerReceipt } from "@/lib/threadflo/sales-custody-worker-receipt";
import { customerCustodyWorkerPdf } from "@/lib/server/share/customer-custody";
import { canShare } from "@/lib/share/policy";
import { fileSafe } from "@/lib/share/filename";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** This is customer-property custody, not an ordinary Production job/SI. Its
 * existing Sales export permission and exact custody scope both remain required. */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const headers = { "cache-control": "private, no-store", "x-content-type-options": "nosniff" };
  try {
    const actor = await salesActor(), { id } = await context.params;
    const url = new URL(request.url), entity = url.searchParams.get("entity") || "",
      event = url.searchParams.get("event") || "";
    if (!UUID.test(id) || !UUID.test(entity) || !UUID.test(event))
      throw new AuthError("Keep the original garment and worker receipt identity.", 400);
    if (!canShare(actor.role as Parameters<typeof canShare>[0], "sale", "document") ||
      !(await allowedEntities(actor)).includes(entity))
      throw new AuthError("This store's customer-property receipt is not authorised.", 403);
    const result = await salesDatabase().rpc("sales_v2_custody_read", {
      p_business: actor.businessId, p_group: actor.businessGroupId,
      p_entity: entity, p_actor: actor.userId, p_id: id,
    });
    if (result.error || result.data?.version !== 1)
      throw new AuthError("The original customer-property receipt is unavailable in this store.", 404);
    const record = customerCustodyRecord(result.data, { business: actor.businessId, entity, id });
    if (!record.issueReceipt || record.issueReceipt.id !== event)
      throw new AuthError("The original worker issue receipt was not found on this garment.", 404);
    const receipt = custodyWorkerReceipt(record);
    const bytes = await customerCustodyWorkerPdf(receipt, url.origin);
    const filename = `Customer-property-${fileSafe(receipt.reference)}.pdf`;
    return new NextResponse(new Uint8Array(bytes), { headers: {
      ...headers, "content-type": "application/pdf",
      "content-disposition": `${url.searchParams.get("download") === "1" ? "attachment" : "inline"}; filename="${filename}"`,
      "x-threadflo-filename": filename,
    } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof AuthError ? e.message :
      "Could not prepare the original worker receipt. Nothing was issued or received again." },
    { status: e instanceof AuthError ? e.status : 503, headers });
  }
}

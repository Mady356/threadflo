import { NextResponse } from "next/server";
import { AuthError } from "@/lib/server/auth";
import { productionAccess, productionJobDetail, productionRows } from "@/lib/server/production-workspace";
import { auditShare, authorizeShare, shareActor } from "@/lib/server/share/access";
import { slipModel, slipPdf } from "@/lib/server/share/job-slip";
import { fileSafe } from "@/lib/share/filename";
import { productionJobSlipAmendments } from "@/lib/server/production-amendments";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Job issue slip PDF for Print and Share. Read-only: generating, printing or
 * sharing it never records an issue, receipt or movement.
 */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const url = new URL(request.url);
    const entity = url.searchParams.get("entity") || "";
    const actor = await shareActor(request);
    if (actor.deviceLocal || !actor.operational) throw new AuthError("Job slips need the Production server.", 409);
    await authorizeShare(actor, "production_job", id, "document");
    const op = actor.operational;
    const access = await productionAccess(op, entity);
    const detail = await productionJobDetail(op, entity, id, access);
    if (detail.job.status === "draft" || detail.job.status === "discarded") throw new AuthError("Only issued jobs have a slip.", 409);
    const [group] = await productionRows("company_entities", { id: entity });
    const shop = (await productionRows("business_groups" as never, { id: actor.businessGroupId }))[0]?.name || group?.name || "Threadflo";
    const model = await slipModel(detail as never, actor.businessGroupId, shop);
    model.amendments = await productionJobSlipAmendments(op, entity, id, url.searchParams.get("amendment") || "");
    const bytes = await slipPdf(model, url.origin);
    const lastAmendment = model.amendments.at(-1);
    const name = `Job-slip-${fileSafe(model.reference)}-r${model.revision}${lastAmendment ? `-amendment-${lastAmendment.revision}-${lastAmendment.accepted ? "accepted" : lastAmendment.declined ? "declined" : "pending"}` : ""}.pdf`;
    await auditShare(actor, { source: "production_job", sourceId: id, intent: "document", format: "pdf", files: 1, phase: "prepared" });
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        "content-type": "application/pdf",
        "content-disposition": `${url.searchParams.get("download") === "1" ? "attachment" : "inline"}; filename="${name}"`,
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
        "x-threadflo-filename": name,
      },
    });
  } catch (e) {
    const status = e instanceof AuthError ? e.status : 503;
    if (!(e instanceof AuthError)) console.error("[share] job slip", (e as Error)?.message);
    return NextResponse.json({ error: e instanceof AuthError ? e.message : "The job slip couldn't be prepared. Try again." }, { status, headers: { "cache-control": "no-store" } });
  }
}

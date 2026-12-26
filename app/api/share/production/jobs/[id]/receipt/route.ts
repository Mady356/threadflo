import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import {
  productionAccess,
  productionJobDetail,
  productionLimitedRows,
} from "@/lib/server/production-workspace";
import {
  shareActor,
  authorizeShare,
  auditShare,
} from "@/lib/server/share/access";
import { jobReceiptReference } from "@/lib/production/workspace";
import { productionReceiptPdf } from "@/lib/server/share/production-receipt";
import { UUID } from "@/lib/server/sales-workspace";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params,
      q = new URL(request.url).searchParams,
      entity = q.get("entity") || "",
      receipt = q.get("receipt") || "",
      actor = await shareActor(request);
    if (!actor.operational || !UUID.test(receipt))
      throw new AuthError("Recorded receipt unavailable.", 404);
    await authorizeShare(actor, "production_job", id, "document");
    const access = await productionAccess(actor.operational, entity),
      detail = await productionJobDetail(actor.operational, entity, id, access);
    const [original] = await productionLimitedRows(
      "job_receive_records",
      { id: receipt, job_id: id },
      { limit: 1 },
    );
    if (!original || !Array.isArray(original.workspace_lines))
      throw new AuthError("Recorded receipt unavailable.", 404);
    const place = (id: string) =>
      detail.locations.find((location) => location.id === id)?.name ||
      "Recorded location";
    const reference = jobReceiptReference(receipt);
    const bytes = await productionReceiptPdf(
      {
        reference,
        issue: detail.job.reference,
        date: original.received_date,
        worker:
          detail.workers.find((worker) => worker.id === detail.job.worker)
            ?.name || "Karigar",
        store:
          detail.entities.find((entity) => entity.id === detail.job.entity)
            ?.name || "Business",
        lines: original.workspace_lines.map((line: any) => ({
          name: String(line.name || "Recorded material") + (line.kind === "lost" && line.reason ? ` (${line.reason})` : ""),
          kind: String(line.kind),
          quantity: Number(line.quantity),
          unit: String(line.unit),
          destinations: line.location
            ? [place(line.location)]
            : (line.allocations || []).map(
                (allocation: any) =>
                  `${place(allocation.location)} - ${allocation.quantity} ${line.unit}`,
              ),
        })),
      },
      new URL(request.url).origin,
    );
    await auditShare(actor, {
      source: "production_job",
      sourceId: id,
      intent: "document",
      format: "pdf",
      files: 1,
      phase: "prepared",
    });
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="Job-receipt-${receipt}.pdf"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return authErrorResponse(error);
  }
}

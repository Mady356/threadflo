import { NextResponse } from "next/server";
import { AuthError } from "@/lib/server/auth";
import { salesActor } from "@/lib/server/sales-workspace";
import { authorizeShare, auditShare } from "@/lib/server/share/access";
import { salesRecordPdf } from "@/lib/server/share/sales-receipt";
import { fileSafe } from "@/lib/share/filename";
import { readSalesReturnRecord } from "@/lib/server/sales-return-record";

const headers = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string; event: string }> },
) {
  try {
    const actor = await salesActor();
    const { id, event } = await context.params;
    const url = new URL(request.url);
    const refund = url.searchParams.get("refund");
    const { record, sale } = await readSalesReturnRecord(actor, id, event, refund);
    const kind = refund ? "Refund receipt" : "Sales return";
    if (url.searchParams.get("format") !== "pdf")
      return NextResponse.json(record, { headers });
    const exportActor = {
      userId: actor.userId,
      businessGroupId: actor.businessGroupId,
      role: actor.role,
      deviceLocal: false,
      operational: actor,
    };
    await authorizeShare(exportActor, "sale", sale, "document");
    const title = kind + " " + record.reference;
    const lines = [
      record.issuer,
      kind,
      record.reference,
      ...record.rows.map(([label, value]) => label + " · " + value),
      ...record.notes,
    ];
    const bytes = await salesRecordPdf(lines, title, url.origin);
    const filename = (refund ? "Refund-" : "Return-") + fileSafe(record.reference) + ".pdf";
    await auditShare(exportActor, {
      source: "sale",
      sourceId: sale,
      intent: "document",
      format: refund ? "sales_refund_pdf" : "sales_return_pdf",
      files: 1,
      phase: "prepared",
    });
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        ...headers,
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${filename}"`,
      },
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof AuthError
            ? error.message
            : "The original sales return could not be opened.",
      },
      { status: error instanceof AuthError ? error.status : 503, headers },
    );
  }
}

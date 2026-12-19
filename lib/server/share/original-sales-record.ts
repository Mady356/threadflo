import { NextResponse } from "next/server";
import { authorizeOrderAdvanceReceipt, authorizeShare, auditShare } from "./access";
import { salesRecordPdf } from "./sales-receipt";
import { fileSafe } from "@/lib/share/filename";
import type { SalesReturnRecord } from "@/lib/threadflo/sales-return-documents";
import type { OperationalActor } from "../operational/authz";

const formats = {
  "Advance refund receipt": { prefix: "Advance-refund-", audit: "sales_order_refund_pdf" },
  "Refund receipt": { prefix: "Refund-", audit: "sales_refund_pdf" },
  "Sales return": { prefix: "Return-", audit: "sales_return_pdf" },
  "Amount adjustment": { prefix: "Adjustment-", audit: "sales_adjustment_pdf" },
  "Credit adjustment": { prefix: "Adjustment-", audit: "sales_adjustment_pdf" },
};
export async function originalSalesRecordResponse(
  actor: OperationalActor,
  sale: string,
  record: SalesReturnRecord,
  kind: keyof typeof formats,
  url: URL,
) {
  const headers = {
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  };
  const format = formats[kind];
  if (url.searchParams.get("format") !== "pdf")
    return NextResponse.json(record, { headers });
  const exportActor = {
    userId: actor.userId,
    businessGroupId: actor.businessGroupId,
    role: actor.role,
    deviceLocal: false,
    operational: actor,
  };
  if (kind === "Advance refund receipt") await authorizeOrderAdvanceReceipt(exportActor, sale);
  else await authorizeShare(exportActor, "sale", sale, "document");
  const title = kind + " " + record.reference;
  const lines = [
    record.issuer,
    kind,
    record.reference,
    ...record.rows.map(([label, value]) => label + " · " + value),
    ...record.notes,
  ];
  const bytes = await salesRecordPdf(lines, title, url.origin);
  const filename = format.prefix + fileSafe(record.reference) + ".pdf";
  await auditShare(exportActor, {
    source: "sale",
    sourceId: sale,
    intent: "document",
    format: format.audit,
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
}

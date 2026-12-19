import { NextResponse } from "next/server";
import { AuthError } from "@/lib/server/auth";
import { salesActor } from "@/lib/server/sales-workspace";
import { originalSalesRecordResponse } from "@/lib/server/share/original-sales-record";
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
    return await originalSalesRecordResponse(actor, sale, record, kind, url);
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

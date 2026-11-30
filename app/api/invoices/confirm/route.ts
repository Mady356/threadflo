import { NextResponse } from "next/server";
import { validateInvoiceConfirmPayload } from "@/lib/server/invoice-confirm";
import { isActor, operationalActor } from "@/lib/server/operational/route-guard";

export async function POST(request: Request) {
  const actor = await operationalActor();
  if (!isActor(actor)) return actor;
  const contentType = request.headers.get("content-type") || "";

  if (process.env.NODE_ENV === "development") {
    console.info("[invoices/confirm] request", { contentType });
  }

  if (!contentType.includes("application/json")) {
    return NextResponse.json(
      { ok: false, error: "Confirm Invoice expects JSON invoice data, not a file upload." },
      { status: 400 },
    );
  }

  try {
    const body = await request.json();
    const validation = validateInvoiceConfirmPayload(body);

    if (!validation.ok) {
      return NextResponse.json({ ok: false, error: validation.error, field: validation.field }, { status: 400 });
    }

    if (process.env.NODE_ENV === "development") {
      console.info("[invoices/confirm] validated", {
        supplierId: validation.payload.supplierId,
        invoiceNumber: validation.payload.invoiceNumber,
        lineCount: validation.payload.lines.length,
      });
    }

    return NextResponse.json({ ok: true, payload: validation.payload });
  } catch (error) {
    if (process.env.NODE_ENV === "development") {
      console.error("[invoices/confirm] json parse failed", error);
    }
    return NextResponse.json(
      { ok: false, error: "Confirm Invoice failed because invoice data was incomplete." },
      { status: 400 },
    );
  }
}

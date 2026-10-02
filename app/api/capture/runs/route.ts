import { instrumentRoute } from "@/lib/server/performance";
import { NextResponse, after } from "next/server";
import { scheduleInvoiceRun } from "@/lib/server/invoice-dispatch";
import { captureActor } from "@/lib/server/smart-capture";
import { captureBody, captureError } from "@/lib/server/capture-http";
import { queueCapture } from "@/lib/server/capture-runs";
export const runtime = "nodejs";
export const maxDuration = 240;
async function handlePOST(request: Request) {
  try {
    const a = await captureActor(request),
      row = await queueCapture(a, await captureBody(request));
    scheduleInvoiceRun(row, after);
    return NextResponse.json(row);
  } catch (e) {
    return captureError(e);
  }
}

export const POST = instrumentRoute("capture-enqueue", handlePOST);

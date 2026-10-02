import { NextResponse, after } from "next/server";
import { scheduleInvoiceRun } from "@/lib/server/invoice-dispatch";
import { captureActor } from "@/lib/server/smart-capture";
import { captureError, captureBody } from "@/lib/server/capture-http";
import { garmentForCapture, garmentRPC } from "@/lib/server/garment-queue";
import { readCaptureRun, retryCapture } from "@/lib/server/capture-runs";
export const runtime = "nodejs";
export const maxDuration = 240;
type Context = { params: Promise<{ id: string }> };
export async function GET(request: Request, { params }: Context) {
  try {
    const a = await captureActor(request),
      row = await readCaptureRun(a, (await params).id);
    return NextResponse.json(row, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return captureError(e);
  }
}
export async function POST(request: Request, { params }: Context) {
  try {
    const a = await captureActor(request),
      id = (await params).id,
      body = await captureBody(request);
    if (body.action === "cancel") {
      await readCaptureRun(a, id);
      {
        const job = await garmentForCapture(id);
        if (job)
          await garmentRPC("cancel_garment_job", {
            p_business: a.businessId,
            p_id: job.id,
          });
      }
      return NextResponse.json(await readCaptureRun(a, id));
    }
    const row =
      body.action === "resume"
        ? await readCaptureRun(a, id)
        : await retryCapture(a, id);
    scheduleInvoiceRun(row, after);
    return NextResponse.json(row);
  } catch (e) {
    return captureError(e);
  }
}

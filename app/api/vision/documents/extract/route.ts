import { after, NextResponse } from "next/server";
import { queueExtraction, runExtraction } from "@/lib/server/vision-jobs";
import { boundedBody, visionContext, visionError, VisionError } from "@/lib/server/vision-storage";
export const runtime = "nodejs";
export const maxDuration = 120;
export async function POST(request: Request) {
  try {
    const ctx = await visionContext(request);
    const body = await (await boundedBody(request, 4096)).json();
    if (typeof body.document_id !== "string" || body.document_type !== "purchase_invoice") throw new VisionError("Choose a purchase invoice");
    const job = await queueExtraction(ctx, body.document_id);
    if (job.status === "queued") after(() => runExtraction(ctx, job.id));
    return NextResponse.json({ id: job.id, status: job.status }, { status: 202, headers: { "Cache-Control": "no-store" } });
  } catch (error) { return visionError(error); }
}

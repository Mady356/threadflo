import { NextResponse } from "next/server";
import { captureBody, captureError } from "@/lib/server/capture-http";
import { captureActor } from "@/lib/server/vision-capture-session";
import { assertIndependentReviewEnabled, independentReviewAction, listBlindedReferences, readIndependentReview } from "@/lib/server/independent-motif-review";

export const runtime = "nodejs";
export async function GET(request: Request) {
  try {
    assertIndependentReviewEnabled();
    const actor = await captureActor(request);
    const query = new URL(request.url).searchParams;
    const reference = query.get("reference");
    const data = reference ? await readIndependentReview(actor, query.get("entity"), reference) : await listBlindedReferences(actor, query.get("entity"));
    return NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return captureError(error); }
}
export async function POST(request: Request) {
  try {
    assertIndependentReviewEnabled();
    const actor = await captureActor(request);
    const saved = await independentReviewAction(actor, await captureBody(request));
    return NextResponse.json({ saved }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return captureError(error); }
}

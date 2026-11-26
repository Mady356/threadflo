import { NextResponse } from "next/server";
import { captureBody, captureError } from "@/lib/server/capture-http";
import { AuthError } from "@/lib/server/auth";
import { decideMotifPromotion, readMotifPromotions, requestMotifPromotion } from "@/lib/server/motif-promotions";
import { captureActor } from "@/lib/server/vision-capture-session";
import { motifPromotionAvailable } from "@/lib/vision/motif-promotion";

export const runtime = "nodejs";

function enabled() {
  if (!motifPromotionAvailable()) throw new AuthError("Motif attribute promotion is not enabled.", 404);
}

export async function GET(request: Request) {
  try {
    enabled();
    const actor = await captureActor(request);
    const query = new URL(request.url).searchParams;
    return NextResponse.json(await readMotifPromotions(actor, { entityId: query.get("entity") || "", productId: query.get("product") || "" }), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return captureError(error);
  }
}

export async function POST(request: Request) {
  try {
    enabled();
    const actor = await captureActor(request);
    const body = await captureBody(request);
    const saved = body.action === "request" ? await requestMotifPromotion(actor, body) : await decideMotifPromotion(actor, body);
    return NextResponse.json({ saved }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return captureError(error);
  }
}

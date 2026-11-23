import { NextResponse } from "next/server";
import { captureBody, captureError } from "@/lib/server/capture-http";
import { AuthError } from "@/lib/server/auth";
import { decideProductMotifLink, readMotifCommerce } from "@/lib/server/motif-commerce";
import { captureActor } from "@/lib/server/vision-capture-session";
import { motifCommerceEnabled } from "@/lib/vision/motif-commerce";

export const runtime = "nodejs";

function enabled() {
  if (!motifCommerceEnabled()) throw new AuthError("Motif commercial links are not enabled.", 404);
}

export async function GET(request: Request) {
  try {
    enabled();
    const actor = await captureActor(request);
    const query = new URL(request.url).searchParams;
    const payload = await readMotifCommerce(actor, { entityId: query.get("entity") || "", identityId: query.get("identity") || "", from: query.get("from") || "", to: query.get("to") || "" });
    return NextResponse.json(payload, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return captureError(error);
  }
}

export async function POST(request: Request) {
  try {
    enabled();
    const actor = await captureActor(request);
    const saved = await decideProductMotifLink(actor, await captureBody(request));
    return NextResponse.json({ saved }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return captureError(error);
  }
}

import { NextResponse } from "next/server";
import { authErrorResponse, AuthError } from "@/lib/server/auth";
import { captureActor } from "@/lib/server/smart-capture";
import { captureBody } from "@/lib/server/capture-http";
import { shopifyVariantReviewReleased } from "@/lib/integrations/shopify/availability";
import { decide, readReview, setAuthority } from "@/lib/server/shopify-variant-confirmation";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const fail = (error: unknown) => error instanceof AuthError ? authErrorResponse(error) : NextResponse.json({ error: "Shopify variants are unavailable. Please retry." }, { status: 500, headers });

export async function GET(request: Request) {
  try {
    if (!shopifyVariantReviewReleased()) throw new AuthError("Not found", 404);
    const actor = await captureActor(request);
    return NextResponse.json(await readReview(actor, new URL(request.url).searchParams.get("account")), { headers });
  } catch (error) { return fail(error); }
}

/** body: {kind: "decide", operationId, account, items[]} or {kind: "authority", source: "threadflo"|"shopify", account?, location?, fallback?} */
export async function POST(request: Request) {
  try {
    if (!shopifyVariantReviewReleased()) throw new AuthError("Not found", 404);
    const actor = await captureActor(request), body = await captureBody(request);
    if (body?.kind === "authority") return NextResponse.json(await setAuthority(actor, body), { headers });
    return NextResponse.json(await decide(actor, body), { headers });
  } catch (error) { return fail(error); }
}

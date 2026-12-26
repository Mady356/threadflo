import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { requireOperationalActor } from "@/lib/server/operational/authz";
import { shopifyNext, stockDifferences } from "@/lib/server/shopify-stock";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
/** Reading only, for an owner or admin. Shopify's counts come from the last update; this never calls Shopify. */
export async function GET(request: Request) {
  try {
    const actor = await requireOperationalActor(), params = new URL(request.url).searchParams, offset = Number(params.get("offset") || 0);
    if (params.get("next") === "1") return NextResponse.json(await shopifyNext(actor), { headers });
    if (!Number.isInteger(offset) || offset < 0 || offset > 100000) throw new AuthError("Invalid stock request.", 400);
    return NextResponse.json(await stockDifferences(actor, offset), { headers });
  } catch (error) {
    return error instanceof AuthError ? authErrorResponse(error) : NextResponse.json({ error: "Stock could not be compared. Try again." }, { status: 500, headers });
  }
}

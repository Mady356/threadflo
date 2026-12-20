import { NextRequest } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { completeConnect } from "@/lib/integrations/providers/shopify";
import { back, errorCode, owner } from "@/lib/integrations/providers/route-helpers";

export async function GET(request: NextRequest) {
  try {
    const { businessId, userId } = await owner();
    await completeConnect({ query: request.nextUrl.searchParams, businessId, userId });
    return back(request, "shopify", "connected=1");
  } catch (error) {
    if (error instanceof AuthError) return authErrorResponse(error);
    return back(request, "shopify", `error=${encodeURIComponent(errorCode(error))}`);
  }
}

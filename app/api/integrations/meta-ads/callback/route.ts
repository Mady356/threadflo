import { NextRequest, NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { completeConnect } from "@/lib/integrations/meta-ads/meta";
import { SETTINGS_PATH, errorCode, owner } from "@/lib/integrations/meta-ads/route-helpers";

export async function GET(request: NextRequest) {
  const back = (query: string) => NextResponse.redirect(new URL(`${SETTINGS_PATH}?${query}`, request.url));
  try {
    const { businessId, userId } = await owner();
    const q = request.nextUrl.searchParams;
    if (q.get("error")) return back("error=authorization_cancelled");
    await completeConnect({ code: q.get("code"), state: q.get("state"), businessId, userId });
    return back("connected=1");
  } catch (error) {
    if (error instanceof AuthError) return authErrorResponse(error);
    return back(`error=${encodeURIComponent(errorCode(error))}`);
  }
}

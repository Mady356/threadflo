import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { beginConnect } from "@/lib/integrations/meta-ads/meta";
import { SETTINGS_PATH, errorCode, owner } from "@/lib/integrations/meta-ads/route-helpers";

export async function GET(request: Request) {
  try {
    const { businessId, userId } = await owner();
    return NextResponse.redirect(await beginConnect(businessId, userId));
  } catch (error) {
    if (error instanceof AuthError) return authErrorResponse(error);
    return NextResponse.redirect(new URL(`${SETTINGS_PATH}?error=${encodeURIComponent(errorCode(error))}`, request.url));
  }
}

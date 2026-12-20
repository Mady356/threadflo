import { NextResponse } from "next/server";
import { AuthError, authErrorResponse, requireRole } from "@/lib/server/auth";
import { summary as metaSummary } from "@/lib/integrations/meta-ads/meta";
import { merchantMetaAdsReleased } from "@/lib/integrations/meta-ads/availability";

export const dynamic = "force-dynamic";

/**
 * Stored connection state for providers that do not go through Threadflo Bridge.
 * It makes no provider call. TallyPrime and Zoho Books come from /api/bridge/status.
 * Shopify and Razorpay have no merchant sign-in in this app yet, so they report "unavailable".
 */
export async function GET() {
  try {
    const user = await requireRole(["owner", "admin"]);
    if (!user.businessId) return NextResponse.json({ error: "Business context required" }, { status: 400 });
    const meta = merchantMetaAdsReleased
      ? await metaSummary(user.businessId).catch(() => ({ state: "unavailable" as const }))
      : { state: "unavailable" as const };
    return NextResponse.json({
      providers: {
        meta_ads: meta,
        shopify: { state: "unavailable" as const },
        razorpay: { state: "unavailable" as const },
      },
    });
  } catch (error) {
    if (error instanceof AuthError) return authErrorResponse(error);
    return NextResponse.json({ error: "Connection status unavailable." }, { status: 500 });
  }
}

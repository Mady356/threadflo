import { NextResponse } from "next/server";
import { AuthError, authErrorResponse, requireRole } from "@/lib/server/auth";
import { summary as metaSummary } from "@/lib/integrations/meta-ads/meta";
import { merchantMetaAdsReleased } from "@/lib/integrations/meta-ads/availability";
import { summaryFor } from "@/lib/integrations/providers/store";
import { shopifyConfig } from "@/lib/integrations/providers/shopify";
import { shopifyCommerceEnabled } from "@/lib/integrations/shopify/commerce-read";
import { razorpayConfig } from "@/lib/integrations/providers/razorpay";
import { shiprocketConfig } from "@/lib/integrations/providers/shiprocket";
import { instagramMakeOn } from "@/lib/instagram/release";
import { billInboxOn } from "@/lib/communications/bill-inbox";
import { googleShopOn } from "@/lib/google-shop/release";
import { delhiveryConfig } from "@/lib/integrations/providers/delhivery";

export const dynamic = "force-dynamic";

/**
 * Stored connection state for providers that do not go through Threadflo Bridge.
 * It makes no provider call. TallyPrime and Zoho Books come from /api/bridge/status.
 * A provider whose application is not configured on this server reports "unavailable".
 */
export async function GET() {
  try {
    const user = await requireRole(["owner", "admin"]);
    if (!user.businessId) return NextResponse.json({ error: "Business context required" }, { status: 400 });
    const meta = merchantMetaAdsReleased
      ? await metaSummary(user.businessId).catch(() => ({ state: "unavailable" as const }))
      : { state: "unavailable" as const };
    const unavailable = { state: "unavailable" as const };
    const [shopify, razorpay, delhivery, shiprocket] = await Promise.all([
      summaryFor(user.businessId, "shopify", shopifyConfig().configured).catch(() => unavailable),
      summaryFor(user.businessId, "razorpay", razorpayConfig().configured).catch(() => unavailable),
      summaryFor(user.businessId, "delhivery", delhiveryConfig().configured).catch(() => unavailable),
      summaryFor(user.businessId, "shiprocket", shiprocketConfig().configured).catch(() => unavailable),
    ]);
    // Loaded only where it is on: it brings the photo tools with it.
    const business = user.businessId ?? "", instagram = instagramMakeOn(business) ? await import("@/lib/server/instagram").then((m) => m.instagramRow(business)).catch(() => ({ username: "", value: "Open" })) : null;
    return NextResponse.json({ providers: { meta_ads: meta, shopify, razorpay, delhivery, shiprocket }, forwardBills: billInboxOn(), shopOrders: shopifyCommerceEnabled(), googleShop: googleShopOn(user.businessId), instagram });
  } catch (error) {
    if (error instanceof AuthError) return authErrorResponse(error);
    return NextResponse.json({ error: "Connection status unavailable." }, { status: 500 });
  }
}

import { NextResponse } from "next/server";
import { MetaAdsError, selectAdAccount } from "@/lib/integrations/meta-ads/meta";
import { jsonError, owner } from "@/lib/integrations/meta-ads/route-helpers";

export async function POST(request: Request) {
  try {
    const { businessId } = await owner();
    const body = (await request.json().catch(() => ({}))) as { adAccountId?: unknown };
    if (typeof body.adAccountId !== "string" || !/^act_\d{1,20}$/.test(body.adAccountId))
      throw new MetaAdsError("Choose an ad account", "ad_account_invalid", 400);
    await selectAdAccount(businessId, body.adAccountId);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return jsonError(error);
  }
}

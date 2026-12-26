import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getBridgePageAccess } from "@/lib/bridge/context";
import { Screen } from "@/components/threadflo/ui";
import { shopifyVariantReviewReleased } from "@/lib/integrations/shopify/availability";
import { shopifyCommerceEnabled } from "@/lib/integrations/shopify/commerce-read";
import { agentOn } from "@/lib/online-agent/release";
import { ProviderConnect } from "@/components/threadflo/connections/ProviderConnect";

export const dynamic = "force-dynamic";
export default async function Page() {
  const access = await getBridgePageAccess();
  if (!access.authenticated) redirect("/login?next=%2Fmore%2Fintegrations%2Fshopify");
  if (!access.context?.canManage)
    return <Screen title="Shopify" back="/more/integrations" detail><p>Only an owner or admin can manage Shopify.</p></Screen>;
  return <Suspense><ProviderConnect provider="shopify" variantReview={shopifyVariantReviewReleased()} onlineAgent={agentOn(access.context.businessId)} commerce={shopifyCommerceEnabled()} /></Suspense>;
}

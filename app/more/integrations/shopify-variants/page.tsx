import { notFound, redirect } from "next/navigation";
import { getBridgePageAccess } from "@/lib/bridge/context";
import { shopifyVariantReviewReleased } from "@/lib/integrations/shopify/availability";
import { Screen } from "@/components/threadflo/ui";
import { ShopifyVariantReview } from "@/components/integrations/ShopifyVariantReview";

export const dynamic = "force-dynamic";
export default async function Page() {
  if (!shopifyVariantReviewReleased()) notFound();
  const access = await getBridgePageAccess();
  if (!access.authenticated) redirect("/login?next=%2Fmore%2Fintegrations%2Fshopify-variants");
  if (!access.context?.canManage)
    return (
      <Screen title="Shopify variants" back="/more/integrations" detail>
        <p>Only an owner or admin can confirm Shopify variants.</p>
      </Screen>
    );
  return <ShopifyVariantReview />;
}

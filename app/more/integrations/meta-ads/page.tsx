import { Suspense } from "react";
import { merchantMetaAdsReleased } from "@/lib/integrations/meta-ads/availability";
import { notFound, redirect } from "next/navigation";
import { getBridgePageAccess } from "@/lib/bridge/context";
import { Screen } from "@/components/threadflo/ui";
import { MetaAdsSettings } from "@/components/integrations/MetaAdsSettings";

export const dynamic = "force-dynamic";
export default async function Page() {
  if (!merchantMetaAdsReleased) notFound();
  const access = await getBridgePageAccess();
  if (!access.authenticated) redirect("/login?next=%2Fmore%2Fintegrations%2Fmeta-ads");
  if (!access.context?.canManage)
    return (
      <Screen title="Meta Ads" back="/more/integrations" detail>
        <p>Only an owner or admin can manage Meta Ads.</p>
      </Screen>
    );
  return <Suspense><MetaAdsSettings /></Suspense>;
}

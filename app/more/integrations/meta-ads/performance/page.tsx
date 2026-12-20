import { Suspense } from "react";
import { merchantMetaAdsReleased } from "@/lib/integrations/meta-ads/availability";
import { notFound, redirect } from "next/navigation";
import { getBridgePageAccess } from "@/lib/bridge/context";
import { MetaAdsSettings } from "@/components/integrations/MetaAdsSettings";

export const dynamic = "force-dynamic";
/** The existing read-only spend and campaign view, reached from the Meta Ads connection. */
export default async function Page() {
  if (!merchantMetaAdsReleased) notFound();
  const access = await getBridgePageAccess();
  if (!access.authenticated) redirect("/login?next=%2Fmore%2Fintegrations%2Fmeta-ads");
  if (!access.context?.canManage) redirect("/more/integrations/meta-ads");
  return <Suspense><MetaAdsSettings /></Suspense>;
}

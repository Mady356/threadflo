import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { getBridgePageAccess } from "@/lib/bridge/context";
import { agentOn, agentShops } from "@/lib/online-agent/release";
import { Screen } from "@/components/threadflo/ui";
import { LiveOnlineAgent } from "@/components/threadflo/online-agent/LiveOnlineAgent";

export const dynamic = "force-dynamic";
export default async function Page() {
  if (!agentShops().length) notFound();
  const access = await getBridgePageAccess();
  if (!access.authenticated) redirect("/login?next=%2Fmore%2Fintegrations%2Fshopify%2Fonline-agent");
  if (!access.context?.canManage) return <Screen title="Online agent" back="/more/integrations" detail><p>Only an owner or admin can manage the online agent.</p></Screen>;
  if (!agentOn(access.context.businessId)) notFound();
  return <Suspense><LiveOnlineAgent /></Suspense>;
}

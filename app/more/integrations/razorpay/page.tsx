import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getBridgePageAccess } from "@/lib/bridge/context";
import { Screen } from "@/components/threadflo/ui";
import { ProviderConnect } from "@/components/threadflo/connections/ProviderConnect";

export const dynamic = "force-dynamic";
export default async function Page() {
  const access = await getBridgePageAccess();
  if (!access.authenticated) redirect("/login?next=%2Fmore%2Fintegrations%2Frazorpay");
  if (!access.context?.canManage)
    return <Screen title="Razorpay" back="/more/integrations" detail><p>Only an owner or admin can manage Razorpay.</p></Screen>;
  return <Suspense><ProviderConnect provider="razorpay" /></Suspense>;
}

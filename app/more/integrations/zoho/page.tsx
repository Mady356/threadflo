import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getBridgePageAccess } from "@/lib/bridge/context";
import { Screen } from "@/components/threadflo/ui";
import { ZohoConnection } from "@/components/threadflo/connections/ZohoConnection";

export const dynamic = "force-dynamic";
export default async function Page() {
  const access = await getBridgePageAccess();
  if (!access.authenticated) redirect("/login?next=%2Fmore%2Fintegrations%2Fzoho");
  if (!access.context?.canManage)
    return <Screen title="Zoho Books" back="/more/integrations" detail><p>Only an owner or admin can manage Zoho Books.</p></Screen>;
  return <Suspense><ZohoConnection /></Suspense>;
}

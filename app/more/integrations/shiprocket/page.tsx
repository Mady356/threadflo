import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getBridgePageAccess } from "@/lib/bridge/context";
import { Screen } from "@/components/threadflo/ui";
import { ShiprocketConnection } from "@/components/threadflo/connections/ShiprocketConnection";

export const dynamic = "force-dynamic";
export default async function Page() {
  const access = await getBridgePageAccess();
  if (!access.authenticated) redirect("/login?next=%2Fmore%2Fintegrations%2Fshiprocket");
  if (!access.context?.canManage)
    return <Screen title="Shiprocket" back="/more/integrations" detail><p>Only an owner or admin can manage Shiprocket.</p></Screen>;
  return <Suspense><ShiprocketConnection /></Suspense>;
}

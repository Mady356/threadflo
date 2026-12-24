import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getBridgePageAccess } from "@/lib/bridge/context";
import { Screen } from "@/components/threadflo/ui";
import { DelhiveryConnection } from "@/components/threadflo/connections/DelhiveryConnection";

export const dynamic = "force-dynamic";
export default async function Page() {
  const access = await getBridgePageAccess();
  if (!access.authenticated) redirect("/login?next=%2Fmore%2Fintegrations%2Fdelhivery");
  if (!access.context?.canManage)
    return <Screen title="Delhivery" back="/more/integrations" detail><p>Only an owner or admin can manage Delhivery.</p></Screen>;
  return <Suspense><DelhiveryConnection /></Suspense>;
}

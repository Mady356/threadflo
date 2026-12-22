import { redirect } from "next/navigation";
import { getBridgePageAccess } from "@/lib/bridge/context";
import { Screen } from "@/components/threadflo/ui";
import { TallyConnect } from "@/components/threadflo/connections/TallyConnect";

export const dynamic = "force-dynamic";
export default async function Page() {
  const access = await getBridgePageAccess();
  if (!access.authenticated) redirect("/login?next=%2Fmore%2Fintegrations%2Ftally");
  if (!access.context?.canManage)
    return <Screen title="TallyPrime" back="/more/integrations" detail><p>Only an owner or admin can connect TallyPrime.</p></Screen>;
  return <TallyConnect />;
}

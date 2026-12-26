import { notFound, redirect } from "next/navigation";
import { getBridgePageAccess } from "@/lib/bridge/context";
import { shopifyCommerceEnabled } from "@/lib/integrations/shopify/commerce-read";
import { Screen } from "@/components/threadflo/ui";
import { DayCheck } from "@/components/threadflo/connections/DayCheck";

export const dynamic = "force-dynamic";
export default async function Page() {
  if (!shopifyCommerceEnabled()) notFound();
  const access = await getBridgePageAccess();
  if (!access.authenticated) redirect("/login?next=%2Fmore%2Fintegrations%2Fshopify%2Fcheck");
  if (!access.context?.canManage)
    return <Screen title="Check a day" back="/more/integrations" detail><p>Only an owner or admin can check orders.</p></Screen>;
  return <DayCheck />;
}

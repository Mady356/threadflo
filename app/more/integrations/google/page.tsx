import { notFound, redirect } from "next/navigation";
import { getBridgePageAccess } from "@/lib/bridge/context";
import { googleShopOn } from "@/lib/google-shop/release";
import { Screen } from "@/components/threadflo/ui";
import { GoogleShop } from "@/components/threadflo/connections/GoogleShop";

export const dynamic = "force-dynamic";
export default async function Page() {
  if (!process.env.THREADFLO_GOOGLE_SHOP) notFound();
  const access = await getBridgePageAccess();
  if (!access.authenticated) redirect("/login?next=%2Fmore%2Fintegrations%2Fgoogle");
  if (!access.context || !googleShopOn(access.context.businessId)) notFound();
  if (!access.context.canManage) return <Screen title="Google" back="/more/integrations" detail><p>Only an owner or admin can put the shop on Google.</p></Screen>;
  return <GoogleShop />;
}

import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { getBridgePageAccess } from "@/lib/bridge/context";
import { instagramMakeOn } from "@/lib/instagram/release";
import { Screen } from "@/components/threadflo/ui";
import { Instagram } from "@/components/threadflo/connections/Instagram";

export const dynamic = "force-dynamic";
export default async function Page() {
  if (!process.env.THREADFLO_INSTAGRAM && !process.env.THREADFLO_INSTAGRAM_MAKE) notFound();
  const access = await getBridgePageAccess();
  if (!access.authenticated) redirect("/login?next=%2Fmore%2Fintegrations%2Finstagram");
  if (!access.context || !instagramMakeOn(access.context.businessId)) notFound();
  if (!access.context.canManage) return <Screen title="Instagram" back="/more/integrations" detail><p>Only an owner or admin can use Instagram here.</p></Screen>;
  return <Suspense><Instagram /></Suspense>;
}

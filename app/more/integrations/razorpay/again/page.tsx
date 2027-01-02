import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getBridgePageAccess } from "@/lib/bridge/context";
import { ReadRazorpayAgain } from "@/components/threadflo/agents/ReadRazorpayAgain";
import { Screen } from "@/components/threadflo/ui";

export const dynamic = "force-dynamic";
/** Reads Razorpay again and goes back to the page it was opened from. Reading is for an owner or admin, as on Razorpay's own screen. */
export default async function Page() {
  const access = await getBridgePageAccess();
  if (!access.authenticated) redirect("/login?next=%2Fmore%2Fintegrations%2Frazorpay");
  if (!access.context?.canManage) return <Screen title="Razorpay" back="/more/integrations" detail><p>Only an owner or admin can read Razorpay again.</p></Screen>;
  return <Suspense><ReadRazorpayAgain /></Suspense>;
}

import { notFound, redirect } from "next/navigation";
import { getBridgePageAccess } from "@/lib/bridge/context";
import { billInboxOn } from "@/lib/communications/bill-inbox";
import { ForwardBills } from "@/components/threadflo/connections/ForwardBills";

export const dynamic = "force-dynamic";
export default async function Page() {
  if (!billInboxOn()) notFound();
  if (!(await getBridgePageAccess()).authenticated) redirect("/login?next=%2Fmore%2Fintegrations%2Fforward-bills");
  return <ForwardBills />;
}

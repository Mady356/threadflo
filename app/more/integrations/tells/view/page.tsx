import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getBridgePageAccess } from "@/lib/bridge/context";
import { AgentViewPage } from "@/components/threadflo/agents/AgentViewPage";

export const dynamic = "force-dynamic";
/** One of an agent's own pages. The server decides, for each agent, whether this person may see it. */
export default async function Page() {
  const access = await getBridgePageAccess();
  if (!access.authenticated) redirect("/login?next=%2Fmore%2Fintegrations");
  return <Suspense><AgentViewPage /></Suspense>;
}

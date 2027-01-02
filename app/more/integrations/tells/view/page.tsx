import { Suspense } from "react";
import { redirect } from "next/navigation";
import { agentInfo } from "@/lib/connection-agents/registry";
import { getBridgePageAccess } from "@/lib/bridge/context";
import { AgentViewPage } from "@/components/threadflo/agents/AgentViewPage";

export const dynamic = "force-dynamic";
/** One of an agent's own pages. The server decides, for each agent, whether this person may see it. */
export default async function Page({ searchParams }: { searchParams: Promise<{ agent?: string; view?: string }> }) {
  const access = await getBridgePageAccess();
  if (!access.authenticated) redirect("/login?next=%2Fmore%2Fintegrations");
  const { agent = "", view } = await searchParams, info = typeof agent === "string" ? agentInfo(agent) : null;
  if (info?.page && view === info.mainView) redirect(info.page);
  return <Suspense><AgentViewPage /></Suspense>;
}

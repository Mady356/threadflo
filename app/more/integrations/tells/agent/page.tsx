import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { getBridgePageAccess } from "@/lib/bridge/context";
import { agentInfo, type Connection } from "@/lib/connection-agents/registry";
import { Screen } from "@/components/threadflo/ui";
import { TellPage } from "@/components/threadflo/agents/TellPage";

export const dynamic = "force-dynamic";
/** One agent's own page (proposed; off unless released for the business). */
export default async function Page({ searchParams }: { searchParams: Promise<{ key?: string; connection?: string }> }) {
  const { key = "", connection } = await searchParams, info = agentInfo(key);
  if (!info) notFound();
  const home = info.homes.includes(connection as Connection) ? (connection as Connection) : info.homes[0];
  const access = await getBridgePageAccess();
  if (!access.authenticated) redirect("/login?next=" + encodeURIComponent(`/more/integrations/tells/agent?key=${info.key}&connection=${home}`));
  if (!access.context?.canManage) return <Screen title={info.name} back="/more/integrations" detail><p>Only an owner or admin can change this.</p></Screen>;
  return <Suspense><TellPage agentKey={info.key} connection={home} /></Suspense>;
}

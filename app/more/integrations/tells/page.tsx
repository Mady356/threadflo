import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { getBridgePageAccess } from "@/lib/bridge/context";
import { CONNECTIONS, type Connection } from "@/lib/connection-agents/registry";
import { Screen } from "@/components/threadflo/ui";
import { TellsList } from "@/components/threadflo/agents/TellsList";

export const dynamic = "force-dynamic";
/** "What Threadflo tells you" for one connection (proposed; off unless released for the business). */
export default async function Page({ searchParams }: { searchParams: Promise<{ connection?: string }> }) {
  const { connection } = await searchParams;
  if (!CONNECTIONS.includes(connection as Connection)) notFound();
  const access = await getBridgePageAccess();
  if (!access.authenticated) redirect("/login?next=" + encodeURIComponent("/more/integrations/tells?connection=" + connection));
  if (!access.context?.canManage) return <Screen title="What Threadflo tells you" back="/more/integrations" detail><p>Only an owner or admin can change these.</p></Screen>;
  return <Suspense><TellsList connection={connection as Connection} /></Suspense>;
}

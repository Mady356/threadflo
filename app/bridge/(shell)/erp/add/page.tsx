import { redirect } from "next/navigation";
import { ErpAddView } from "@/components/bridge/views/ErpAddView";
import { requireBridgeContext } from "@/lib/bridge/context";
import { threadfloAppOrigin } from "@/lib/bridge/host";
import { getSettings, listErpConnections } from "@/lib/bridge/service";

export default async function ErpAddPage({ searchParams }: { searchParams: Promise<{ provider?: string }> }) {
  const ctx = await requireBridgeContext();
  if (!ctx.canManage) redirect("/erp");
  const [{ connections, devices }, settings, { provider }] = await Promise.all([listErpConnections(ctx), getSettings(ctx.businessId), searchParams]);
  return (
    <ErpAddView
      devices={devices}
      existing={connections.map((c) => c.provider)}
      initialProvider={provider ?? null}
      folders={settings.folders}
      appOrigin={threadfloAppOrigin()}
      hasConnections={connections.length > 0}
    />
  );
}

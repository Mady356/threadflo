import { ErpView } from "@/components/bridge/views/ErpView";
import { requireBridgeContext } from "@/lib/bridge/context";
import { listErpConnections } from "@/lib/bridge/service";

export default async function ErpPage() {
  const ctx = await requireBridgeContext();
  const { connections } = await listErpConnections(ctx);
  return <ErpView ctx={ctx} connections={connections} />;
}

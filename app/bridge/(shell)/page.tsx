import { HomeView } from "@/components/bridge/views/HomeView";
import { requireBridgeContext } from "@/lib/bridge/context";
import { threadfloAppOrigin } from "@/lib/bridge/host";
import { getOverview, listPrinters } from "@/lib/bridge/service";

export default async function BridgeHome() {
  const ctx = await requireBridgeContext();
  const [overview, { printers }] = await Promise.all([getOverview(ctx), listPrinters(ctx)]);
  return <HomeView ctx={ctx} overview={overview} printers={printers} appOrigin={threadfloAppOrigin()} />;
}

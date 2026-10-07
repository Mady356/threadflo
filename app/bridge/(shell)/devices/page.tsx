import { DevicesView } from "@/components/bridge/views/DevicesView";
import { requireBridgeContext } from "@/lib/bridge/context";
import { listDevices } from "@/lib/bridge/service";

export default async function DevicesPage({ searchParams }: { searchParams: Promise<{ pair?: string }> }) {
  const [ctx, { pair }] = await Promise.all([requireBridgeContext(), searchParams]);
  const { devices, locations } = await listDevices(ctx);
  return <DevicesView ctx={ctx} devices={devices} locations={locations} openPair={pair === "1"} />;
}

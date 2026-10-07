import { SettingsView } from "@/components/bridge/views/SettingsView";
import { requireBridgeContext } from "@/lib/bridge/context";
import { getSettingsPage } from "@/lib/bridge/service";

export default async function SettingsPage() {
  const ctx = await requireBridgeContext();
  const data = await getSettingsPage(ctx);
  return <SettingsView ctx={ctx} {...data} />;
}

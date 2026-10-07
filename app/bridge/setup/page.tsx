import { redirect } from "next/navigation";
import { SetupView } from "@/components/bridge/views/SetupView";
import { requireBridgeContext } from "@/lib/bridge/context";
import { getShellState, listDevices, listErpConnections } from "@/lib/bridge/service";

export default async function SetupPage() {
  const ctx = await requireBridgeContext();
  // Only owners/admins configure Bridge; everyone else lands on the status pages.
  if (!ctx.canManage) redirect("/");
  const [shell, { devices, locations }, { connections }] = await Promise.all([getShellState(ctx), listDevices(ctx), listErpConnections(ctx)]);
  return <SetupView ctx={ctx} devices={devices} connections={connections} locations={locations} selection={shell.selection} />;
}

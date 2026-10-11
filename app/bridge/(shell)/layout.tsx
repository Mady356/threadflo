import { BridgeShell } from "@/components/bridge/Shell";
import { requireBridgeContext } from "@/lib/bridge/context";
import { threadfloAppOrigin } from "@/lib/bridge/host";
import { countRecentFailures } from "@/lib/bridge/service";

export default async function BridgeShellLayout({ children }: { children: React.ReactNode }) {
  const ctx = await requireBridgeContext();
  // The home screen is useful before setup. Hardware setup is contextual;
  // rendering the shell must never wait for printer discovery or a local ERP.
  const failed = await countRecentFailures(ctx);
  return (
    <BridgeShell ctx={ctx} appOrigin={threadfloAppOrigin()} failed={failed}>
      {children}
    </BridgeShell>
  );
}

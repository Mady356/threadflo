import { redirect } from "next/navigation";
import { BridgeShell } from "@/components/bridge/Shell";
import { requireBridgeContext } from "@/lib/bridge/context";
import { threadfloAppOrigin } from "@/lib/bridge/host";
import { countRecentFailures, getShellState } from "@/lib/bridge/service";

export default async function BridgeShellLayout({ children }: { children: React.ReactNode }) {
  const ctx = await requireBridgeContext();
  const shell = await getShellState(ctx);
  // First visit: owners/admins run the short setup before anything else.
  if (!shell.onboardingComplete && ctx.canManage) redirect("/setup");
  const failed = await countRecentFailures(ctx);
  return (
    <BridgeShell ctx={ctx} appOrigin={threadfloAppOrigin()} failed={failed}>
      {children}
    </BridgeShell>
  );
}

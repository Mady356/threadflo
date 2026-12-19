import IntelligenceWorkspace from "@/components/threadflo/intelligence/IntelligenceWorkspace";
import { cashFixturesEnabled } from "@/lib/server/cash-reconciliation";
import {
  configuredPilot,
  merchantAgentPilot,
} from "@/lib/server/merchant-agent-pilot";
import { intelligenceActor } from "@/lib/server/intelligence-workspace";

export const dynamic = "force-dynamic";

export default async function Page() {
  const configured = configuredPilot();
  const actor =
    configured.stock || configured.orders
      ? await intelligenceActor().catch(() => null)
      : null;
  return (
    <IntelligenceWorkspace
      cashEnabled={cashFixturesEnabled()}
      pilot={merchantAgentPilot(actor?.businessId)}
    />
  );
}

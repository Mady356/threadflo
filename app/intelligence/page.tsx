import IntelligenceWorkspace from "@/components/threadflo/intelligence/IntelligenceWorkspace";
import { cashFixturesEnabled } from "@/lib/server/cash-reconciliation";

export default function Page() {
  return <IntelligenceWorkspace cashEnabled={cashFixturesEnabled()} />;
}

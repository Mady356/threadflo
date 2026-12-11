import IntelligenceWorkspace from "@/components/threadflo/intelligence/IntelligenceWorkspace";
import { cashFixturesEnabled } from "@/lib/server/cash-reconciliation";
import { storefrontFixturesEnabled } from "@/lib/server/storefront";

export default function Page() {
  return <IntelligenceWorkspace cashEnabled={cashFixturesEnabled()} storefrontEnabled={storefrontFixturesEnabled()} />;
}

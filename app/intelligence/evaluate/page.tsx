import { Reliability } from "@/components/threadflo/Reliability";
import { Empty, Screen } from "@/components/threadflo/ui";
import { experimentalIntelligenceEnabled } from "@/lib/server/intelligence-flags";

export default function Page() {
  if (!experimentalIntelligenceEnabled()) {
    return (
      <Screen title="Measure reliability" back="/intelligence" detail>
        <Empty title="This check is not turned on yet">Reliability labeling stays off until it is enabled for this environment.</Empty>
      </Screen>
    );
  }
  return <Reliability />;
}

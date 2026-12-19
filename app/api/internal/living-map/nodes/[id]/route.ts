import { nodeNeighbourhood } from "@/lib/living-map/graph";
import { livingMapJson, nodeIdParam, withOperator } from "@/lib/living-map/http";
import { STAGES } from "@/lib/living-map/measurement";
import { metricsForNode } from "@/lib/living-map/metrics";

// The hosted HQ database is in the US; keep HQ functions next to it (the merchant app stays in sin1).
export const preferredRegion = "iad1";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  return withOperator(async () => {
    const id = nodeIdParam((await context.params).id);
    const hood = nodeNeighbourhood(id);
    if (!hood) return livingMapJson({ error: "Unknown node." }, 404);
    const hasInsights = Boolean(hood.node.telemetry?.insightRules?.length);
    const hasProposals = Boolean(hood.node.telemetry?.proposalCapabilities?.length);
    return livingMapJson({
      ...hood,
      provenance: { evidence: hood.node.evidence, telemetry: hood.node.telemetry ?? {}, deployment: "unverified" },
      metrics: metricsForNode(id).map(({ appliesTo: _appliesTo, ...definition }) => definition),
      measurementStages: { ...(hasInsights ? { insight: STAGES.insight } : {}), ...(hasProposals ? { proposal: STAGES.proposal } : {}) },
    });
  });
}

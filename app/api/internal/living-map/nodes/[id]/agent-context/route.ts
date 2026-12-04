import { buildAgentNodeContext } from "@/lib/living-map/agent-context";
import { getNode } from "@/lib/living-map/graph";
import { livingMapJson, nodeIdParam, withMetricQuery } from "@/lib/living-map/http";
import { nodeIncidents, nodeMetrics } from "@/lib/living-map/sources";

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return withMetricQuery(request, false, async () => {
    const id = nodeIdParam((await context.params).id);
    if (!getNode(id)) return livingMapJson({ error: "Unknown node." }, 404);
    const [metrics, incidents] = await Promise.all([nodeMetrics(id, {}), nodeIncidents(id)]);
    return livingMapJson(buildAgentNodeContext({ role: "investigation", operator: true, nodeId: id, metrics: metrics || [], incidents }));
  });
}

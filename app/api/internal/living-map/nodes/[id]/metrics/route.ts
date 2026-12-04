import { livingMapJson, nodeIdParam, withMetricQuery } from "@/lib/living-map/http";
import { nodeMetrics } from "@/lib/living-map/sources";

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return withMetricQuery(request, true, async (options) => {
    const id = nodeIdParam((await context.params).id);
    const metrics = await nodeMetrics(id, options);
    if (!metrics) return livingMapJson({ error: "Unknown node." }, 404);
    return livingMapJson({ nodeId: id, metrics });
  });
}

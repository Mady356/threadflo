import { livingMapJson, nodeIdParam, withOperator } from "@/lib/living-map/http";
import { nodeMetrics } from "@/lib/living-map/sources";

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return withOperator(async () => {
    const id = nodeIdParam((await context.params).id);
    const url = new URL(request.url);
    const metrics = await nodeMetrics(id, { days: url.searchParams.get("days"), businessId: url.searchParams.get("businessId") });
    if (!metrics) return livingMapJson({ error: "Unknown node." }, 404);
    return livingMapJson({ nodeId: id, metrics });
  });
}

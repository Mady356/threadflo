import { GRAPH_EDGES, GRAPH_NODES, GRAPH_VERSION, validateGraph } from "@/lib/living-map/graph";
import { livingMapJson, withMetricQuery } from "@/lib/living-map/http";
import { systemOverview } from "@/lib/living-map/sources";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return withMetricQuery(request, false, async ({ days }) => {
    const overview = await systemOverview({ days });
    return livingMapJson({
      graphVersion: GRAPH_VERSION,
      graph: { nodes: GRAPH_NODES.length, edges: GRAPH_EDGES.length, problems: validateGraph().length },
      deployment: "unverified",
      ...overview,
    });
  });
}

import { GRAPH_EDGES, GRAPH_NODES, GRAPH_VERSION, validateGraph } from "@/lib/living-map/graph";
import { livingMapJson, withOperator } from "@/lib/living-map/http";
import { systemOverview } from "@/lib/living-map/sources";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return withOperator(async () => {
    const overview = await systemOverview({ days: new URL(request.url).searchParams.get("days") });
    return livingMapJson({
      graphVersion: GRAPH_VERSION,
      graph: { nodes: GRAPH_NODES.length, edges: GRAPH_EDGES.length, problems: validateGraph().length },
      deployment: "unverified",
      ...overview,
    });
  });
}

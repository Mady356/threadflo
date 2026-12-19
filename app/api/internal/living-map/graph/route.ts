import { EDGE_KINDS, EDGE_RULES, GRAPH_EDGES, GRAPH_NODES, GRAPH_VERSION, NODE_KINDS, validateGraph } from "@/lib/living-map/graph";
import { livingMapJson, withOperator } from "@/lib/living-map/http";
import { MEASUREMENT_CONTRACT_VERSION } from "@/lib/living-map/measurement";

// The hosted HQ database is in the US; keep HQ functions next to it (the merchant app stays in sin1).
export const preferredRegion = "iad1";

export const dynamic = "force-dynamic";

export function GET() {
  return withOperator(async () => livingMapJson({
    graphVersion: GRAPH_VERSION,
    measurementContractVersion: MEASUREMENT_CONTRACT_VERSION,
    nodeKinds: NODE_KINDS,
    edgeKinds: EDGE_KINDS,
    edgeRules: EDGE_RULES,
    nodes: GRAPH_NODES,
    edges: GRAPH_EDGES,
    problems: validateGraph(),
    deployment: "unverified",
  }));
}

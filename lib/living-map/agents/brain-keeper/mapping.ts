import {
  GRAPH_EDGES,
  GRAPH_NODES,
  type GraphEdge,
  type GraphNode,
} from "../../graph";
import type { MappingCitation } from "./types";

/**
 * Changed path → business area, derived from the Living Map graph.
 *
 * A path matches a node when it equals one of the node's `evidence.code` or
 * `evidence.migrations` entries, or sits inside one that is a directory.
 * Specs and tests are not workflow changes on their own and are ignored.
 * Only module, workflow, step and entity nodes count; agents, models,
 * capabilities, integrations and infrastructure are not business workflows.
 * When a path matches a workflow, step or entity in a module, the module-wide
 * match for that path is dropped so the most specific area is reported.
 * `module:observability` is engineering tooling (Living Map, HQ), so a
 * module-wide match on it is not a business area; its workflows still are.
 */
export const MAPPING_RULE =
  "graph evidence.code|evidence.migrations (exact or directory prefix) → module/workflow/step/entity; step → owning workflow; most specific wins; module:observability module-wide matches excluded";

const AREA_KINDS = new Set(["module", "workflow", "step", "entity"]);
const NON_BUSINESS_MODULES = new Set(["module:observability"]);
export const MIGRATION_PREFIX = "supabase/migrations/";

export type Graph = {
  nodes: readonly GraphNode[];
  edges: readonly GraphEdge[];
};
export const LIVING_MAP: Graph = { nodes: GRAPH_NODES, edges: GRAPH_EDGES };

export type AreaHit = { area: string; citation: MappingCitation };

function ancestors(graph: Graph, id: string) {
  const chain = [id];
  for (let index = 0; index < chain.length && index < 32; index += 1) {
    for (const edge of graph.edges) {
      if (
        edge.kind === "belongs_to" &&
        edge.from === chain[index] &&
        !chain.includes(edge.to)
      )
        chain.push(edge.to);
    }
  }
  return chain;
}

const kindOf = (id: string) => id.split(":")[0];

function matches(path: string, evidence: string) {
  return (
    path === evidence || path.startsWith(`${evidence.replace(/\/$/, "")}/`)
  );
}

/** Every graph-derived area a changed path touches, with the citation for each. */
export function areasForPath(
  graph: Graph,
  path: string,
  includeNonBusiness = false,
): AreaHit[] {
  const hits: AreaHit[] = [];
  for (const node of graph.nodes) {
    if (!AREA_KINDS.has(node.kind)) continue;
    for (const field of ["code", "migrations"] as const) {
      for (const evidence of node.evidence[field] ?? []) {
        if (!matches(path, evidence)) continue;
        const chain = ancestors(graph, node.id);
        const area =
          node.kind === "step"
            ? (chain.find((id) => kindOf(id) === "workflow") ?? node.id)
            : node.id;
        hits.push({
          area,
          citation: {
            path,
            node: node.id,
            nodeKind: node.kind,
            field,
            evidencePath: evidence,
            chain,
            source: "lib/living-map/graph.ts",
          },
        });
      }
    }
  }
  const specificModules = new Set(
    hits
      .filter((hit) => hit.citation.nodeKind !== "module")
      .flatMap((hit) =>
        hit.citation.chain.filter((id) => kindOf(id) === "module"),
      ),
  );
  const seen = new Set<string>();
  return hits
    .filter(
      (hit) =>
        hit.citation.nodeKind !== "module" || !specificModules.has(hit.area),
    )
    .filter(
      (hit) =>
        includeNonBusiness ||
        hit.citation.nodeKind !== "module" ||
        !NON_BUSINESS_MODULES.has(hit.area),
    )
    .filter((hit) => {
      const key = `${hit.area}|${hit.citation.node}|${hit.citation.field}|${hit.citation.evidencePath}`;
      return seen.has(key) ? false : (seen.add(key), true);
    })
    .sort(
      (a, b) =>
        a.area.localeCompare(b.area) ||
        a.citation.node.localeCompare(b.citation.node),
    );
}

/** Ids an area inherits governance from: the area and everything it belongs to. */
export function governingScope(graph: Graph, area: string) {
  return ancestors(graph, area);
}

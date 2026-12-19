import { AGENT_INTERFACE_VERSION, AgentAccessError, assertAgentAction, type AgentRole } from "@/lib/observability/agents";
import { GRAPH_VERSION, nodeNeighbourhood } from "@/lib/living-map/graph";
import { MEASUREMENT_CONTRACT_VERSION } from "@/lib/living-map/measurement";
import type { MetricResult } from "@/lib/living-map/metrics";
import type { nodeIncidents } from "@/lib/living-map/sources";

/**
 * Node context for a future agent, version 1. Read-only and aggregate: it has no
 * business ids, report text, customer data or credentials, and grants nothing.
 * Building it requires read_product_node, which only the operator-backed
 * investigation role has today. No agent consumes it yet.
 */
export const AGENT_NODE_CONTEXT_VERSION = 1;

type Incidents = Awaited<ReturnType<typeof nodeIncidents>>;

export function buildAgentNodeContext(input: {
  role: AgentRole;
  operator: boolean;
  nodeId: string;
  metrics: MetricResult[];
  incidents: Incidents;
}) {
  if (!input.operator) throw new AgentAccessError("Operator access is required.");
  assertAgentAction(input.role, "read_product_node");
  const hood = nodeNeighbourhood(input.nodeId);
  if (!hood) throw new AgentAccessError("Unknown node.");
  const { node } = hood;

  const limitations: string[] = [
    "Implementation status reflects this repository branch. Hosted deployment state is not verified.",
    "Metrics are aggregates across businesses unless a business filter was applied. Small samples return insufficient_data.",
    "Correlation between a change and a metric is not a causal finding.",
  ];
  if (node.gap) limitations.push(node.gap);
  for (const metric of input.metrics) {
    if (metric.state !== "ok") limitations.push(`${metric.id}: ${metric.state}${metric.reason ? ` (${metric.reason})` : ""}.`);
  }
  if (!input.incidents.available) limitations.push("Incident and release context could not be loaded.");
  if (input.incidents.available && (input.incidents.openIssues === null || input.incidents.appVersions === null)) {
    limitations.push("Issue or release counts were suppressed because their read could not establish coverage.");
  }
  limitations.push("Incident signals list up to 20 entries. Incident and release reads do not share a database snapshot.");
  limitations.push("Release context is the app_version stored on recent events. Commit and deploy history are not linked.");
  limitations.push("Human corrections are linked only for garment attributes. Invoice review corrections are not recorded as corrections.");

  return {
    interfaceVersion: AGENT_INTERFACE_VERSION,
    contextVersion: AGENT_NODE_CONTEXT_VERSION,
    graphVersion: GRAPH_VERSION,
    measurementContractVersion: MEASUREMENT_CONTRACT_VERSION,
    node: { id: node.id, kind: node.kind, name: node.name, summary: node.summary, status: node.status, gap: node.gap ?? null },
    related: { outgoing: hood.outgoing, incoming: hood.incoming, nodes: hood.related },
    metrics: input.metrics,
    evidence: { ...node.evidence, tables: node.telemetry?.tables || [], opsEvents: node.telemetry?.opsEvents || [] },
    incidents: input.incidents.available ? { signals: input.incidents.signals, openIssues: input.incidents.openIssues } : null,
    release: input.incidents.available ? { appVersions: input.incidents.appVersions, commit: null } : null,
    limitations,
    permissions: { deploy: false, mutateBusiness: false, changeCode: false, readTenantRecords: false },
    contentOrigin: "system_derived" as const,
    trustedInstructions: null,
  };
}

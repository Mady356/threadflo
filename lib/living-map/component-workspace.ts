import { assessFreshness, type EngineeringEvidence } from "./engineering";
import { pendingEngineeringApprovals } from "./engineering-health";
import { ENGINEERING_CAPABILITIES, ENGINEERING_DIAGNOSTICS, ENGINEERING_FINDINGS, ENGINEERING_RELEASE_EVIDENCE, ENGINEERING_TASKS } from "./engineering-registry";
import { GRAPH_EDGES, GRAPH_NODES, GRAPH_VERSION, getNode, memberIds } from "./graph";

export type ComponentOrigin = { kind: "finding" | "investigation"; id: string };
export type NoteStatus = "open" | "resolved" | "archived";
export type NoteLinks = { finding?: string; goal?: string };
export type NoteVersion = { version: number; author: string; updatedAt: string; text: string; status: NoteStatus; links: NoteLinks };
export type ComponentNote = NoteVersion & { id: string; component: string; createdAt: string; createdBy: string };

export const mapRoute = "/internal/control-room/map";
export const mapHref = (component: string, area = "map", inspector = "overview") =>
  mapRoute + "?" + new URLSearchParams({ component, area, inspector });

// MAP-001 is the accepted direction in Brain 08. This projection contains only
// a reviewed reference. The Brain owns the decision and its revision history.
export const brainDecision = {
  id: "MAP-001", revision: "2026-11-07", status: "approved" as const,
  title: "Internal Living Map and Control Room",
  rationale: "Keep workflow evidence, private operator context and engineering work together while preserving separate operational and execution permissions.",
  reference: "https://docs.google.com/document/d/1BdZkSM-xQZrUFpFvNwiVzhQPin08TTl4g0dyTlxqffo/edit#heading=h.6jwna11af462",
};
export const brainEngineering = "https://docs.google.com/document/d/1Ac4df_gKVuB_nLcQtbIlLv1iwHM8i5XcG5MEvbXoGRI/edit#heading=h.9rayuxqgdodq";

export function projectComponentRegistry(
  revision: string | null, changedSince: Parameters<typeof assessFreshness>[1],
) {
  const evidence = new Map(ENGINEERING_CAPABILITIES.map(capability => [capability.id, capability.evidence.flatMap(record =>
    record.layer === "verified" ? [{ ...record, freshness: assessFreshness(record, changedSince) }] : [])]));
  const components = GRAPH_NODES.map(node => {
    const descendants = new Set(memberIds(node.id));
    const capabilities = ENGINEERING_CAPABILITIES.filter(capability => capability.nodeIds.includes(node.id));
    const related = ENGINEERING_CAPABILITIES.filter(capability => capability.nodeIds.some(id => descendants.has(id)));
    const findings = [...new Set(related.flatMap(capability => capability.findings))];
    const investigations = ENGINEERING_TASKS.filter(task => related.some(capability => capability.id === task.capabilityId))
      .flatMap(task => ENGINEERING_DIAGNOSTICS.some(report => report.taskId === task.id) ? [task.id] : []);
    const verification = capabilities.flatMap(capability => evidence.get(capability.id) ?? []);
    const current = verification.filter(record => record.freshness.state === "current");
    const verifiedCapabilities = capabilities.filter(capability => evidence.get(capability.id)?.some(record =>
      record.result === "pass" && record.freshness.state === "current")).length;
    const state = current.some(record => record.result === "fail") ? "failing"
      : verifiedCapabilities && verifiedCapabilities === capabilities.length ? "verified"
      : verification.some(record => record.freshness.state === "stale") ? "stale"
      : verification.length ? "insufficient" : "unverified";
    const deployments = capabilities.flatMap(capability => capability.evidence.filter(
      (record): record is Extract<EngineeringEvidence, { layer: "deployed" }> => record.layer === "deployed",
    ));
    return { ...node, capabilities: capabilities.map(({ id, owner, coverage, requirements, tests, limitations }) =>
      ({ id, owner, coverage, requirements, tests, limitations })),
    findings, investigations, verification, state, verifiedCapabilities, deployments };
  });
  return {
    revision, graphVersion: GRAPH_VERSION, components, edges: GRAPH_EDGES,
    findings: ENGINEERING_FINDINGS,
    investigations: ENGINEERING_DIAGNOSTICS.map(({ taskId, objective, findings, diagnosis, review }) =>
      ({ id: taskId, title: objective, findings, summary: diagnosis.conclusion, status: review.status })),
    release: ENGINEERING_RELEASE_EVIDENCE, decisions: [brainDecision], approvals: pendingEngineeringApprovals(ENGINEERING_FINDINGS),
  };
}

export type ComponentRegistry = ReturnType<typeof projectComponentRegistry>;
export type Component = ComponentRegistry["components"][number];

export function containsOrigin(component: Pick<Component, "findings" | "investigations">, origin: ComponentOrigin) {
  return (origin.kind === "finding" ? component.findings : component.investigations).includes(origin.id);
}

export function assembleComponentSession(input: {
  sessionId: string; goal: string; componentIds: readonly string[];
}, context: {
  revision: string | null; writable: boolean;
  linkedWork: readonly { id: string; origin: ComponentOrigin }[]; registry: ComponentRegistry;
}) {
  const componentIds = [...new Set(input.componentIds)];
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(input.sessionId) ||
      !input.goal.trim() || input.goal.length > 850 || !componentIds.length || componentIds.length > 8 ||
      componentIds.some(id => !getNode(id))) throw new Error("invalid_component_context");
  const selected = context.registry.components.filter(component => componentIds.includes(component.id));
  const work = context.linkedWork.filter(goal => selected.some(component => containsOrigin(component, goal.origin)));
  return {
    schemaVersion: 1 as const, sessionId: input.sessionId, goal: input.goal.trim(), componentIds,
    knowledgeRead: { componentIds, decisions: context.registry.decisions.map(({ id }) => id), linkedGoals: work.map(({ id }) => id) },
    knowledgeWrite: context.writable ? { componentIds, resource: "component_notes" as const } : null,
    executionAuthority: null,
    pinned: { repository: context.revision, decisions: context.registry.decisions.map(({ id, revision }) => ({ id, revision })),
      evidence: selected.flatMap(component => component.verification.map(({ id, revision }) => ({ id, revision }))) },
    linkedWork: work.map(({ id, origin }) => ({ id, origin })),
    budget: { modelCalls: 0, execution: "requires_separate_approved_goal" as const },
  };
}

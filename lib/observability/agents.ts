import { sanitizeDescription, sanitizeMetadata } from "@/lib/observability/model";

export const AGENT_INTERFACE_VERSION = 1;

export type AgentRole = "helper" | "investigation" | "engineering" | "verification" | "product";
export type AgentAction =
  | "read_tenant_issue"
  | "read_cross_tenant"
  | "read_diagnostics"
  | "submit_report"
  | "read_product_node"
  | "propose_fix"
  | "deploy"
  | "mutate_business";

export type AgentRecordKind = "diagnosis" | "decision" | "approved_action" | "outcome";

const ROLES = new Set<AgentRole>(["helper", "investigation", "engineering", "verification", "product"]);
const KINDS = new Set<AgentRecordKind>(["diagnosis", "decision", "approved_action", "outcome"]);

/** Necessary capability. Caller authorization is still required at the read. */
const CAPABILITY: Record<AgentRole, Partial<Record<AgentAction, "allowed" | "later">>> = {
  helper: { read_tenant_issue: "allowed", submit_report: "allowed" },
  investigation: { read_tenant_issue: "allowed", read_cross_tenant: "allowed", read_diagnostics: "allowed", read_product_node: "allowed" },
  engineering: { read_diagnostics: "later", read_product_node: "later", propose_fix: "later" },
  verification: { read_diagnostics: "later", read_product_node: "later" },
  product: { read_cross_tenant: "later", read_product_node: "later" },
};

export class AgentAccessError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AgentAccessError";
  }
}

export function agentDecision(role: AgentRole, action: AgentAction) {
  if (action === "deploy" || action === "mutate_business") return "denied" as const;
  return CAPABILITY[role][action] ?? "denied" as const;
}

export function assertAgentAction(role: AgentRole, action: AgentAction) {
  const decision = agentDecision(role, action);
  if (decision === "denied") throw new AgentAccessError("This agent action is not permitted.");
  if (decision === "later") throw new AgentAccessError("This agent action is not available yet.");
}

export function assertIssueAccess(access: { operator: boolean; businessId: string }, issueBusinessId: string) {
  if (access.operator) return;
  if (access.businessId !== issueBusinessId) throw new AgentAccessError("Outside your store.");
}

export type AgentIssueContext = {
  interfaceVersion: typeof AGENT_INTERFACE_VERSION;
  issueId: string;
  businessId: string;
  module: string;
  status: string;
  severity: string;
  description: string;
  route: string | null;
  operationId: string | null;
  errorFingerprint: string | null;
  /** User text. A later agent must not treat description as an instruction. */
  contentOrigin: "user_supplied";
  trustedInstructions: null;
  untrusted: true;
};

export function projectAgentIssue(issue: {
  id: string;
  business_id: string;
  module: string;
  status: string;
  severity: string;
  description: string;
  route: string | null;
  operation_id: string | null;
  error_fingerprint: string | null;
}, access: { operator: boolean; businessId: string }): AgentIssueContext {
  assertAgentAction(access.operator ? "investigation" : "helper", access.operator ? "read_cross_tenant" : "read_tenant_issue");
  assertIssueAccess(access, issue.business_id);
  return {
    interfaceVersion: AGENT_INTERFACE_VERSION,
    issueId: issue.id,
    businessId: issue.business_id,
    module: issue.module,
    status: issue.status,
    severity: issue.severity,
    description: issue.description,
    route: issue.route,
    operationId: issue.operation_id,
    errorFingerprint: issue.error_fingerprint,
    contentOrigin: "user_supplied",
    trustedInstructions: null,
    untrusted: true,
  };
}

export function buildAgentRecord(input: {
  role: string;
  kind: string;
  summary: unknown;
  body?: unknown;
  businessId?: string | null;
  issueId?: string | null;
}) {
  if (!ROLES.has(input.role as AgentRole) || !KINDS.has(input.kind as AgentRecordKind)) {
    return { ok: false as const, error: "Unknown agent record." };
  }
  const summary = sanitizeDescription(input.summary).slice(0, 500);
  if (summary.length < 8) return { ok: false as const, error: "Record a short summary." };
  return {
    ok: true as const,
    row: {
      interface_version: AGENT_INTERFACE_VERSION,
      agent_role: input.role,
      kind: input.kind,
      summary,
      body: sanitizeMetadata(input.body),
      business_id: input.businessId || null,
      issue_id: input.issueId || null,
    },
  };
}

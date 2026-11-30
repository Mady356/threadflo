import { CONNECT_CONTRACT_VERSION } from "./contract";

/**
 * Durable handoff. A source version is not an observation: the same version may be
 * observed again with a different run and timestamp. There is no distributed transaction
 * with the operational database; consumers ack this outbox.
 */
export interface EvidenceEnvelope {
  contractVersion: typeof CONNECT_CONTRACT_VERSION;
  event: "observation" | "deletion" | "revocation" | "tenant_purge";
  tenantId: string;
  businessId: string | null;
  connectionId: string | null;
  provider: string | null;
  providerAccountId: string | null;
  datasetKey: string | null;
  nativeId: string | null;
  identityScope: "account" | "dataset" | "parent" | null;
  versionId: string | null;
  sourceVersion: string | null;
  observationId: string | null;
  runId: string | null;
  observedAt: string | null;
  completeness: string | null;
  sourceState: "present" | "deleted" | "cancelled" | null;
  outOfOrder: boolean;
  evidenceClass: "provider" | "uploaded" | "manual" | "provider_report";
  verifiedProvider: boolean;
  schemaVersion: typeof CONNECT_CONTRACT_VERSION;
}

export function buildEvidenceEnvelope(input: Omit<EvidenceEnvelope, "contractVersion" | "schemaVersion">): EvidenceEnvelope {
  return { contractVersion: CONNECT_CONTRACT_VERSION, schemaVersion: CONNECT_CONTRACT_VERSION, ...input };
}

/** Same receipt is a replay. A different receipt for an acked event is a conflict. */
export function ackDecision(existing: { deliveredAt: string | null; receipt: string | null } | null, receipt: string): "missing" | "ack" | "replay" | "conflict" {
  if (!existing) return "missing";
  if (!existing.deliveredAt) return "ack";
  return existing.receipt === receipt ? "replay" : "conflict";
}

/**
 * A provider response that arrives after revocation is not stored.
 * The request itself cannot be recalled. Callers roll back the page transaction.
 */
export function uncommittedResponseDisposition(consent: "allow" | string): "persist" | "discard" {
  return consent === "allow" ? "persist" : "discard";
}

/** Future webhook ingress. Not implemented. The body is never evidence. */
export interface WebhookReceipt {
  contractVersion: typeof CONNECT_CONTRACT_VERSION;
  provider: string;
  receivedAt: string;
  verification: "hmac";
  action: "enqueue_run";
}

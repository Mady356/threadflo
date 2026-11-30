import { CONNECT_CONTRACT_VERSION } from "./contract";

/**
 * Durable handoff, contract 1.2. A source version is not an observation.
 * Chronology is sourceUpdatedAt, then versionNo, then observedAt.
 * versionId, observationId and the outbox sequence are identities, not clocks.
 * Agent 2 has not published a destination contract; this revision is recorded, not frozen.
 */
/** Source cancellation is `deletion` with `sourceState: cancelled`. Agent 2's consumer applies that pair; a separate event name would be stored as an ordinary observation. */
export type EvidenceEvent = "observation" | "deletion" | "revocation" | "tenant_purge" | "privacy_purge";
export type EvidenceClass = "synthetic" | "provider" | "provider_report" | "uploaded" | "manual";

export interface EvidenceEnvelope {
  contractVersion: typeof CONNECT_CONTRACT_VERSION;
  schemaVersion: typeof CONNECT_CONTRACT_VERSION;
  event: EvidenceEvent;
  /** Unique delivery identity. Acknowledgement is idempotent on this value, not on a version id. */
  deliveryId: string;
  tenantId: string;
  businessId: string | null;
  connectionId: string | null;
  provider: string | null;
  /** Stable provider account id. Never the display name. Omitted from a privacy purge. */
  providerAccountId: string | null;
  datasetKey: string | null;
  objectType: string | null;
  nativeId: string | null;
  identityScope: "account" | "dataset" | "parent" | null;
  /** Parent identity. Not a prefix of nativeId. Agent 2 reads this name. */
  parentKey: string | null;
  recordId: string | null;
  versionId: string | null;
  versionNo: number | null;
  payloadHash: string | null;
  sourceVersion: string | null;
  /** Adapter manifest synthetic flag. Evidence class stays the kind of record. */
  synthetic: boolean;
  /** synthetic_adapter, fixture_transport, or provider. synthetic follows this, not the provider name alone. */
  evidenceOrigin: "synthetic_adapter" | "fixture_transport" | "provider" | null;
  purpose: string | null;
  observationId: string | null;
  sourceCreatedAt: string | null;
  sourceUpdatedAt: string | null;
  observedAt: string | null;
  runId: string | null;
  completeness: string | null;
  runCompleteness: string | null;
  sourceState: "present" | "deleted" | "cancelled" | null;
  outOfOrder: boolean;
  evidenceClass: EvidenceClass | null;
  verifiedProvider: boolean;
  consentId: string | null;
  sensitiveRestricted: boolean;
  subprocessors: string[];
  thirdPartyAi: boolean;
  modelTraining: false;
  chronology: "sourceUpdatedAt,versionNo,observedAt";
}

export function buildEvidenceEnvelope(input: Omit<EvidenceEnvelope, "contractVersion" | "schemaVersion" | "chronology" | "modelTraining">): EvidenceEnvelope {
  const envelope: EvidenceEnvelope = {
    ...input,
    contractVersion: "1.2",
    schemaVersion: "1.2",
    chronology: "sourceUpdatedAt,versionNo,observedAt",
    modelTraining: false,
  };
  validateEvidenceEnvelope(envelope);
  return envelope;
}

/** Keep aligned with research.assert_evidence_envelope. */
export function validateEvidenceEnvelope(envelope: EvidenceEnvelope) {
  if (envelope.contractVersion !== "1.2" || envelope.schemaVersion !== "1.2") throw new Error("evidence contract must be 1.2");
  if (!envelope.deliveryId || envelope.deliveryId.length < 8) throw new Error("deliveryId is required");
  if (envelope.chronology !== "sourceUpdatedAt,versionNo,observedAt") throw new Error("chronology must not be an id order");
  if (envelope.modelTraining !== false) throw new Error("model training is not a delivery mode");
  if (envelope.event === "privacy_purge") {
    if (envelope.nativeId || envelope.objectType) throw new Error("a consent privacy purge keeps no native identity");
    if (!envelope.businessId || !envelope.consentId) throw new Error("a consent privacy purge names the business and consent");
    return;
  }
  if (envelope.event === "tenant_purge") {
    if (envelope.nativeId || envelope.objectType || envelope.providerAccountId) throw new Error("a tenant purge keeps no account or native identity");
    if (!("businessId" in envelope)) throw new Error("a tenant purge copies the business id before the tenant row is deleted");
    return;
  }
  if (envelope.event === "observation" || envelope.event === "deletion") {
    for (const key of ["tenantId", "objectType", "nativeId", "recordId", "versionId", "payloadHash", "evidenceClass"] as const) {
      if (!envelope[key]) throw new Error(`${envelope.event} requires ${key}`);
    }
    if (envelope.identityScope !== "account" && envelope.identityScope !== "dataset" && envelope.identityScope !== "parent") {
      throw new Error(`${envelope.event} requires identityScope`);
    }
    if (typeof envelope.synthetic !== "boolean") throw new Error(`${envelope.event} requires synthetic`);
    if (envelope.evidenceOrigin !== "provider" && envelope.evidenceOrigin !== "synthetic_adapter" && envelope.evidenceOrigin !== "fixture_transport") {
      throw new Error(`${envelope.event} requires evidenceOrigin`);
    }
    if ((envelope.evidenceOrigin !== "provider") !== envelope.synthetic) throw new Error("synthetic must follow evidenceOrigin");
    if (envelope.sourceUpdatedAt === undefined) throw new Error(`${envelope.event} requires the sourceUpdatedAt key`);
    if (envelope.evidenceClass === "provider" && !envelope.verifiedProvider) throw new Error("provider evidence must be verified");
    if (envelope.evidenceClass !== "provider" && envelope.verifiedProvider) throw new Error("only provider-origin evidence is verified");
    if (envelope.synthetic && envelope.verifiedProvider) throw new Error("synthetic evidence is not verified provider evidence");
  }
  if (envelope.event === "observation") {
    for (const key of ["observationId", "runId"] as const) {
      if (!envelope[key]) throw new Error(`observation requires ${key}`);
    }
    if (envelope.versionNo == null) throw new Error("observation requires versionNo");
  }
  if (envelope.event === "deletion" && envelope.sourceState !== "deleted" && envelope.sourceState !== "cancelled") {
    throw new Error("deletion sourceState is deleted or cancelled");
  }
  if (envelope.event === "revocation" && !envelope.consentId) throw new Error("revocation requires consentId");
}

/** Same receipt is a replay. A different receipt for an acked event is a conflict. */
export function ackDecision(existing: { deliveredAt: string | null; receipt: string | null } | null, receipt: string): "missing" | "ack" | "replay" | "conflict" {
  if (!existing) return "missing";
  if (!existing.deliveredAt) return "ack";
  return existing.receipt === receipt ? "replay" : "conflict";
}

/** A provider response that arrives after revocation is not stored. The request itself cannot be recalled. */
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

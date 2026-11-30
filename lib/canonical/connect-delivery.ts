/**
 * Connect contract 1.1 consumer. Incomplete envelopes are refused.
 * Transport dedupe stays Agent 1's outbox key. Destination idempotency stays
 * the canonical receipt. observedAt is never copied into sourceUpdatedAt.
 * A connection id is never part of the identity.
 */
import { completeIdentityKey, identityKeyMaterial, type IdentityKey } from "./identity";
import { applyObservation, emptyProjection, type ProjectionState, type SourceState } from "./projection";

export const CONNECT_ENVELOPE_VERSION = "1.1";

export type ConnectEvent = "observation" | "deletion" | "revocation" | "tenant_purge";

/** Fields Agent 1 actually publishes, plus the fields this consumer requires and they do not yet send. */
export type ConnectEnvelope = {
  contractVersion: typeof CONNECT_ENVELOPE_VERSION;
  schemaVersion: typeof CONNECT_ENVELOPE_VERSION;
  event: ConnectEvent;
  tenantId: string;
  businessId?: string | null;
  connectionId?: string | null;
  provider?: string | null;
  providerAccountId?: string | null;
  datasetKey?: string | null;
  nativeId?: string | null;
  identityScope?: "account" | "dataset" | "parent" | null;
  objectType?: string | null;
  parentKey?: string | null;
  versionId?: string | null;
  sourceVersion?: string | null;
  observationId?: string | null;
  runId?: string | null;
  observedAt?: string | null;
  sourceCreatedAt?: string | null;
  sourceUpdatedAt?: string | null;
  payloadHash?: string | null;
  completeness?: string | null;
  sourceState?: SourceState | null;
  outOfOrder?: boolean;
  evidenceClass?: "provider" | "uploaded" | "manual" | "provider_report" | null;
  verifiedProvider?: boolean | null;
  synthetic?: boolean | null;
};

export type ConnectGap =
  | "business_id"
  | "provider"
  | "provider_account"
  | "object_type"
  | "identity_scope"
  | "native_id"
  | "parent_key"
  | "qualified_native_id"
  | "payload_hash"
  | "source_updated_at_absent"
  | "synthetic_unspecified"
  | "version_id"
  | "observed_at"
  | "source_state";

export type EvidenceGrade = "source_native" | "file_import" | "manual_entry" | "provider_report" | "synthetic";

const blank = (value: string | null | undefined) => value == null || value.trim() === "";

export function connectGaps(envelope: ConnectEnvelope): ConnectGap[] {
  const gaps: ConnectGap[] = [];
  if (blank(envelope.businessId)) gaps.push("business_id");
  if (envelope.event !== "tenant_purge" && blank(envelope.provider)) gaps.push("provider");
  if (envelope.event === "revocation" && blank(envelope.providerAccountId)) gaps.push("provider_account");
  if (envelope.event === "revocation" || envelope.event === "tenant_purge") return gaps;
  if (blank(envelope.providerAccountId)) gaps.push("provider_account");
  if (blank(envelope.objectType)) gaps.push("object_type");
  if (envelope.identityScope !== "account" && envelope.identityScope !== "dataset" && envelope.identityScope !== "parent") gaps.push("identity_scope");
  if (blank(envelope.nativeId)) gaps.push("native_id");
  if (envelope.identityScope === "parent" && blank(envelope.parentKey)) gaps.push("parent_key");
  if (envelope.identityScope === "parent" && envelope.parentKey && envelope.nativeId?.startsWith(`${envelope.parentKey}:`)) gaps.push("qualified_native_id");
  if (blank(envelope.versionId)) gaps.push("version_id");
  if (blank(envelope.payloadHash)) gaps.push("payload_hash");
  if (!Object.prototype.hasOwnProperty.call(envelope, "sourceUpdatedAt")) gaps.push("source_updated_at_absent");
  if (typeof envelope.synthetic !== "boolean") gaps.push("synthetic_unspecified");
  if (blank(envelope.observedAt)) gaps.push("observed_at");
  if (envelope.event === "deletion" && envelope.sourceState !== "deleted" && envelope.sourceState !== "cancelled") gaps.push("source_state");
  return gaps;
}

export function evidenceGrade(envelope: ConnectEnvelope): EvidenceGrade | null {
  if (typeof envelope.synthetic !== "boolean") return null;
  if (envelope.synthetic) return "synthetic";
  if (envelope.evidenceClass === "uploaded") return "file_import";
  if (envelope.evidenceClass === "manual") return "manual_entry";
  if (envelope.evidenceClass === "provider_report") return "provider_report";
  if (envelope.evidenceClass === "provider" && envelope.verifiedProvider === true) return "source_native";
  return null;
}

export function identityFromEnvelope(envelope: ConnectEnvelope):
  | { ok: true; key: IdentityKey; material: string; connectionId: string | null; datasetSighting: string | null }
  | { ok: false; reason: string } {
  const gaps = connectGaps(envelope);
  if (gaps.length) return { ok: false, reason: gaps[0] };
  const built = completeIdentityKey({
    businessId: envelope.businessId as string,
    provider: envelope.provider as string,
    providerAccountId: envelope.providerAccountId as string,
    connectionId: envelope.connectionId ?? null,
    datasetKey: envelope.identityScope === "dataset" ? envelope.datasetKey ?? null : null,
    objectType: envelope.objectType as string,
    scope: envelope.identityScope as "account" | "dataset" | "parent",
    parentKey: envelope.identityScope === "parent" ? envelope.parentKey ?? null : null,
    externalId: envelope.nativeId ?? null,
  });
  if (!built.ok) return built;
  if (envelope.identityScope === "dataset" && blank(envelope.datasetKey)) return { ok: false, reason: "dataset_required" };
  return {
    ok: true,
    key: built.key,
    material: identityKeyMaterial(built.key),
    connectionId: built.connectionId,
    datasetSighting: envelope.identityScope === "account" ? envelope.datasetKey ?? null : null,
  };
}

export type DeliveryState = {
  projection: ProjectionState;
  quarantines: Array<{ businessId: string; provider: string; providerAccountId: string | null }>;
  acks: Record<string, string>;
};

export function emptyDelivery(businessId: string): DeliveryState {
  return { projection: emptyProjection(businessId), quarantines: [], acks: {} };
}

export function quarantined(state: DeliveryState, envelope: ConnectEnvelope): boolean {
  return state.quarantines.some((row) => row.businessId === envelope.businessId
    && (row.provider === "*" || row.provider === envelope.provider)
    && (row.providerAccountId == null || row.providerAccountId === envelope.providerAccountId));
}

export function acceptConnectEvent(state: DeliveryState, envelope: ConnectEnvelope, normalizer = { id: "connect.normalize", version: "1" }): {
  state: DeliveryState;
  applied: boolean;
  effect: string;
  gaps: ConnectGap[];
  ackReceipt: string | null;
  identityMaterial: string | null;
  grade: EvidenceGrade | null;
} {
  const gaps = connectGaps(envelope);
  const grade = evidenceGrade(envelope);
  if (envelope.event === "revocation") {
    if (gaps.includes("business_id") || gaps.includes("provider")) {
      return { state, applied: false, effect: "incomplete_revocation", gaps, ackReceipt: null, identityMaterial: null, grade };
    }
    const next = {
      ...state,
      quarantines: [...state.quarantines, {
        businessId: envelope.businessId as string,
        provider: envelope.provider as string,
        providerAccountId: blank(envelope.providerAccountId) ? null : envelope.providerAccountId as string,
      }],
    };
    return { state: next, applied: true, effect: blank(envelope.providerAccountId) ? "provider_quarantine" : "account_quarantine", gaps: gaps.filter((gap) => gap === "provider_account"), ackReceipt: null, identityMaterial: null, grade };
  }
  if (envelope.event === "tenant_purge") {
    if (gaps.includes("business_id")) return { state, applied: false, effect: "incomplete_purge", gaps, ackReceipt: null, identityMaterial: null, grade };
    const purged = {
      ...state,
      quarantines: [...state.quarantines, { businessId: envelope.businessId as string, provider: "*", providerAccountId: null }],
    };
    return { state: purged, applied: true, effect: "purge_canon_only", gaps, ackReceipt: null, identityMaterial: null, grade };
  }
  if (gaps.length) return { state, applied: false, effect: "incomplete_envelope", gaps, ackReceipt: null, identityMaterial: null, grade };
  if (grade == null || grade === "synthetic") {
    return { state, applied: false, effect: grade == null ? "evidence_grade_unknown" : "synthetic_not_merchant_evidence", gaps, ackReceipt: null, identityMaterial: null, grade };
  }
  if (quarantined(state, envelope)) {
    return { state, applied: false, effect: "revocation_already_applied", gaps, ackReceipt: null, identityMaterial: null, grade };
  }
  const identity = identityFromEnvelope(envelope);
  if (!identity.ok) return { state, applied: false, effect: identity.reason, gaps, ackReceipt: null, identityMaterial: null, grade };
  const observationId = envelope.observationId ?? envelope.versionId;
  if (observationId && state.acks[observationId]) {
    return { state, applied: false, effect: "already_applied", gaps, ackReceipt: state.acks[observationId], identityMaterial: identity.material, grade };
  }
  const projected = applyObservation(state.projection, {
    businessId: envelope.businessId as string,
    sourceVersionId: envelope.versionId as string,
    payloadHash: envelope.payloadHash as string,
    sourceUpdatedAt: envelope.sourceUpdatedAt ?? null,
    collectedAt: envelope.observedAt as string,
    sourceState: envelope.event === "deletion" ? envelope.sourceState as SourceState : envelope.sourceState ?? "present",
    normalizerId: normalizer.id,
    normalizerVersion: normalizer.version,
    consent: "granted",
    inCollection: true,
  });
  const ackReceipt = `canon1:${envelope.businessId}:${envelope.versionId}:${envelope.payloadHash}:${normalizer.id}:${normalizer.version}`;
  const acks = observationId ? { ...state.acks, [observationId]: ackReceipt } : state.acks;
  return {
    state: { ...state, projection: projected.state, acks },
    applied: projected.applied,
    effect: projected.effect,
    gaps,
    ackReceipt,
    identityMaterial: identity.material,
    grade,
  };
}

/** Pin of Agent 1's ackDecision at eb0663c. Same receipt replays. A different receipt conflicts. */
export function upstreamAckDecision(existing: { deliveredAt: string | null; receipt: string | null } | null, receipt: string): "missing" | "ack" | "replay" | "conflict" {
  if (!existing) return "missing";
  if (!existing.deliveredAt) return "ack";
  return existing.receipt === receipt ? "replay" : "conflict";
}

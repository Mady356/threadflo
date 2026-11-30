/**
 * Connect contract 1.2 consumer. Any other envelope version is refused.
 * A native id that still contains its parent prefix is refused.
 * Transport dedupe is deliveryId. Destination idempotency is the canonical receipt.
 * A failed projection does not produce that receipt.
 * In-memory quarantine is a prototype. Durable tombstones are specified in the draft SQL.
 */
import { completeIdentityKey, identityKeyMaterial, type IdentityKey } from "./identity";
import { applyObservation, emptyProjection, purgeVersions, type ProjectionState, type SourceState } from "./projection";

export const CONNECT_ENVELOPE_VERSION = "1.2";
export const CONNECT_CHRONOLOGY = "sourceUpdatedAt,versionNo,observedAt";

export type ConnectEvent = "observation" | "deletion" | "revocation" | "tenant_purge" | "privacy_purge";

export type ConnectEnvelope = {
  contractVersion?: string;
  schemaVersion?: string;
  event?: ConnectEvent | string;
  deliveryId?: string | null;
  tenantId?: string | null;
  businessId?: string | null;
  connectionId?: string | null;
  provider?: string | null;
  providerAccountId?: string | null;
  datasetKey?: string | null;
  nativeId?: string | null;
  identityScope?: "account" | "dataset" | "parent" | null;
  objectType?: string | null;
  parentKey?: string | null;
  recordId?: string | null;
  versionId?: string | null;
  versionNo?: number | null;
  sourceVersion?: string | null;
  observationId?: string | null;
  runId?: string | null;
  observedAt?: string | null;
  sourceCreatedAt?: string | null;
  sourceUpdatedAt?: string | null;
  payloadHash?: string | null;
  completeness?: string | null;
  runCompleteness?: string | null;
  sourceState?: SourceState | null;
  outOfOrder?: boolean;
  evidenceClass?: "synthetic" | "provider" | "uploaded" | "manual" | "provider_report" | null;
  verifiedProvider?: boolean | null;
  synthetic?: boolean | null;
  consentId?: string | null;
  sensitiveRestricted?: boolean | null;
  subprocessors?: string[] | null;
  thirdPartyAi?: boolean | null;
  modelTraining?: boolean | null;
  chronology?: string | null;
};

export type ConnectGap =
  | "unsupported_version"
  | "unsupported_event"
  | "chronology"
  | "model_training"
  | "delivery_id"
  | "business_id"
  | "provider"
  | "provider_account"
  | "object_type"
  | "identity_scope"
  | "native_id"
  | "parent_key"
  | "qualified_native_id"
  | "native_identity_on_purge"
  | "payload_hash"
  | "source_updated_at_absent"
  | "synthetic_unspecified"
  | "synthetic_verified_conflict"
  | "version_id"
  | "version_no"
  | "record_id"
  | "observed_at"
  | "source_state"
  | "consent_id";

export type EvidenceGrade = "source_native" | "file_import" | "manual_entry" | "provider_report" | "synthetic";

const blank = (value: string | null | undefined) => value == null || value.trim() === "";

export function connectGaps(envelope: ConnectEnvelope): ConnectGap[] {
  const gaps: ConnectGap[] = [];
  if (envelope.contractVersion !== CONNECT_ENVELOPE_VERSION || envelope.schemaVersion !== CONNECT_ENVELOPE_VERSION) {
    return ["unsupported_version"];
  }
  if (envelope.chronology !== CONNECT_CHRONOLOGY) gaps.push("chronology");
  if (envelope.modelTraining !== false) gaps.push("model_training");
  if (blank(envelope.deliveryId)) gaps.push("delivery_id");
  if (envelope.event === "privacy_purge") {
    if (blank(envelope.businessId)) gaps.push("business_id");
    if (blank(envelope.provider)) gaps.push("provider");
    if (blank(envelope.consentId)) gaps.push("consent_id");
    if (!blank(envelope.nativeId) || !blank(envelope.objectType)) gaps.push("native_identity_on_purge");
    return gaps;
  }
  if (envelope.event === "tenant_purge") {
    if (blank(envelope.businessId)) gaps.push("business_id");
    if (!blank(envelope.nativeId) || !blank(envelope.objectType) || !blank(envelope.providerAccountId)) gaps.push("native_identity_on_purge");
    return gaps;
  }
  if (envelope.event !== "observation" && envelope.event !== "deletion" && envelope.event !== "revocation") {
    gaps.push("unsupported_event");
    return gaps;
  }
  if (blank(envelope.businessId)) gaps.push("business_id");
  if (blank(envelope.provider)) gaps.push("provider");
  if (envelope.event === "revocation") {
    if (blank(envelope.consentId)) gaps.push("consent_id");
    if (blank(envelope.providerAccountId)) gaps.push("provider_account");
    return gaps;
  }
  if (blank(envelope.providerAccountId)) gaps.push("provider_account");
  if (blank(envelope.objectType)) gaps.push("object_type");
  if (envelope.identityScope !== "account" && envelope.identityScope !== "dataset" && envelope.identityScope !== "parent") gaps.push("identity_scope");
  if (blank(envelope.nativeId)) gaps.push("native_id");
  if (envelope.identityScope === "parent" && blank(envelope.parentKey)) gaps.push("parent_key");
  if (envelope.identityScope === "parent" && envelope.parentKey && envelope.nativeId?.startsWith(`${envelope.parentKey}:`)) gaps.push("qualified_native_id");
  if (blank(envelope.recordId)) gaps.push("record_id");
  if (blank(envelope.versionId)) gaps.push("version_id");
  if (envelope.event === "observation" && typeof envelope.versionNo !== "number") gaps.push("version_no");
  if (blank(envelope.payloadHash)) gaps.push("payload_hash");
  if (!Object.prototype.hasOwnProperty.call(envelope, "sourceUpdatedAt")) gaps.push("source_updated_at_absent");
  if (typeof envelope.synthetic !== "boolean") gaps.push("synthetic_unspecified");
  if (envelope.synthetic === true && envelope.verifiedProvider === true) gaps.push("synthetic_verified_conflict");
  if (blank(envelope.observedAt)) gaps.push("observed_at");
  if (envelope.event === "deletion" && envelope.sourceState !== "deleted" && envelope.sourceState !== "cancelled") gaps.push("source_state");
  return gaps;
}

export function evidenceGrade(envelope: ConnectEnvelope): EvidenceGrade | null {
  if (typeof envelope.synthetic !== "boolean") return null;
  if (envelope.synthetic || envelope.evidenceClass === "synthetic") return "synthetic";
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

export type Hold = {
  businessId: string;
  kind: "revocation" | "privacy_purge" | "tenant_purge";
  provider: string | null;
  providerAccountId: string | null;
  consentId: string | null;
};

export type DeliveryState = {
  projection: ProjectionState;
  holds: Hold[];
  acks: Record<string, string>;
};

export function emptyDelivery(businessId: string): DeliveryState {
  return { projection: emptyProjection(businessId), holds: [], acks: {} };
}

function accountHold(hold: Hold, envelope: ConnectEnvelope): boolean {
  if (hold.businessId !== envelope.businessId) return false;
  if (hold.kind === "tenant_purge") return true;
  if (hold.provider !== envelope.provider) return false;
  if (hold.providerAccountId != null && hold.providerAccountId !== envelope.providerAccountId) return false;
  return true;
}

export function deliveryBlocked(state: DeliveryState, envelope: ConnectEnvelope): string | null {
  const holds = state.holds.filter((hold) => accountHold(hold, envelope));
  if (holds.some((hold) => hold.kind === "tenant_purge")) return "tenant_purged";
  if (envelope.versionId && state.projection.versions.some((version) => version.purged && version.sourceVersionId === envelope.versionId)) {
    return "purged_version_refused";
  }
  const privacy = holds.filter((hold) => hold.kind === "privacy_purge");
  if (privacy.some((hold) => hold.consentId != null && hold.consentId === envelope.consentId)) return "privacy_purged";
  if (privacy.length && (blank(envelope.consentId) || privacy.some((hold) => hold.consentId === envelope.consentId))) return "privacy_purged";
  const revoked = holds.filter((hold) => hold.kind === "revocation");
  if (revoked.some((hold) => hold.consentId === envelope.consentId || blank(envelope.consentId))) return "revocation_already_applied";
  return null;
}

function receiptFor(envelope: ConnectEnvelope, normalizer: { id: string; version: string }): string {
  return `canon1:${envelope.businessId}:${envelope.versionId ?? envelope.deliveryId}:${envelope.payloadHash ?? "lifecycle"}:${normalizer.id}:${normalizer.version}`;
}

function remembered(state: DeliveryState, envelope: ConnectEnvelope): string | null {
  return envelope.deliveryId ? state.acks[envelope.deliveryId] ?? null : null;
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
  const refuse = (effect: string, extra: ConnectGap[] = gaps) => ({
    state, applied: false, effect, gaps: extra, ackReceipt: null, identityMaterial: null, grade,
  });
  if (gaps.includes("unsupported_version") || gaps.includes("unsupported_event") || gaps.includes("chronology") || gaps.includes("model_training")) {
    return refuse("unsupported_envelope");
  }
  if (envelope.businessId !== state.projection.businessId) return refuse("tenant_boundary");
  const prior = remembered(state, envelope);
  if (prior) {
    return { state, applied: false, effect: "already_applied", gaps, ackReceipt: prior, identityMaterial: null, grade };
  }
  if (envelope.event === "revocation") {
    if (gaps.includes("business_id") || gaps.includes("provider") || gaps.includes("consent_id")) return refuse("incomplete_revocation");
    const account = blank(envelope.providerAccountId);
    const next: DeliveryState = {
      ...state,
      holds: [...state.holds, {
        businessId: envelope.businessId as string,
        kind: "revocation",
        provider: envelope.provider as string,
        providerAccountId: account ? null : envelope.providerAccountId as string,
        consentId: envelope.consentId as string,
      }],
    };
    const ack = receiptFor(envelope, normalizer);
    return {
      state: { ...next, acks: { ...next.acks, [envelope.deliveryId as string]: ack } },
      applied: true,
      effect: account ? "provider_quarantine" : "account_quarantine",
      gaps: gaps.filter((gap) => gap === "provider_account"),
      ackReceipt: ack,
      identityMaterial: null,
      grade,
    };
  }
  if (envelope.event === "privacy_purge") {
    if (gaps.length) return refuse("incomplete_privacy_purge");
    const account = envelope.providerAccountId ?? null;
    const projection = purgeVersions(state.projection, (version) => version.provider === envelope.provider
      && (account == null || version.providerAccountId === account));
    const ack = receiptFor(envelope, normalizer);
    const next: DeliveryState = {
      projection,
      holds: [...state.holds, {
        businessId: envelope.businessId as string,
        kind: "privacy_purge",
        provider: envelope.provider as string,
        providerAccountId: account,
        consentId: envelope.consentId as string,
      }],
      acks: { ...state.acks, [envelope.deliveryId as string]: ack },
    };
    return { state: next, applied: true, effect: "consent_privacy_purge", gaps, ackReceipt: ack, identityMaterial: null, grade };
  }
  if (envelope.event === "tenant_purge") {
    if (gaps.length) return refuse("incomplete_purge");
    const projection = purgeVersions(state.projection, () => true);
    const ack = receiptFor(envelope, normalizer);
    const next: DeliveryState = {
      projection,
      holds: [...state.holds, {
        businessId: envelope.businessId as string,
        kind: "tenant_purge",
        provider: null,
        providerAccountId: null,
        consentId: null,
      }],
      acks: { ...state.acks, [envelope.deliveryId as string]: ack },
    };
    return { state: next, applied: true, effect: "tenant_privacy_purge", gaps, ackReceipt: ack, identityMaterial: null, grade };
  }
  if (gaps.length) return refuse("incomplete_envelope");
  if (grade == null || grade === "synthetic") return refuse(grade == null ? "evidence_grade_unknown" : "synthetic_not_merchant_evidence");
  const blocked = deliveryBlocked(state, envelope);
  if (blocked) return refuse(blocked);
  const identity = identityFromEnvelope(envelope);
  if (!identity.ok) return refuse(identity.reason);
  const projected = applyObservation(state.projection, {
    businessId: envelope.businessId as string,
    identityMaterial: identity.material,
    provider: envelope.provider as string,
    providerAccountId: envelope.providerAccountId as string,
    recordId: envelope.recordId as string,
    versionNo: typeof envelope.versionNo === "number" ? envelope.versionNo : null,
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
  if (!projected.applied) return { state, applied: false, effect: projected.effect, gaps, ackReceipt: null, identityMaterial: identity.material, grade };
  const ack = receiptFor(envelope, normalizer);
  return {
    state: { ...state, projection: projected.state, acks: { ...state.acks, [envelope.deliveryId as string]: ack } },
    applied: true,
    effect: projected.effect,
    gaps,
    ackReceipt: ack,
    identityMaterial: identity.material,
    grade,
  };
}

/** Pin of Agent 1 acknowledge_evidence at 647ff7a. Same receipt replays. A different receipt conflicts. */
export function upstreamAckDecision(existing: { deliveredAt: string | null; receipt: string | null } | null, receipt: string): "missing" | "ack" | "replay" | "conflict" {
  if (!existing) return "missing";
  if (!existing.deliveredAt) return "ack";
  return existing.receipt === receipt ? "replay" : "conflict";
}

/** Projection destination semantics. Collection absence is not deletion. */
export type SourceState = "present" | "deleted" | "cancelled";

export type IncomingObservation = {
  businessId: string;
  sourceVersionId: string;
  payloadHash: string;
  sourceUpdatedAt: string | null;
  collectedAt: string;
  sourceState: SourceState;
  normalizerId: string;
  normalizerVersion: string;
  consent: "granted" | "revoked" | "absent";
  inCollection: boolean;
};

export type StoredVersion = IncomingObservation & { outOfOrder: boolean };

export type ProjectionState = {
  businessId: string;
  versions: StoredVersion[];
  receipts: string[];
  currentByNormalizer: Record<string, { sourceVersionId: string | null; selection: "source_time" | "collection_order_only" | "ambiguous" | "none"; freshnessAt: string | null }>;
};

const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

function instant(value: string): number {
  if (!INSTANT.test(value)) throw new Error("instant_must_be_utc");
  return Date.parse(value);
}

export function emptyProjection(businessId: string): ProjectionState {
  return { businessId, versions: [], receipts: [], currentByNormalizer: {} };
}

export function receiptKey(observation: IncomingObservation): string {
  return JSON.stringify([
    observation.businessId,
    observation.sourceVersionId,
    observation.normalizerId,
    observation.normalizerVersion,
    observation.payloadHash,
  ]);
}

export function applyObservation(state: ProjectionState, observation: IncomingObservation):
  { state: ProjectionState; applied: boolean; effect: string } {
  if (observation.businessId !== state.businessId) return { state, applied: false, effect: "tenant_boundary" };
  if (!observation.inCollection) return { state, applied: false, effect: "absence_is_not_deletion" };
  if (observation.consent !== "granted") return { state, applied: false, effect: "consent_blocked" };
  const key = receiptKey(observation);
  if (state.receipts.includes(key)) {
    const next = {
      ...state,
      currentByNormalizer: refresh(state, observation),
    };
    return { state: next, applied: true, effect: "freshness_only" };
  }
  const prior = state.versions.find((version) => version.businessId === observation.businessId
    && version.sourceVersionId === observation.sourceVersionId
    && version.normalizerId === observation.normalizerId
    && version.normalizerVersion === observation.normalizerVersion
    && version.payloadHash !== observation.payloadHash);
  if (prior) return { state, applied: false, effect: "source_version_conflict" };
  const stored: StoredVersion = { ...observation, outOfOrder: false };
  const selected = selectCurrent([...state.versions, stored], observation.normalizerId, observation.normalizerVersion);
  const versions = [...state.versions.map((version) => ({ ...version })), stored].map((version) => ({
    ...version,
    outOfOrder: Boolean(
      version.normalizerId === observation.normalizerId
      && version.normalizerVersion === observation.normalizerVersion
      && selected.sourceUpdatedAt
      && version.sourceUpdatedAt
      && version.sourceUpdatedAt < selected.sourceUpdatedAt,
    ),
  }));
  const next: ProjectionState = {
    ...state,
    versions,
    receipts: [...state.receipts, key],
    currentByNormalizer: {
      ...state.currentByNormalizer,
      [normalizerKey(observation)]: {
        sourceVersionId: selected.currentSourceVersionId,
        selection: selected.selection,
        freshnessAt: observation.collectedAt,
      },
    },
  };
  return { state: next, applied: true, effect: "version_stored" };
}

function normalizerKey(observation: { normalizerId: string; normalizerVersion: string }): string {
  return `${observation.normalizerId}@${observation.normalizerVersion}`;
}

function refresh(state: ProjectionState, observation: IncomingObservation): ProjectionState["currentByNormalizer"] {
  const key = normalizerKey(observation);
  const current = state.currentByNormalizer[key];
  if (!current) return state.currentByNormalizer;
  if (current.freshnessAt && instant(observation.collectedAt) <= instant(current.freshnessAt)) return state.currentByNormalizer;
  return { ...state.currentByNormalizer, [key]: { ...current, freshnessAt: observation.collectedAt } };
}

export function selectCurrent(versions: StoredVersion[], normalizerId: string, normalizerVersion: string): {
  currentSourceVersionId: string | null;
  selection: "source_time" | "collection_order_only" | "ambiguous" | "none";
  sourceUpdatedAt: string | null;
} {
  const relevant = versions.filter((version) => version.normalizerId === normalizerId && version.normalizerVersion === normalizerVersion);
  if (!relevant.length) return { currentSourceVersionId: null, selection: "none", sourceUpdatedAt: null };
  const timed = relevant.filter((version) => version.sourceUpdatedAt);
  const pool = timed.length ? timed : relevant;
  const stamp = (version: StoredVersion) => version.sourceUpdatedAt ?? version.collectedAt;
  const max = pool.map(stamp).sort().at(-1) ?? null;
  const top = pool.filter((version) => stamp(version) === max);
  const hashes = new Set(top.map((version) => version.payloadHash));
  if (hashes.size > 1) return { currentSourceVersionId: null, selection: "ambiguous", sourceUpdatedAt: timed.length ? max : null };
  return {
    currentSourceVersionId: top[0].sourceVersionId,
    selection: timed.length ? "source_time" : "collection_order_only",
    sourceUpdatedAt: timed.length ? max : null,
  };
}

export function planDeletion(input: { businessId: string; subjectKind: string; subjectId: string }): {
  businessId: string;
  subjectKind: string;
  subjectId: string;
  canon: "tombstone";
  originals: "propagate_to_connect";
  operationalMutations: [];
  crossMerchant: false;
} {
  if (!input.businessId || !input.subjectId) throw new Error("deletion_subject_required");
  return {
    businessId: input.businessId,
    subjectKind: input.subjectKind,
    subjectId: input.subjectId,
    canon: "tombstone",
    originals: "propagate_to_connect",
    operationalMutations: [],
    crossMerchant: false,
  };
}

export function planProjectionRecovery(kind:
  | "ack_lost"
  | "projection_failed"
  | "worker_crashed"
  | "consent_revoked_while_queued"): { retry: boolean; mutateOperations: false; action: string } {
  if (kind === "consent_revoked_while_queued") return { retry: false, mutateOperations: false, action: "quarantine" };
  return { retry: true, mutateOperations: false, action: "idempotent_replay" };
}

/**
 * Destination projection. Current state is one pointer per business identity
 * and normalizer. Version numbers compare only inside one source-record lineage.
 * source version ids and delivery ids are not clocks.
 *
 * planDeletion and the in-memory quarantine are prototypes. Durable deletion is
 * the draft SQL transaction, and it is not installed.
 */
export type SourceState = "present" | "deleted" | "cancelled";

export type IncomingObservation = {
  businessId: string;
  identityMaterial: string;
  provider: string;
  providerAccountId: string;
  recordId: string;
  versionNo: number | null;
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

export type StoredVersion = IncomingObservation & {
  outOfOrder: boolean;
  purged: boolean;
  priorSourceStates: SourceState[];
};

export type CurrentPointer = {
  sourceVersionId: string | null;
  selection: "source_time" | "lineage_version" | "collection_order_only" | "ambiguous" | "none";
  freshnessAt: string | null;
};

export type ProjectionState = {
  businessId: string;
  versions: StoredVersion[];
  receipts: string[];
  currentBySubject: Record<string, CurrentPointer>;
};

export const PROJECTION_PERSISTENCE = "prototype" as const;

const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

/** One UTC instant, whatever offset the producer used. Session timezone text is not an order. */
export function canonicalInstant(value: string): string {
  if (!INSTANT.test(value)) throw new Error("instant_must_be_utc");
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) throw new Error("instant_must_be_utc");
  return new Date(parsed).toISOString();
}

function instant(value: string): number {
  return Date.parse(canonicalInstant(value));
}

export function projectionSubjectKey(observation: { identityMaterial: string; normalizerId: string; normalizerVersion: string }): string {
  return JSON.stringify([observation.identityMaterial, observation.normalizerId, observation.normalizerVersion]);
}

export function emptyProjection(businessId: string): ProjectionState {
  return { businessId, versions: [], receipts: [], currentBySubject: {} };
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

/** a is strictly later than b. Version numbers are ignored across record ids. Ids are not compared. */
function strictlyLater(a: StoredVersion, b: StoredVersion): boolean {
  const at = a.sourceUpdatedAt;
  const bt = b.sourceUpdatedAt;
  if (at && bt && at !== bt) return at > bt;
  if (at && !bt) return true;
  if (!at && bt) return false;
  if (a.recordId !== b.recordId) return false;
  if (a.versionNo != null && b.versionNo != null && a.versionNo !== b.versionNo) return a.versionNo > b.versionNo;
  if (a.collectedAt !== b.collectedAt) return instant(a.collectedAt) > instant(b.collectedAt);
  return false;
}

export function applyObservation(state: ProjectionState, observation: IncomingObservation):
  { state: ProjectionState; applied: boolean; effect: string } {
  if (observation.businessId !== state.businessId) return { state, applied: false, effect: "tenant_boundary" };
  try {
    observation = {
      ...observation,
      sourceUpdatedAt: observation.sourceUpdatedAt ? canonicalInstant(observation.sourceUpdatedAt) : null,
      collectedAt: canonicalInstant(observation.collectedAt),
    };
  } catch {
    return { state, applied: false, effect: "instant_not_utc" };
  }
  if (!observation.inCollection) return { state, applied: false, effect: "absence_is_not_deletion" };
  if (observation.consent !== "granted") return { state, applied: false, effect: "consent_blocked" };
  if (state.versions.some((version) => version.purged && version.sourceVersionId === observation.sourceVersionId)) {
    return { state, applied: false, effect: "purged_version_refused" };
  }
  const key = receiptKey(observation);
  if (state.receipts.includes(key)) {
    const existing = state.versions.find((version) => version.sourceVersionId === observation.sourceVersionId
      && version.normalizerId === observation.normalizerId
      && version.normalizerVersion === observation.normalizerVersion
      && version.payloadHash === observation.payloadHash);
    if (existing && existing.sourceState !== observation.sourceState) {
      const versions = state.versions.map((version) => version === existing ? {
        ...version,
        priorSourceStates: [...version.priorSourceStates, version.sourceState],
        sourceState: observation.sourceState,
      } : version);
      return { state: { ...state, versions, currentBySubject: refresh({ ...state, versions }, observation) }, applied: true, effect: "source_state_recorded" };
    }
    return { state: { ...state, currentBySubject: refresh(state, observation) }, applied: true, effect: "freshness_only" };
  }
  const conflict = state.versions.find((version) => version.businessId === observation.businessId
    && version.sourceVersionId === observation.sourceVersionId
    && version.normalizerId === observation.normalizerId
    && version.normalizerVersion === observation.normalizerVersion
    && version.payloadHash !== observation.payloadHash);
  if (conflict) return { state, applied: false, effect: "source_version_conflict" };
  const stored: StoredVersion = { ...observation, outOfOrder: false, purged: false, priorSourceStates: [] };
  const versions = [...state.versions.map((version) => ({ ...version })), stored];
  const selected = selectCurrent(versions, observation.identityMaterial, observation.normalizerId, observation.normalizerVersion);
  const subject = projectionSubjectKey(observation);
  const stamped = versions.map((version) => ({
    ...version,
    outOfOrder: projectionSubjectKey(version) === subject && versions.some((other) => projectionSubjectKey(other) === subject && strictlyLater(other, version)),
  }));
  return {
    state: {
      ...state,
      versions: stamped,
      receipts: [...state.receipts, key],
      currentBySubject: {
        ...state.currentBySubject,
        [subject]: {
          sourceVersionId: selected.currentSourceVersionId,
          selection: selected.selection,
          freshnessAt: observation.collectedAt,
        },
      },
    },
    applied: true,
    effect: "version_stored",
  };
}

function refresh(state: ProjectionState, observation: IncomingObservation): ProjectionState["currentBySubject"] {
  const key = projectionSubjectKey(observation);
  const current = state.currentBySubject[key];
  if (!current) return state.currentBySubject;
  if (current.freshnessAt && instant(observation.collectedAt) <= instant(current.freshnessAt)) return state.currentBySubject;
  return { ...state.currentBySubject, [key]: { ...current, freshnessAt: observation.collectedAt } };
}

export function selectCurrent(versions: StoredVersion[], identityMaterial: string, normalizerId: string, normalizerVersion: string): {
  currentSourceVersionId: string | null;
  selection: CurrentPointer["selection"];
  sourceUpdatedAt: string | null;
} {
  const relevant = versions.filter((version) => !version.purged
    && version.identityMaterial === identityMaterial
    && version.normalizerId === normalizerId
    && version.normalizerVersion === normalizerVersion);
  if (!relevant.length) return { currentSourceVersionId: null, selection: "none", sourceUpdatedAt: null };
  const frontier = relevant.filter((version) => !relevant.some((other) => strictlyLater(other, version)));
  const distinct = new Map(frontier.map((version) => [version.sourceVersionId + "\n" + version.payloadHash, version]));
  if (distinct.size !== 1) return { currentSourceVersionId: null, selection: "ambiguous", sourceUpdatedAt: frontier[0]?.sourceUpdatedAt ?? null };
  const winner = [...distinct.values()][0];
  const decidedByTime = relevant.some((version) => version.sourceUpdatedAt && winner.sourceUpdatedAt && version.sourceUpdatedAt !== winner.sourceUpdatedAt);
  const decidedByLineage = !decidedByTime && relevant.some((version) => version.recordId === winner.recordId && version.versionNo != null && winner.versionNo != null && version.versionNo !== winner.versionNo);
  return {
    currentSourceVersionId: winner.sourceVersionId,
    selection: decidedByTime ? "source_time" : decidedByLineage ? "lineage_version" : winner.sourceUpdatedAt ? "source_time" : "collection_order_only",
    sourceUpdatedAt: winner.sourceUpdatedAt,
  };
}

export function purgeVersions(state: ProjectionState, match: (version: StoredVersion) => boolean): ProjectionState {
  const versions = state.versions.map((version) => match(version) ? { ...version, purged: true } : version);
  const currentBySubject = { ...state.currentBySubject };
  for (const version of versions) {
    const key = projectionSubjectKey(version);
    const selected = selectCurrent(versions, version.identityMaterial, version.normalizerId, version.normalizerVersion);
    currentBySubject[key] = {
      sourceVersionId: selected.currentSourceVersionId,
      selection: selected.selection,
      freshnessAt: currentBySubject[key]?.freshnessAt ?? null,
    };
  }
  return { ...state, versions, currentBySubject };
}

export function planDeletion(input: { businessId: string; subjectKind: string; subjectId: string; scope?: "source" | "consent" | "tenant" }): {
  businessId: string;
  subjectKind: string;
  subjectId: string;
  scope: "source" | "consent" | "tenant";
  canon: "tombstone";
  originals: "propagate_to_connect";
  operationalMutations: [];
  crossMerchant: false;
  persistence: "prototype";
} {
  if (!input.businessId || !input.subjectId) throw new Error("deletion_subject_required");
  return {
    businessId: input.businessId,
    subjectKind: input.subjectKind,
    subjectId: input.subjectId,
    scope: input.scope ?? "source",
    canon: "tombstone",
    originals: "propagate_to_connect",
    operationalMutations: [],
    crossMerchant: false,
    persistence: PROJECTION_PERSISTENCE,
  };
}

export function planProjectionRecovery(kind:
  | "ack_lost"
  | "projection_failed"
  | "worker_crashed"
  | "consent_revoked_while_queued"): { retry: boolean; mutateOperations: false; action: string; acknowledgement: "replay_existing_receipt" | "none" } {
  if (kind === "projection_failed") return { retry: false, mutateOperations: false, action: "leave_unacked", acknowledgement: "none" };
  if (kind === "consent_revoked_while_queued") return { retry: false, mutateOperations: false, action: "quarantine", acknowledgement: "none" };
  return { retry: true, mutateOperations: false, action: "idempotent_replay", acknowledgement: "replay_existing_receipt" };
}

/**
 * Projection worker: Connect evidence -> normalized records -> canonical observed entities.
 *
 * Transport is Agent 1's (pending_evidence / acknowledge_evidence / evidence_source).
 * Lifecycle admission is Agent 2's deliveryBlocked / evidenceGrade. This module does not keep a second
 * quarantine rule. It stores consent on each subject so a later consent is not erased with an earlier one.
 *
 * MemoryDestination is for unit tests and fixture experiments. The ordinary path is PostgresDestination.
 */
import { createHash } from "node:crypto";
import { connectGaps, deliveryBlocked, evidenceGrade, type ConnectEnvelope, type DeliveryState, type Hold } from "../canonical/connect-delivery";
import { identityKeyMaterial, type IdentityKey } from "../canonical/identity";
import type { NormalizedRecord } from "../canonical/normalize";
import { applyObservation, emptyProjection, planDeletion, purgeVersions, type ProjectionState, type StoredVersion } from "../canonical/projection";
import { validateEvidenceEnvelope, type EvidenceEnvelope } from "../research/delivery";
import type { JsonValue } from "../research/json";
import { CANONICAL_PROVIDER, normalizerFor, recordHash, type NormalizationIssue, type Normalizer, type SourceEvidence } from "./index";

/** research.evidence_source(observation_id, business_id). */
export type EvidenceSourceRow = {
  observationId: string;
  payload: JsonValue;
  payloadHash: string;
  payloadIntegrity: "original" | "redacted";
  objectType: string;
  nativeId: string;
  identityScope: "account" | "dataset" | "parent";
  parentKey: string | null;
  sourceCreatedAt: string | null;
  sourceUpdatedAt: string | null;
  sensitiveRestricted: boolean;
  purpose: string | null;
  consentCheckedAt?: string;
  consentId?: string | null;
};

export interface ConnectTransport {
  pendingEvidence(limit: number, businessId: string, deferred: string[]): Promise<EvidenceEnvelope[]>;
  acknowledgeEvidence(deliveryId: string, receipt: string): Promise<"missing" | "ack" | "replay" | "conflict">;
  /** businessId is the caller's own business, checked inside evidence_source. */
  evidenceSource(observationId: string, businessId: string): Promise<EvidenceSourceRow | null>;
  confirmAuthorization?(observationId: string, businessId: string, consentId: string | null): Promise<"current" | "consent_revoked">;
}

export type DestinationMode = "merchant" | "synthetic_isolated";

export type Subject = {
  identityId: string;
  material: string;
  key: IdentityKey;
  kind: NormalizedRecord["kind"];
  /** Provider, account, dataset, scope, parent, object type, native id of the source record. */
  sourceKey: string;
  consentId: string | null;
  /** Source time of the newest lifecycle event applied to this subject. */
  lifecycleAt: string | null;
  /** Collection time of the newest dateless observation. It never overrides a dated source. */
  observedAt: string | null;
  projection: ProjectionState;
  records: Record<string, NormalizedRecord>;
  sourceState: "present" | "cancelled" | "deleted";
};

export type InboxEntry = {
  deliveryId: string;
  event: EvidenceEnvelope["event"];
  status: "applied" | "acknowledged" | "failed" | "held";
  receipt: string | null;
  attempts: number;
  effect: string;
  lastError: string | null;
  nextAttemptAt: string | null;
};

export type VersionDelivery = { deliveryId: string; receipt: string };

export type DestinationState = {
  mode: DestinationMode;
  businessId: string;
  subjects: Record<string, Subject>;
  issues: Array<NormalizationIssue & { deliveryId: string; provider: string; providerAccountId: string }>;
  holds: Hold[];
  quarantines: Array<{ provider: string; providerAccountId: string | null; at: string; event: string }>;
  purges: Array<{ event: string; provider: string | null; providerAccountId: string | null; subjectsRemoved: number; at: string }>;
  purgedSourceVersions: string[];
  /** Projection receipt key -> the Connect delivery that stored it. */
  versionDeliveries: Record<string, VersionDelivery>;
  inbox: Record<string, InboxEntry>;
  sequence: number;
};

export function emptyDestination(businessId: string, mode: DestinationMode): DestinationState {
  return {
    mode, businessId, subjects: {}, issues: [], holds: [], quarantines: [], purges: [],
    purgedSourceVersions: [], versionDeliveries: {}, inbox: {}, sequence: 0,
  };
}

export type ProjectionResult = { effect: string; receipt: string | null };

export interface ProjectionDestination {
  project?(envelope: EvidenceEnvelope, provider: string | null, result?: ReturnType<Normalizer["normalize"]>, normalizer?: Normalizer | null): Promise<ProjectionResult>;
  state: DestinationState;
  transaction<T>(work: (draft: DestinationState) => T): T | Promise<T>;
}

/** Holds destination state. Each delivery commits by swapping in a fully built next state. */
export class MemoryDestination implements ProjectionDestination {
  constructor(public state: DestinationState) {}
  transaction<T>(work: (draft: DestinationState) => T): T {
    const draft = structuredClone(this.state);
    const result = work(draft);
    this.state = draft;
    return result;
  }
}

const GRADE_QUALITY: Record<string, NormalizedRecord["evidenceQuality"]> = {
  source_native: "source_native", file_import: "file_import", manual_entry: "manual_entry",
  provider_report: "file_import",
};

export const receiptFor = (envelope: EvidenceEnvelope, normalizer: { id: string; version: string } | null) => {
  const body = envelope.event === "observation"
    ? `${envelope.businessId}:${envelope.versionId}:${envelope.payloadHash}:${normalizer?.id ?? "unnormalized"}:${normalizer?.version ?? "0"}`
    : `${envelope.event}:${envelope.deliveryId}`;
  // acknowledge_evidence accepts 8–200 characters. The hash is this projection's durable receipt.
  return `canon1:${createHash("sha256").update(body).digest("hex")}`;
};

const STAMP_FRESH_MS = 120_000;

/** A stamp is this payload read, not the observation's collection time. Older than two minutes is not authorization. */
export function deliveryAuthorization(row: { consentCheckedAt?: string | null } | null, now = new Date().toISOString()): "current" | "consent_revoked" {
  const checked = Date.parse(row?.consentCheckedAt ?? "");
  const at = Date.parse(now);
  if (Number.isNaN(checked) || Number.isNaN(at) || Math.abs(at - checked) > STAMP_FRESH_MS) return "consent_revoked";
  return "current";
}

const sourceKeyOf = (provider: string, account: string, dataset: string | null, scope: string | null, parent: string | null, objectType: string, nativeId: string) =>
  JSON.stringify([provider, account, dataset ?? "", scope ?? "", parent ?? "", objectType, nativeId]);

const plusSeconds = (iso: string, seconds: number) => new Date(Date.parse(iso) + seconds * 1000).toISOString();

function deliveryView(state: DestinationState): DeliveryState {
  const versions: StoredVersion[] = Object.values(state.subjects).flatMap((subject) => subject.projection.versions);
  const seen = new Set(versions.filter((version) => version.purged).map((version) => version.sourceVersionId));
  for (const sourceVersionId of state.purgedSourceVersions) {
    if (seen.has(sourceVersionId)) continue;
    versions.push({
      businessId: state.businessId, identityMaterial: "purged", provider: "", providerAccountId: "", recordId: sourceVersionId,
      versionNo: null, sourceVersionId, payloadHash: "purged", sourceUpdatedAt: null, collectedAt: "2020-01-01T00:00:00Z",
      sourceState: "deleted", normalizerId: "purged", normalizerVersion: "0", consent: "revoked", inCollection: true,
      outOfOrder: false, purged: true, priorSourceStates: [],
    });
  }
  return { projection: { businessId: state.businessId, versions, receipts: [], currentBySubject: {} }, holds: state.holds, acks: {} };
}

export type BatchReport = { processed: number; effects: Record<string, number>; stoppedBy: "drained" | "limit" | "cancelled" };

export class ProjectionWorker {
  constructor(
    private readonly transport: ConnectTransport,
    readonly destination: ProjectionDestination,
    private readonly options: {
      now: () => string;
      maxAttempts?: number;
      /** Maximum evidence polled per batch. */
      scan?: number;
      resolve?: (provider: string, objectType: string) => Normalizer | null;
      failAfterApply?: (deliveryId: string) => boolean;
    } = { now: () => new Date().toISOString() },
  ) {}

  async runBatch(limit = 100, signal?: AbortSignal): Promise<BatchReport> {
    const requested = Math.min(5000, Math.max(limit, this.options.scan ?? limit));
    const now = this.options.now();
    const deferred = Object.values(this.destination.state.inbox)
      .filter((entry) => entry.status === "held" || (entry.nextAttemptAt && entry.nextAttemptAt > now))
      .map((entry) => entry.deliveryId);
    const pending = await this.transport.pendingEvidence(requested, this.destination.state.businessId, deferred);
    const report: BatchReport = { processed: 0, effects: {}, stoppedBy: pending.length < requested ? "drained" : "limit" };
    let taken = 0;
    for (const envelope of pending) {
      if (signal?.aborted) { report.stoppedBy = "cancelled"; break; }
      const prior = this.destination.state.inbox[envelope.deliveryId];
      if (prior?.status === "held" || (prior?.status === "applied" && prior.nextAttemptAt && prior.nextAttemptAt > this.options.now())) continue;
      if (prior?.status === "failed" && prior.nextAttemptAt && prior.nextAttemptAt > this.options.now()) continue;
      if (taken >= limit) { report.stoppedBy = "limit"; break; }
      const effect = await this.process(envelope);
      taken += 1;
      report.processed += 1;
      report.effects[effect] = (report.effects[effect] ?? 0) + 1;
    }
    return report;
  }

  async drain(limit = 100, signal?: AbortSignal) {
    const totals: Record<string, number> = {};
    for (let round = 0; round < 50; round += 1) {
      const batch = await this.runBatch(limit, signal);
      for (const [k, v] of Object.entries(batch.effects)) totals[k] = (totals[k] ?? 0) + v;
      if (batch.stoppedBy !== "limit" || batch.processed === 0) return { totals, stoppedBy: batch.stoppedBy };
    }
    return { totals, stoppedBy: "limit" as const };
  }

  private async process(envelope: EvidenceEnvelope): Promise<string> {
    const state = this.destination.state;
    // Tenant identity is checked before any stored receipt is replayed. A blank business fails closed.
    if (!envelope.businessId || envelope.businessId !== state.businessId) {
      const prior = state.inbox[envelope.deliveryId];
      if (prior && (prior.status === "applied" || prior.status === "acknowledged")) return "tenant_boundary";
      if (!this.destination.project && prior?.status !== "held") await this.hold(envelope, "tenant_boundary", null);
      return "tenant_boundary";
    }
    const prior = this.destination.state.inbox[envelope.deliveryId];
    if (prior?.status === "held") return `held:${prior.effect}`;
    if (prior && (prior.status === "applied" || prior.status === "acknowledged") && prior.receipt) {
      return this.acknowledge(envelope.deliveryId, prior.receipt, "already_applied");
    }
    let outcome: { effect: string; receipt: string | null };
    try {
      outcome = await this.apply(envelope);
    } catch (error) {
      const message = (error as Error).message;
      const terminalReason = message.match(/consent_revoked|business_unauthorized|consent_purpose_mismatch|evidence_source_disagrees_with_envelope/)?.[0];
      let status: "held" | "failed" = "failed";
      await this.destination.transaction((draft) => {
        const existing = draft.inbox[envelope.deliveryId];
        if (existing && (existing.status === "applied" || existing.status === "acknowledged")) return;
        const attempts = (existing?.attempts ?? 0) + 1;
        const terminal = Boolean(terminalReason) || attempts >= (this.options.maxAttempts ?? 5);
        status = terminal ? "held" : "failed";
        draft.inbox[envelope.deliveryId] = {
          deliveryId: envelope.deliveryId, event: envelope.event, status: terminal ? "held" : "failed", receipt: null, attempts,
          effect: terminalReason === "consent_revoked" ? "consent_revoked_while_queued" : "failed", lastError: terminalReason ?? "projection_failed",
          nextAttemptAt: terminal ? null : plusSeconds(this.options.now(), Math.min(60, attempts * attempts)),
        };
      });
      return status;
    }
    if (!outcome.receipt) {
      await this.hold(envelope, outcome.effect, null);
      return outcome.effect;
    }
    if (this.options.failAfterApply?.(envelope.deliveryId)) return "crash_after_apply";
    return this.acknowledge(envelope.deliveryId, outcome.receipt, outcome.effect);
  }

  private async hold(envelope: EvidenceEnvelope, effect: string, error: string | null) {
    const prior = this.destination.state.inbox[envelope.deliveryId];
    await this.destination.transaction((draft) => {
      const existing = draft.inbox[envelope.deliveryId];
      if (existing && (existing.status === "applied" || existing.status === "acknowledged")) return;
      draft.inbox[envelope.deliveryId] = {
        deliveryId: envelope.deliveryId, event: envelope.event, status: "held", receipt: null,
        attempts: (prior?.attempts ?? 0) + 1, effect, lastError: error, nextAttemptAt: null,
      };
    });
  }

  private async acknowledge(deliveryId: string, receipt: string, effect: string): Promise<string> {
    let decision: Awaited<ReturnType<ConnectTransport["acknowledgeEvidence"]>>;
    try { decision = await this.transport.acknowledgeEvidence(deliveryId, receipt); } catch {
      await this.destination.transaction((draft) => {
        const entry = draft.inbox[deliveryId];
        if (!entry || entry.status === "acknowledged") return;
        entry.attempts = (entry.attempts ?? 0) + 1;
        this.deferAcknowledgement(entry);
      });
      return "ack_lost";
    }
    await this.destination.transaction((draft) => {
      const entry = draft.inbox[deliveryId];
      if (!entry) return;
      if (decision === "ack" || decision === "replay") {
        entry.status = "acknowledged";
        entry.nextAttemptAt = null;
      } else {
        entry.lastError = decision === "missing" ? "ack_missing" : "ack_conflict";
        entry.attempts = (entry.attempts ?? 0) + 1;
        this.deferAcknowledgement(entry);
      }
    });
    if (decision === "missing") return "ack_missing";
    if (decision === "conflict") return "ack_conflict";
    return effect;
  }

  private deferAcknowledgement(entry: InboxEntry) {
    if (entry.attempts >= (this.options.maxAttempts ?? 5)) {
      entry.status = "held";
      entry.nextAttemptAt = null;
      return;
    }
    entry.nextAttemptAt = plusSeconds(this.options.now(), Math.min(60, entry.attempts ** 2));
  }

  /** Everything below commits in one transaction or not at all. A conflict is not given a success receipt. */
  private async apply(envelope: EvidenceEnvelope): Promise<{ effect: string; receipt: string | null }> {
    const state = this.destination.state;
    try { validateEvidenceEnvelope(envelope); } catch (error) { return { effect: `envelope_invalid:${(error as Error).message}`, receipt: null }; }
    if (envelope.contractVersion !== "1.2") return { effect: "unknown_contract_version", receipt: null };
    if (!envelope.businessId || envelope.businessId !== state.businessId) return { effect: "tenant_boundary", receipt: null };
    const provider = envelope.provider ? CANONICAL_PROVIDER[envelope.provider] ?? null : null;
    const now = this.options.now();
    const receipt = receiptFor(envelope, null);
    const asConnect = envelope as unknown as ConnectEnvelope;

    if (this.destination.project && ["revocation", "retention_expiry", "privacy_purge", "tenant_purge"].includes(envelope.event)) {
      return this.destination.project(envelope, provider);
    }
    if (envelope.event === "revocation") {
      if (!provider || !envelope.consentId || !envelope.providerAccountId) return { effect: "incomplete_revocation", receipt: null };
      const wrote = await this.commit(envelope, receipt, "account_quarantine", (draft) => {
        draft.holds.push({ businessId: draft.businessId, kind: "revocation", provider, providerAccountId: envelope.providerAccountId, consentId: envelope.consentId });
        draft.quarantines.push({ provider, providerAccountId: envelope.providerAccountId, at: now, event: "revocation" });
      });
      return wrote === "already" ? { effect: "already_applied", receipt } : { effect: "account_quarantine", receipt };
    }
    if (envelope.event === "tenant_purge" || envelope.event === "privacy_purge") {
      if (envelope.event === "privacy_purge" && (!provider || !envelope.consentId)) return { effect: "incomplete_privacy_purge", receipt: null };
      const effect = envelope.event === "tenant_purge" ? "tenant_purged" : "consent_purged";
      const wrote = await this.commit(envelope, receipt, effect, (draft) => {
        const removed = Object.values(draft.subjects).filter((subject) => {
          if (envelope.event === "tenant_purge") return true;
          if (subject.key.provider !== provider || subject.key.providerAccountId !== envelope.providerAccountId) return false;
          // A later consent's records stay. A record with no consent fails closed.
          return subject.consentId == null || subject.consentId === envelope.consentId;
        });
        for (const subject of removed) {
          for (const version of subject.projection.versions) draft.purgedSourceVersions.push(version.sourceVersionId);
          delete draft.subjects[subject.material];
        }
        if (envelope.event === "tenant_purge") draft.issues = [];
        else draft.issues = draft.issues.filter((issue) => !(issue.provider === provider && issue.providerAccountId === envelope.providerAccountId && removed.some((subject) => subject.consentId === envelope.consentId || subject.consentId == null)));
        draft.holds.push({
          businessId: draft.businessId,
          kind: envelope.event === "tenant_purge" ? "tenant_purge" : "privacy_purge",
          provider: envelope.event === "tenant_purge" ? null : provider,
          providerAccountId: envelope.event === "tenant_purge" ? null : envelope.providerAccountId,
          consentId: envelope.event === "tenant_purge" ? null : envelope.consentId,
        });
        draft.quarantines.push({
          provider: envelope.event === "tenant_purge" ? "*" : provider ?? "*",
          providerAccountId: envelope.event === "tenant_purge" ? null : envelope.providerAccountId,
          at: now, event: envelope.event,
        });
        draft.purges.push({ event: envelope.event, provider, providerAccountId: envelope.providerAccountId, subjectsRemoved: removed.length, at: now });
      });
      return wrote === "already" ? { effect: "already_applied", receipt } : { effect, receipt };
    }

    const gaps = connectGaps(asConnect);
    if (gaps.length) return { effect: `incomplete_envelope:${gaps.join(",")}`, receipt: null };
    const grade = evidenceGrade(asConnect);
    if (state.mode === "merchant") {
      if (grade == null || grade === "synthetic") return { effect: grade == null ? "evidence_grade_unknown" : "synthetic_not_merchant_evidence", receipt: null };
      if (envelope.evidenceOrigin != null && envelope.evidenceOrigin !== "provider") return { effect: "synthetic_not_merchant_evidence", receipt: null };
    } else if (!envelope.synthetic || envelope.evidenceOrigin === "provider") {
      return { effect: "merchant_evidence_refused_by_synthetic_destination", receipt: null };
    }
    if (!provider) return { effect: "unknown_provider", receipt: null };
    const blocked = deliveryBlocked(deliveryView(state), asConnect);
    if (blocked) return { effect: blocked, receipt: null };
    const sourceKey = sourceKeyOf(provider, envelope.providerAccountId!, envelope.datasetKey, envelope.identityScope, envelope.parentKey, envelope.objectType!, envelope.nativeId!);

    if (envelope.event === "deletion") {
      if (this.destination.project) return this.destination.project(envelope, provider);
      const effectName = envelope.sourceState === "deleted" ? "source_deleted" : "source_cancelled";
      let changed = 0;
      const wrote = await this.commit(envelope, receipt, effectName, (draft) => {
        for (const subject of Object.values(draft.subjects).filter((item) => sameSource(item, provider, envelope))) {
          if (envelope.sourceUpdatedAt && subject.lifecycleAt && envelope.sourceUpdatedAt < subject.lifecycleAt) continue;
          if (!envelope.sourceUpdatedAt && subject.lifecycleAt) continue;
          subject.sourceState = envelope.sourceState as "deleted" | "cancelled";
          subject.lifecycleAt = envelope.sourceUpdatedAt ?? subject.lifecycleAt;
          changed += 1;
          if (envelope.sourceState === "deleted") {
            const plan = planDeletion({ businessId: draft.businessId, subjectKind: subject.kind, subjectId: subject.identityId, scope: "source" });
            if (plan.operationalMutations.length) throw new Error("deletion_would_mutate_operations");
            subject.projection = purgeVersions(subject.projection, () => true);
            for (const version of subject.projection.versions) draft.purgedSourceVersions.push(version.sourceVersionId);
            subject.records = {};
          }
        }
      });
      const effect = wrote === "already" ? "already_applied" : changed === 0 ? "stale_lifecycle_ignored" : effectName;
      return { effect, receipt };
    }

    if (state.mode === "merchant" && envelope.sensitiveRestricted) {
      // The row is fetched below; the envelope flag is only a hint.
    }
    const normalizer = (this.options.resolve ?? normalizerFor)(provider, envelope.objectType!);
    const observationReceipt = receiptFor(envelope, normalizer);
    const row = await this.transport.evidenceSource(envelope.observationId!, state.businessId);
    if (!row || deliveryAuthorization(row, this.options.now()) !== "current") throw new Error("consent_revoked");
    assertSourceAgrees(envelope, row);
    if (row.consentId !== undefined && row.consentId !== envelope.consentId) throw new Error("consent_revoked");
    if (row.payloadIntegrity === "redacted" && state.mode === "merchant") return { effect: "redacted_not_original", receipt: null };
    const source: SourceEvidence = {
      businessId: state.businessId, provider, providerAccountId: envelope.providerAccountId!, datasetKey: envelope.datasetKey,
      objectType: row.objectType, nativeId: row.nativeId, identityScope: row.identityScope, parentKey: row.parentKey,
      sourceVersionId: envelope.versionId!, sourceRecordVersion: envelope.sourceVersion, sourceCreatedAt: row.sourceCreatedAt,
      sourceUpdatedAt: envelope.sourceUpdatedAt, collectedAt: envelope.observedAt!,
      completeness: (["partial", "summary", "detail", "document"].includes(envelope.completeness ?? "") ? envelope.completeness : "partial") as NormalizedRecord["completeness"],
      evidenceQuality: GRADE_QUALITY[grade ?? ""] ?? "file_import",
      synthetic: Boolean(envelope.synthetic),
      evidenceOrigin: envelope.evidenceOrigin,
      evidenceGrade: grade,
      payload: row.payload,
    };
    const result = normalizer
      ? normalizer.normalize(source, envelope.observedAt ?? now)
      : { records: [], issues: [{ sourceVersionId: source.sourceVersionId, objectType: source.objectType, nativeId: source.nativeId, normalizerId: "none", normalizerVersion: "0", path: "$", reason: "no_normalizer_for_object_type" }] };

    const confirmed = this.transport.confirmAuthorization
      ? await this.transport.confirmAuthorization(envelope.observationId!, state.businessId, envelope.consentId)
      : deliveryAuthorization(row, this.options.now());
    if (confirmed !== "current") throw new Error("consent_revoked");
    if (this.destination.project) {
      if (!this.transport.confirmAuthorization) throw new Error("consent_revoked");
      return this.destination.project(envelope, provider, result, normalizer);
    }
    const effects: string[] = [];
    let conflict = false;
    const wrote = await this.commit(envelope, observationReceipt, "observation_applied", (draft) => {
      for (const record of result.records) {
        const material = identityKeyMaterial(record.identity!);
        const subject = draft.subjects[material] ??= {
          identityId: `idn_${++draft.sequence}`, material, key: record.identity!, kind: record.kind, sourceKey,
          consentId: envelope.consentId, lifecycleAt: null, observedAt: envelope.observedAt ?? null,
          projection: emptyProjection(draft.businessId), records: {}, sourceState: "present",
        };
        if (!envelope.recordId) throw new Error("observation_record_missing");
        const applied = applyObservation(subject.projection, {
          businessId: draft.businessId, identityMaterial: material, provider, providerAccountId: source.providerAccountId,
          recordId: envelope.recordId, versionNo: envelope.versionNo,
          sourceVersionId: record.sourceVersionId, payloadHash: recordHash(record),
          sourceUpdatedAt: record.sourceUpdatedAt, collectedAt: record.collectedAt, sourceState: envelope.sourceState ?? "present",
          normalizerId: record.normalizerId, normalizerVersion: record.normalizerVersion,
          consent: "granted", inCollection: true,
        });
        subject.projection = applied.state;
        effects.push(applied.effect);
        const versionKey = `${record.sourceVersionId}|${record.normalizerId}|${record.normalizerVersion}|${recordHash(record)}`;
        if (applied.effect === "source_version_conflict") {
          conflict = true;
          draft.issues.push({ deliveryId: envelope.deliveryId, provider, providerAccountId: source.providerAccountId, sourceVersionId: record.sourceVersionId, objectType: record.objectType, nativeId: source.nativeId, normalizerId: record.normalizerId, normalizerVersion: record.normalizerVersion, path: "$", reason: "source_version_conflict" });
        }
        const resurrect = subject.sourceState === "deleted" && !(record.sourceUpdatedAt && subject.lifecycleAt && record.sourceUpdatedAt > subject.lifecycleAt);
        if (applied.effect === "version_stored" && !resurrect) {
          subject.records[`${record.sourceVersionId}|${record.normalizerId}@${record.normalizerVersion}`] = record;
          draft.versionDeliveries[versionKey] = { deliveryId: envelope.deliveryId, receipt: observationReceipt };
        }
        const sourceNewer = Boolean(record.sourceUpdatedAt) && (!subject.lifecycleAt || record.sourceUpdatedAt! >= subject.lifecycleAt);
        // A provider that sends no source time is re-collected under whatever consent governs it now.
        // A dated source still wins, so a dateless replay cannot overwrite a newer source state.
        const observationNewer = !record.sourceUpdatedAt && !subject.lifecycleAt && Boolean(envelope.observedAt) && (!subject.observedAt || envelope.observedAt! >= subject.observedAt);
        if (!resurrect && (sourceNewer || observationNewer)) {
          if (record.sourceUpdatedAt) subject.lifecycleAt = record.sourceUpdatedAt;
          if (envelope.observedAt) subject.observedAt = envelope.observedAt;
          subject.consentId = envelope.consentId ?? subject.consentId;
          if (sourceNewer) {
            if (envelope.sourceState === "cancelled") subject.sourceState = "cancelled";
            else if (subject.sourceState === "deleted" && envelope.sourceState !== "deleted") subject.sourceState = "present";
          }
        }
      }
      for (const issue of result.issues) {
        const known = draft.issues.some((item) => item.sourceVersionId === issue.sourceVersionId && item.path === issue.path && item.reason === issue.reason && item.normalizerVersion === issue.normalizerVersion);
        if (!known) draft.issues.push({ ...issue, deliveryId: envelope.deliveryId, provider, providerAccountId: source.providerAccountId });
      }
    });
    if (wrote === "already") return { effect: "already_applied", receipt: observationReceipt };
    if (conflict) return { effect: "source_version_conflict", receipt: null };
    const effect = effects.length === 0 ? (result.issues.length ? "issues_recorded" : "nothing_to_project")
      : effects.every((item) => item === "freshness_only") ? "freshness_only" : "versions_stored";
    return { effect, receipt: observationReceipt };
  }

  private async commit(envelope: EvidenceEnvelope, receipt: string, effect: string, work: (draft: DestinationState) => void): Promise<"written" | "already"> {
    let outcome: "written" | "already" = "written";
    await this.destination.transaction((draft) => {
      const prior = draft.inbox[envelope.deliveryId];
      if (prior && (prior.status === "applied" || prior.status === "acknowledged") && prior.receipt) {
        outcome = "already";
        return;
      }
      work(draft);
      draft.inbox[envelope.deliveryId] = {
        deliveryId: envelope.deliveryId, event: envelope.event, status: "applied", receipt, attempts: (prior?.attempts ?? 0) + 1,
        effect, lastError: null, nextAttemptAt: null,
      };
    });
    return outcome;
  }
}

function sameSource(subject: Subject, provider: string, envelope: EvidenceEnvelope): boolean {
  if (subject.key.provider !== provider || subject.key.providerAccountId !== envelope.providerAccountId) return false;
  let parts: unknown;
  try { parts = JSON.parse(subject.sourceKey); } catch { return false; }
  if (!Array.isArray(parts) || parts.length !== 7) return false;
  return parts[2] === (envelope.datasetKey ?? "")
    && parts[3] === (envelope.identityScope ?? "")
    && parts[4] === (envelope.parentKey ?? "")
    && parts[5] === envelope.objectType
    && parts[6] === envelope.nativeId;
}

function assertSourceAgrees(envelope: EvidenceEnvelope, row: EvidenceSourceRow) {
  if (String(row.observationId) !== String(envelope.observationId)) throw new Error("evidence_source_disagrees_with_envelope");
  if (row.payloadHash !== envelope.payloadHash || row.objectType !== envelope.objectType || row.nativeId !== envelope.nativeId) {
    throw new Error("evidence_source_disagrees_with_envelope");
  }
  if (row.identityScope !== envelope.identityScope) throw new Error("evidence_source_disagrees_with_envelope");
  if ((row.parentKey ?? null) !== (envelope.parentKey ?? null)) throw new Error("evidence_source_disagrees_with_envelope");
  if (row.purpose && envelope.purpose && row.purpose !== envelope.purpose) throw new Error("consent_purpose_mismatch");
  if (!envelope.providerAccountId) throw new Error("evidence_source_disagrees_with_envelope");
  if (row.payloadIntegrity !== "original" && row.payloadIntegrity !== "redacted") throw new Error("evidence_source_disagrees_with_envelope");
  // The stored payloadHash is the original bytes. A redacted body is a different value and is not hashed again.
  if (row.payloadIntegrity === "original" && row.payload == null) throw new Error("evidence_source_disagrees_with_envelope");
}

function pointerParts(key: string): { normalizerId: string; normalizerVersion: string } | null {
  let parsed: unknown;
  try { parsed = JSON.parse(key); } catch { return null; }
  if (!Array.isArray(parsed) || parsed.length !== 3) return null;
  const [, normalizerId, normalizerVersion] = parsed;
  if (typeof normalizerId !== "string" || typeof normalizerVersion !== "string") return null;
  return { normalizerId, normalizerVersion };
}

/** Current record per subject. An ambiguous newest normalizer hides nothing behind an older one. */
export function currentRecords(state: DestinationState, normalizerVersion?: (normalizerId: string) => string | null): Array<{ subject: Subject; record: NormalizedRecord; selection: string }> {
  const out: Array<{ subject: Subject; record: NormalizedRecord; selection: string }> = [];
  for (const subject of Object.values(state.subjects)) {
    if (subject.sourceState === "deleted") continue;
    const pointers = Object.entries(subject.projection.currentBySubject)
      .flatMap(([key, pointer]) => {
        const parts = pointerParts(key);
        if (!parts) return [];
        const pinned = normalizerVersion?.(parts.normalizerId);
        if (pinned != null && pinned !== parts.normalizerVersion) return [];
        return [{ key, pointer, parts }];
      })
      .sort((a, b) => b.parts.normalizerVersion.localeCompare(a.parts.normalizerVersion, undefined, { numeric: true }));
    const chosen = pointers[0];
    if (!chosen || chosen.pointer.selection === "ambiguous" || !chosen.pointer.sourceVersionId) continue;
    const record = subject.records[`${chosen.pointer.sourceVersionId}|${chosen.parts.normalizerId}@${chosen.parts.normalizerVersion}`];
    if (record) out.push({ subject, record, selection: chosen.pointer.selection });
  }
  return out;
}

export function allVersions(state: DestinationState): Array<{ subject: Subject; record: NormalizedRecord }> {
  return Object.values(state.subjects).flatMap((subject) => Object.values(subject.records).map((record) => ({ subject, record })));
}

export function ambiguousSubjects(state: DestinationState): Subject[] {
  return Object.values(state.subjects).filter((subject) => Object.values(subject.projection.currentBySubject).some((pointer) => pointer.selection === "ambiguous"));
}

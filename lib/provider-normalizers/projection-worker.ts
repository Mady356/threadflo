/**
 * Projection worker: Connect evidence -> normalized records -> canonical observed entities.
 *
 * Transport is Agent 1's (pending_evidence / acknowledge_evidence / evidence_source, Connect 1.2).
 * Destination semantics are Agent 2's (lib/canonical/projection.ts receipts, current selection,
 * deletion plans). This module only wires them together and keeps them honest:
 *   - at-least-once delivery, durable inbox keyed by deliveryId, idempotent on the canonical receipt;
 *   - one atomic destination write per delivery, acknowledgement only after it commits;
 *   - repeated observations refresh freshness and never duplicate a business record;
 *   - out-of-order versions are stored and do not move current state backwards;
 *   - revocation quarantines, privacy/tenant purge removes projected content.
 *
 * shortcut: the destination is in-memory plain data (structuredClone = transaction). The persistent
 * path waits for Agent 2's approved canon DDL and founder approval; see docs 05-canonical-projection.md.
 */
import { connectGaps, evidenceGrade, type ConnectEnvelope } from "../canonical/connect-delivery";
import { identityKeyMaterial, type IdentityKey } from "../canonical/identity";
import type { NormalizedRecord } from "../canonical/normalize";
import { applyObservation, emptyProjection, planDeletion, type ProjectionState } from "../canonical/projection";
import { validateEvidenceEnvelope, type EvidenceEnvelope } from "../research/delivery";
import type { JsonValue } from "../research/json";
import { CANONICAL_PROVIDER, normalizerFor, recordHash, type NormalizationIssue, type Normalizer, type SourceEvidence } from "./index";

/** research.evidence_source(observation_id), as Connect 1.2 returns it. */
export type EvidenceSourceRow = {
  observationId: string;
  payload: JsonValue;
  payloadHash: string;
  objectType: string;
  nativeId: string;
  identityScope: "account" | "dataset" | "parent";
  parentKey: string | null;
  sourceCreatedAt: string | null;
  sourceUpdatedAt: string | null;
  sensitiveRestricted: boolean;
  /** Set by the payload read after consent is rechecked. A missing stamp is not authorization. */
  consentCheckedAt?: string;
};

export interface ConnectTransport {
  pendingEvidence(limit: number): Promise<EvidenceEnvelope[]>;
  acknowledgeEvidence(deliveryId: string, receipt: string): Promise<"missing" | "ack" | "replay" | "conflict">;
  /** Throws an error whose message contains consent_revoked when consent no longer allows the read. */
  evidenceSource(observationId: string): Promise<EvidenceSourceRow | null>;
  /** Recheck immediately before the destination write. A missing method does not turn the earlier stamp into a standing grant; the stamp itself must be this read. */
  confirmAuthorization?(observationId: string): Promise<"current" | "consent_revoked">;
}

export type DestinationMode = "merchant" | "synthetic_isolated";

export type Subject = {
  identityId: string;
  material: string;
  key: IdentityKey;
  kind: NormalizedRecord["kind"];
  /** Connect source record this subject was restated from: provider, account, object type, native id. */
  sourceKey: string;
  projection: ProjectionState;
  /** Stored normalized records by `${sourceVersionId}|${normalizerId}@${normalizerVersion}`. */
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
};

export type DestinationState = {
  mode: DestinationMode;
  businessId: string;
  subjects: Record<string, Subject>;
  issues: Array<NormalizationIssue & { deliveryId: string; provider: string; providerAccountId: string }>;
  quarantines: Array<{ provider: string; providerAccountId: string | null; at: string; event: string }>;
  purges: Array<{ event: string; provider: string | null; providerAccountId: string | null; subjectsRemoved: number; at: string }>;
  inbox: Record<string, InboxEntry>;
  sequence: number;
};

export function emptyDestination(businessId: string, mode: DestinationMode): DestinationState {
  return { mode, businessId, subjects: {}, issues: [], quarantines: [], purges: [], inbox: {}, sequence: 0 };
}

/** Holds destination state. Each delivery commits by swapping in a fully built next state. */
export class MemoryDestination {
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
  // Provider-generated reports are exports, not API reads. Graded down, coordination item C1.
  provider_report: "file_import",
};

export const receiptFor = (envelope: EvidenceEnvelope, normalizer: { id: string; version: string } | null) =>
  envelope.event === "observation"
    ? `canon1:${envelope.businessId}:${envelope.versionId}:${envelope.payloadHash}:${normalizer?.id ?? "unnormalized"}:${normalizer?.version ?? "0"}`
    : `canon1:${envelope.event}:${envelope.deliveryId}`;

const STAMP_FRESH_MS = 120_000;

/** A stamp is this payload read, not the observation's collection time. Older than two minutes is not authorization. */
export function deliveryAuthorization(row: { consentCheckedAt?: string | null } | null, now = new Date().toISOString()): "current" | "consent_revoked" {
  const checked = Date.parse(row?.consentCheckedAt ?? "");
  const at = Date.parse(now);
  if (Number.isNaN(checked) || Number.isNaN(at) || Math.abs(at - checked) > STAMP_FRESH_MS) return "consent_revoked";
  return "current";
}

const sourceKeyOf = (provider: string, account: string, objectType: string, nativeId: string) =>
  JSON.stringify([provider, account, objectType, nativeId]);

export type BatchReport = { processed: number; effects: Record<string, number>; stoppedBy: "drained" | "limit" | "cancelled" };

export class ProjectionWorker {
  constructor(
    private readonly transport: ConnectTransport,
    readonly destination: MemoryDestination,
    private readonly options: {
      now: () => string;
      maxAttempts?: number;
      /** Normalizer set for this worker. A rebuild or upgrade runs with an explicit set. */
      resolve?: (provider: string, objectType: string) => Normalizer | null;
      /** Test hook: simulate a crash after the write commits and before the acknowledgement. */
      failAfterApply?: (deliveryId: string) => boolean;
    } = { now: () => new Date().toISOString() },
  ) {}

  async runBatch(limit = 100, signal?: AbortSignal): Promise<BatchReport> {
    const pending = await this.transport.pendingEvidence(limit);
    const report: BatchReport = { processed: 0, effects: {}, stoppedBy: pending.length < limit ? "drained" : "limit" };
    for (const envelope of pending) {
      // Cancellation stops between deliveries. Unacknowledged ones come back on the next poll.
      if (signal?.aborted) { report.stoppedBy = "cancelled"; break; }
      const effect = await this.process(envelope);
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
    const prior = this.destination.state.inbox[envelope.deliveryId];
    if (prior?.status === "held") return `held:${prior.effect}`;
    if (prior && (prior.status === "applied" || prior.status === "acknowledged") && prior.receipt) {
      // Applied before, acknowledgement lost or not yet sent. Re-acknowledge the same receipt only.
      return this.acknowledge(envelope.deliveryId, prior.receipt, "already_applied");
    }
    let outcome: { effect: string; receipt: string | null; hold?: boolean };
    try {
      outcome = await this.apply(envelope);
    } catch (error) {
      const message = (error as Error).message;
      const attempts = (prior?.attempts ?? 0) + 1;
      const hold = /consent_revoked/.test(message) || attempts >= (this.options.maxAttempts ?? 5);
      this.destination.transaction((draft) => {
        draft.inbox[envelope.deliveryId] = { deliveryId: envelope.deliveryId, event: envelope.event, status: hold ? "held" : "failed", receipt: null, attempts, effect: hold && /consent_revoked/.test(message) ? "consent_revoked_while_queued" : "failed", lastError: message };
      });
      return hold ? "held" : "failed";
    }
    if (!outcome.receipt) {
      // Not applicable here (unknown version, revoked account, wrong destination). Left unacknowledged and recorded.
      this.destination.transaction((draft) => {
        draft.inbox[envelope.deliveryId] = { deliveryId: envelope.deliveryId, event: envelope.event, status: "held", receipt: null, attempts: (prior?.attempts ?? 0) + 1, effect: outcome.effect, lastError: null };
      });
      return outcome.effect;
    }
    if (this.options.failAfterApply?.(envelope.deliveryId)) return "crash_after_apply";
    return this.acknowledge(envelope.deliveryId, outcome.receipt, outcome.effect);
  }

  private async acknowledge(deliveryId: string, receipt: string, effect: string): Promise<string> {
    let decision: Awaited<ReturnType<ConnectTransport["acknowledgeEvidence"]>>;
    // A lost acknowledgement leaves the delivery applied here and pending in Connect. The next poll re-acks the same receipt.
    try { decision = await this.transport.acknowledgeEvidence(deliveryId, receipt); } catch { return "ack_lost"; }
    this.destination.transaction((draft) => {
      const entry = draft.inbox[deliveryId];
      if (entry && decision !== "conflict") entry.status = "acknowledged";
      if (entry && decision === "conflict") entry.lastError = "ack_conflict";
    });
    return decision === "conflict" ? "ack_conflict" : effect;
  }

  /** Everything below commits in one transaction or not at all. */
  private async apply(envelope: EvidenceEnvelope): Promise<{ effect: string; receipt: string | null }> {
    const state = this.destination.state;
    try { validateEvidenceEnvelope(envelope); } catch (error) { return { effect: `envelope_invalid:${(error as Error).message}`, receipt: null }; }
    if (envelope.contractVersion !== "1.2") return { effect: "unknown_contract_version", receipt: null };
    if (envelope.businessId && envelope.businessId !== state.businessId) return { effect: "tenant_boundary", receipt: null };
    const provider = envelope.provider ? CANONICAL_PROVIDER[envelope.provider] ?? null : null;
    const now = this.options.now();
    const receipt = receiptFor(envelope, null);

    if (envelope.event === "revocation") {
      if (!provider) return { effect: "unknown_provider", receipt: null };
      this.commit(envelope, receipt, "account_quarantine", (draft) => draft.quarantines.push({ provider, providerAccountId: envelope.providerAccountId, at: now, event: "revocation" }));
      return { effect: "account_quarantine", receipt };
    }
    if (envelope.event === "tenant_purge" || envelope.event === "privacy_purge") {
      const effect = envelope.event === "tenant_purge" ? "tenant_purged" : "consent_purged";
      this.commit(envelope, receipt, effect, (draft) => {
        const match = (s: Subject) => envelope.event === "tenant_purge" || (s.key.provider === provider && s.key.providerAccountId === envelope.providerAccountId);
        const removed = Object.values(draft.subjects).filter(match);
        for (const subject of removed) delete draft.subjects[subject.material];
        draft.issues = draft.issues.filter((i) => envelope.event !== "tenant_purge" && !(i.provider === provider && i.providerAccountId === envelope.providerAccountId));
        draft.quarantines.push({ provider: envelope.event === "tenant_purge" ? "*" : provider ?? "*", providerAccountId: envelope.event === "tenant_purge" ? null : envelope.providerAccountId, at: now, event: envelope.event });
        draft.purges.push({ event: envelope.event, provider, providerAccountId: envelope.providerAccountId, subjectsRemoved: removed.length, at: now });
      });
      return { effect, receipt };
    }

    // observation or deletion: same identity fields, checked by Agent 2's consumer rules.
    const gaps = connectGaps(envelope as unknown as ConnectEnvelope);
    if (gaps.length) return { effect: `incomplete_envelope:${gaps.join(",")}`, receipt: null };
    if (state.mode === "merchant") {
      const grade = evidenceGrade(envelope as unknown as ConnectEnvelope);
      if (grade == null || grade === "synthetic") return { effect: grade == null ? "evidence_grade_unknown" : "synthetic_not_merchant_evidence", receipt: null };
    } else if (!envelope.synthetic) {
      return { effect: "merchant_evidence_refused_by_synthetic_destination", receipt: null };
    }
    if (!provider) return { effect: "unknown_provider", receipt: null };
    if (state.quarantines.some((q) => (q.provider === "*" || q.provider === provider) && (q.providerAccountId == null || q.providerAccountId === envelope.providerAccountId))) {
      return { effect: "revocation_already_applied", receipt: null };
    }
    const sourceKey = sourceKeyOf(provider, envelope.providerAccountId!, envelope.objectType!, envelope.nativeId!);

    if (envelope.event === "deletion") {
      const effect = envelope.sourceState === "deleted" ? "source_deleted" : "source_cancelled";
      this.commit(envelope, receipt, effect, (draft) => {
        for (const subject of Object.values(draft.subjects).filter((s) => s.sourceKey === sourceKey)) {
          subject.sourceState = envelope.sourceState as "deleted" | "cancelled";
          if (envelope.sourceState === "deleted") {
            // Agent 2's plan: tombstone canon, keep originals in Connect, touch no operational table.
            const plan = planDeletion({ businessId: draft.businessId, subjectKind: subject.kind, subjectId: subject.identityId });
            if (plan.operationalMutations.length) throw new Error("deletion_would_mutate_operations");
            subject.records = {};
          }
        }
      });
      return { effect, receipt };
    }

    const normalizer = (this.options.resolve ?? normalizerFor)(provider, envelope.objectType!);
    const observationReceipt = receiptFor(envelope, normalizer);
    const row = await this.transport.evidenceSource(envelope.observationId!);
    if (!row || deliveryAuthorization(row, now) !== "current") throw new Error("consent_revoked");
    if (row.payloadHash !== envelope.payloadHash || row.objectType !== envelope.objectType || row.nativeId !== envelope.nativeId) {
      throw new Error("evidence_source_disagrees_with_envelope");
    }
    const source: SourceEvidence = {
      businessId: state.businessId, provider, providerAccountId: envelope.providerAccountId!, datasetKey: envelope.datasetKey,
      objectType: row.objectType, nativeId: row.nativeId, identityScope: row.identityScope, parentKey: row.parentKey,
      sourceVersionId: envelope.versionId!, sourceRecordVersion: envelope.sourceVersion, sourceCreatedAt: row.sourceCreatedAt,
      sourceUpdatedAt: envelope.sourceUpdatedAt, collectedAt: envelope.observedAt!,
      completeness: (["partial", "summary", "detail", "document"].includes(envelope.completeness ?? "") ? envelope.completeness : "partial") as NormalizedRecord["completeness"],
      evidenceQuality: envelope.synthetic ? "source_native" : GRADE_QUALITY[evidenceGrade(envelope as unknown as ConnectEnvelope) ?? ""] ?? "file_import",
      synthetic: envelope.synthetic, payload: row.payload,
    };
    const result = normalizer
      ? normalizer.normalize(source, now)
      : { records: [], issues: [{ sourceVersionId: source.sourceVersionId, objectType: source.objectType, nativeId: source.nativeId, normalizerId: "none", normalizerVersion: "0", path: "$", reason: "no_normalizer_for_object_type" }] };

    const confirmed = this.transport.confirmAuthorization
      ? await this.transport.confirmAuthorization(envelope.observationId!)
      : deliveryAuthorization(row, this.options.now());
    if (confirmed !== "current") throw new Error("consent_revoked");
    const effects: string[] = [];
    this.commit(envelope, observationReceipt, "observation_applied", (draft) => {
      for (const record of result.records) {
        const material = identityKeyMaterial(record.identity!);
        const subject = draft.subjects[material] ??= {
          identityId: `idn_${++draft.sequence}`, material, key: record.identity!, kind: record.kind, sourceKey,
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
        if (applied.effect === "version_stored") subject.records[`${record.sourceVersionId}|${record.normalizerId}@${record.normalizerVersion}`] = record;
        if (applied.effect === "source_version_conflict") {
          draft.issues.push({ deliveryId: envelope.deliveryId, provider, providerAccountId: source.providerAccountId, sourceVersionId: record.sourceVersionId, objectType: record.objectType, nativeId: source.nativeId, normalizerId: record.normalizerId, normalizerVersion: record.normalizerVersion, path: "$", reason: "source_version_conflict" });
        }
        if (envelope.sourceState === "cancelled") subject.sourceState = "cancelled";
      }
      for (const issue of result.issues) {
        const known = draft.issues.some((i) => i.sourceVersionId === issue.sourceVersionId && i.path === issue.path && i.reason === issue.reason && i.normalizerVersion === issue.normalizerVersion);
        if (!known) draft.issues.push({ ...issue, deliveryId: envelope.deliveryId, provider, providerAccountId: source.providerAccountId });
      }
    });
    const effect = effects.length === 0 ? (result.issues.length ? "issues_recorded" : "nothing_to_project")
      : effects.every((e) => e === "freshness_only") ? "freshness_only" : "versions_stored";
    return { effect, receipt: observationReceipt };
  }

  private commit(envelope: EvidenceEnvelope, receipt: string, effect: string, work: (draft: DestinationState) => void) {
    this.destination.transaction((draft) => {
      work(draft);
      const prior = draft.inbox[envelope.deliveryId];
      draft.inbox[envelope.deliveryId] = { deliveryId: envelope.deliveryId, event: envelope.event, status: "applied", receipt, attempts: (prior?.attempts ?? 0) + 1, effect, lastError: null };
    });
  }
}

function pointerParts(key: string): { normalizerId: string; normalizerVersion: string } | null {
  let parsed: unknown;
  try { parsed = JSON.parse(key); } catch { return null; }
  if (!Array.isArray(parsed) || parsed.length !== 3) return null;
  const [, normalizerId, normalizerVersion] = parsed;
  if (typeof normalizerId !== "string" || typeof normalizerVersion !== "string") return null;
  return { normalizerId, normalizerVersion };
}

/** Current record per subject, newest normalizer version first. Cancelled stays visible; deleted does not. */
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
    for (const { pointer, parts } of pointers) {
      if (!pointer.sourceVersionId) continue;
      const record = subject.records[`${pointer.sourceVersionId}|${parts.normalizerId}@${parts.normalizerVersion}`];
      if (record) { out.push({ subject, record, selection: pointer.selection }); break; }
    }
  }
  return out;
}

/** Every stored version of every subject. History for contradiction checks, not current state. */
export function allVersions(state: DestinationState): Array<{ subject: Subject; record: NormalizedRecord }> {
  return Object.values(state.subjects).flatMap((subject) => Object.values(subject.records).map((record) => ({ subject, record })));
}

export function ambiguousSubjects(state: DestinationState): Subject[] {
  return Object.values(state.subjects).filter((s) => Object.values(s.projection.currentBySubject).some((p) => p.selection === "ambiguous"));
}

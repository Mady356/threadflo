/**
 * In-memory stand-in for Connect's evidence store and outbox (Agent 1, migrations 018/019), for fixture
 * runs only. It keeps the semantics the worker depends on: immutable versions keyed by payload hash,
 * observations as new outbox rows, ackDecision, evidence_source with consent checks, revocation
 * suppression, deletion/cancellation events, and tenant/consent purges. It runs the real adapters
 * through createGuardedHttp, so endpoint allowlists and read-only checks still apply.
 *
 * Every envelope it emits is synthetic: true, evidenceClass "synthetic", verifiedProvider false,
 * even for adapters whose manifest says synthetic: false, because the transports are fixtures.
 */
import type { AdapterContext, Credentials, PageRequest, ResearchAdapter } from "../../research/contract";
import { ackDecision, buildEvidenceEnvelope, type EvidenceEnvelope } from "../../research/delivery";
import { createGuardedHttp, type Transport } from "../../research/http";
import { canonicalJson, parseLossless, payloadHash, type JsonValue } from "../../research/json";
import type { ConnectTransport, EvidenceSourceRow } from "../projection-worker";

type Version = { id: string; no: number; hash: string; text: string; sourceCreatedAt: string | null; sourceUpdatedAt: string | null; completeness: string; state: "present" | "cancelled" | "deleted" };
type SourceRecord = { id: string; provider: string; account: string; dataset: string; objectType: string; nativeId: string; versions: Version[] };
type Observation = { id: string; recordId: string; versionId: string; runId: string; observedAt: string };
type Outbox = { envelope: EvidenceEnvelope; deliveredAt: string | null; receipt: string | null; suppressed: boolean };

export class ConnectSimulator implements ConnectTransport {
  records = new Map<string, SourceRecord>();
  observations = new Map<string, Observation>();
  outbox: Outbox[] = [];
  revoked = new Set<string>();
  purgedTenants = new Set<string>();
  private seq = 0;
  /** Simulated lost acknowledgements: these delivery ids fail once at ack time. */
  dropAckOnce = new Set<string>();

  constructor(readonly tenantId: string, readonly businessId: string, private readonly clock: () => string) {}

  private next(prefix: string) { this.seq += 1; return `${prefix}_${String(this.seq).padStart(6, "0")}`; }
  private accountKey(provider: string, account: string) { return `${provider}\u0000${account}`; }

  async collect(input: {
    adapter: ResearchAdapter; transport: Transport; account: string; host?: string | null; credentials: Credentials;
    dataset: string; mode?: PageRequest["mode"]; since?: string; until?: string; pageSize?: number;
  }) {
    const provider = input.adapter.manifest.id;
    const descriptor = input.adapter.manifest.datasets.find((d) => d.key === input.dataset);
    if (!descriptor) throw new Error(`unknown dataset ${input.dataset}`);
    const ctx: AdapterContext = {
      connection: { id: `conn_${provider}_${input.account}`, tenantId: this.tenantId, externalAccountId: input.account, host: input.host ?? null },
      credentials: input.credentials,
      http: createGuardedHttp(input.adapter.manifest, input.transport, { connectionHost: input.host ?? null }),
    };
    const runId = this.next("run");
    let cursor: JsonValue | null = null;
    let pages = 0, records = 0, truncated = false;
    do {
      const page = await input.adapter.fetchPage(ctx, {
        dataset: input.dataset, mode: input.mode ?? "full", cursor, pageSize: input.pageSize ?? 50,
        since: input.since, until: input.until, positionKey: `${provider}:${input.account}:${input.dataset}`,
      } as PageRequest);
      pages += 1;
      truncated ||= Boolean(page.truncated);
      for (const r of page.records) {
        records += 1;
        // Stored as Connect stores jsonb: canonical text, read back losslessly.
        const text = canonicalJson(r.payload);
        const hash = payloadHash(r.payload);
        const key = JSON.stringify([provider, input.account, input.dataset, r.objectType, r.externalId]);
        const record = this.records.get(key) ?? { id: this.next("rec"), provider, account: input.account, dataset: input.dataset, objectType: r.objectType, nativeId: r.externalId, versions: [] };
        this.records.set(key, record);
        let version = record.versions.find((v) => v.hash === hash);
        if (!version) {
          version = { id: this.next("ver"), no: record.versions.length + 1, hash, text, sourceCreatedAt: r.sourceCreatedAt ?? null, sourceUpdatedAt: r.sourceUpdatedAt ?? null, completeness: r.completeness, state: r.state ?? "present" };
          record.versions.push(version);
        }
        const observation: Observation = { id: this.next("obs"), recordId: record.id, versionId: version.id, runId, observedAt: this.clock() };
        this.observations.set(observation.id, observation);
        this.emit("observation", record, version, observation, descriptor.identity.scope);
      }
      cursor = page.nextCursor;
    } while (cursor !== null && pages < 100);
    return { runId, pages, records, truncated };
  }

  private emit(event: "observation" | "deletion", record: SourceRecord, version: Version, observation: Observation | null, scope: "account" | "dataset" | "parent", sourceState?: "deleted" | "cancelled") {
    const suppressed = this.revoked.has(this.accountKey(record.provider, record.account));
    const envelope = buildEvidenceEnvelope({
      event, deliveryId: observation ? `observation:${observation.id}` : `deletion:${record.id}:${sourceState}`,
      tenantId: this.tenantId, businessId: this.businessId, connectionId: `conn_${record.provider}_${record.account}`,
      provider: record.provider, providerAccountId: record.account, datasetKey: record.dataset, objectType: record.objectType,
      nativeId: record.nativeId, identityScope: scope, parentKey: null, recordId: record.id, versionId: version.id, versionNo: version.no,
      payloadHash: version.hash, sourceVersion: null, synthetic: true, observationId: observation?.id ?? null,
      sourceCreatedAt: version.sourceCreatedAt, sourceUpdatedAt: version.sourceUpdatedAt, observedAt: observation?.observedAt ?? this.clock(),
      runId: observation?.runId ?? null, completeness: version.completeness, runCompleteness: null,
      sourceState: event === "deletion" ? sourceState! : version.state, outOfOrder: false, evidenceClass: "synthetic", verifiedProvider: false,
      evidenceOrigin: "synthetic_adapter", purpose: "operational records",
      consentId: `consent_${record.provider}_${record.account}`, sensitiveRestricted: false, subprocessors: [], thirdPartyAi: false,
    });
    this.outbox.push({ envelope, deliveredAt: null, receipt: null, suppressed });
  }

  /** Source-side deletion or cancellation of a collected record. */
  markSource(provider: string, account: string, objectType: string, nativeId: string, state: "deleted" | "cancelled") {
    const record = [...this.records.values()].find((r) => r.provider === provider && r.account === account && r.objectType === objectType && r.nativeId === nativeId);
    if (!record) throw new Error("no such source record");
    const latest = record.versions.at(-1)!;
    this.emit("deletion", record, latest, null, "account", state);
  }

  /** Re-deliver already delivered observations as new outbox rows (rebuild / normalizer upgrade). */
  redeliver(match: (e: EvidenceEnvelope) => boolean) {
    const rows = this.outbox.filter((r) => r.envelope.event === "observation" && match(r.envelope));
    for (const row of rows) this.outbox.push({ envelope: { ...row.envelope, deliveryId: `replay:${row.envelope.observationId}:${this.next("rpl")}` }, deliveredAt: null, receipt: null, suppressed: false });
    return rows.length;
  }

  revoke(provider: string, account: string) {
    this.revoked.add(this.accountKey(provider, account));
    for (const row of this.outbox) {
      if (row.envelope.event === "observation" && row.envelope.provider === provider && row.envelope.providerAccountId === account && !row.deliveredAt) row.suppressed = true;
    }
    this.pushControl("revocation", provider, account);
  }

  privacyPurge(provider: string, account: string) { this.pushControl("privacy_purge", provider, account); }
  tenantPurge() { this.purgedTenants.add(this.tenantId); this.pushControl("tenant_purge", null, null); }

  private pushControl(event: "revocation" | "privacy_purge" | "tenant_purge", provider: string | null, account: string | null) {
    const envelope = buildEvidenceEnvelope({
      event, deliveryId: `${event}:${this.next("ctl")}`, tenantId: this.tenantId, businessId: this.businessId,
      connectionId: null, provider: event === "tenant_purge" ? null : provider, providerAccountId: event === "tenant_purge" ? null : account,
      datasetKey: null, objectType: null, nativeId: null, identityScope: null, parentKey: null, recordId: null, versionId: null, versionNo: null,
      payloadHash: null, sourceVersion: null, synthetic: true, observationId: null, sourceCreatedAt: null, sourceUpdatedAt: null,
      observedAt: this.clock(), runId: null, completeness: null, runCompleteness: null, sourceState: null, outOfOrder: false,
      evidenceClass: null, verifiedProvider: false, evidenceOrigin: null, purpose: null,
      consentId: event === "tenant_purge" ? null : `consent_${provider}_${account}`,
      sensitiveRestricted: false, subprocessors: [], thirdPartyAi: false,
    });
    this.outbox.push({ envelope, deliveredAt: null, receipt: null, suppressed: false });
  }

  async pendingEvidence(limit: number) {
    return this.outbox.filter((row) => !row.deliveredAt && !row.suppressed).slice(0, limit).map((row) => row.envelope);
  }

  async acknowledgeEvidence(deliveryId: string, receipt: string) {
    const row = this.outbox.find((r) => r.envelope.deliveryId === deliveryId) ?? null;
    if (row && this.dropAckOnce.delete(deliveryId)) throw new Error("synthetic_ack_lost");
    const decision = ackDecision(row ? { deliveredAt: row.deliveredAt, receipt: row.receipt } : null, receipt);
    if (decision === "ack" && row) { row.deliveredAt = this.clock(); row.receipt = receipt; }
    return decision;
  }

  async evidenceSource(observationId: string, businessId?: string): Promise<EvidenceSourceRow | null> {
    if (businessId != null && businessId !== this.businessId) throw new Error("business_unauthorized");
    const observation = this.observations.get(observationId);
    if (!observation) return null;
    const record = [...this.records.values()].find((r) => r.id === observation.recordId)!;
    if (this.revoked.has(this.accountKey(record.provider, record.account)) || this.purgedTenants.has(this.tenantId)) throw new Error("consent_revoked");
    const version = record.versions.find((v) => v.id === observation.versionId)!;
    const envelope = this.outbox.find((row) => row.envelope.observationId === observationId)?.envelope;
    const scope = envelope?.identityScope;
    return {
      observationId, payload: parseLossless(version.text), payloadHash: version.hash, payloadIntegrity: "original",
      objectType: record.objectType, nativeId: record.nativeId,
      identityScope: scope === "dataset" || scope === "parent" ? scope : "account",
      parentKey: envelope?.parentKey ?? null, sourceCreatedAt: version.sourceCreatedAt, sourceUpdatedAt: version.sourceUpdatedAt,
      sensitiveRestricted: false, purpose: envelope?.purpose ?? "operational records", consentCheckedAt: this.clock(),
    };
  }

  async confirmAuthorization(observationId: string): Promise<"current" | "consent_revoked"> {
    const observation = this.observations.get(observationId);
    if (!observation) return "consent_revoked";
    const record = [...this.records.values()].find((r) => r.id === observation.recordId);
    if (!record || this.revoked.has(this.accountKey(record.provider, record.account)) || this.purgedTenants.has(this.tenantId)) return "consent_revoked";
    return "current";
  }
}

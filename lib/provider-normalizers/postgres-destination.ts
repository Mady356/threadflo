/**
 * Ordinary projection destination. One business, one transaction, then canon.persist_projection.
 * MemoryDestination remains for unit tests. This class is the worker's database destination.
 */
import type pg from "pg";
import { projectionSubjectKey } from "../canonical/projection";
import type { DestinationMode, DestinationState, ProjectionDestination } from "./projection-worker";
import { emptyDestination } from "./projection-worker";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function encodeSnapshot(value: unknown): unknown {
  if (typeof value === "bigint") return { __bigint: value.toString() };
  if (Array.isArray(value)) return value.map(encodeSnapshot);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) out[key] = encodeSnapshot(item);
    return out;
  }
  return value;
}

export function decodeSnapshot<T>(value: unknown): T {
  if (Array.isArray(value)) return value.map((item) => decodeSnapshot(item)) as T;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (typeof record.__bigint === "string" && Object.keys(record).length === 1) return BigInt(record.__bigint) as T;
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(record)) out[key] = decodeSnapshot(item);
    return out as T;
  }
  return value as T;
}

function relationalRows(state: DestinationState) {
  const versions = [];
  for (const subject of Object.values(state.subjects)) {
    for (const version of subject.projection.versions) {
      if (version.purged) continue;
      const delivery = state.versionDeliveries[`${version.sourceVersionId}|${version.normalizerId}|${version.normalizerVersion}|${version.payloadHash}`];
      if (!delivery) continue;
      if (!UUID.test(version.recordId) || !UUID.test(version.sourceVersionId)) throw new Error("persistent_projection_requires_source_uuids");
      const pointer = subject.projection.currentBySubject[projectionSubjectKey(version)];
      versions.push({
        deliveryId: delivery.deliveryId, receipt: delivery.receipt, provider: subject.key.provider, account: subject.key.providerAccountId,
        scope: subject.key.scope, datasetKey: subject.key.datasetKey, objectType: subject.key.objectType, parentKey: subject.key.parentKey,
        externalId: subject.key.externalId, recordId: version.recordId, versionNo: version.versionNo, sourceVersionId: version.sourceVersionId,
        payloadHash: version.payloadHash, sourceUpdated: version.sourceUpdatedAt, observedAt: version.collectedAt, sourceState: version.sourceState,
        normalizerId: version.normalizerId, normalizerVersion: version.normalizerVersion, outOfOrder: version.outOfOrder,
        selection: pointer?.selection ?? "none", freshnessAt: pointer?.freshnessAt ?? null,
        currentSourceVersionId: pointer?.selection === "ambiguous" ? "" : pointer?.sourceVersionId ?? "",
      });
    }
  }
  const inbox = Object.values(state.inbox)
    .filter((entry) => (entry.status === "applied" || entry.status === "acknowledged") && entry.receipt && entry.receipt.length >= 8)
    .map((entry) => ({ deliveryId: entry.deliveryId, receipt: entry.receipt }));
  const tombstones: Array<{ kind: string; consent_id?: string; source_version_id?: string }> = [];
  if (state.holds.some((hold) => hold.kind === "tenant_purge")) tombstones.push({ kind: "tenant" });
  for (const hold of state.holds) {
    if (hold.kind !== "privacy_purge" || !hold.consentId || !UUID.test(hold.consentId)) continue;
    for (const sourceVersionId of state.purgedSourceVersions) {
      if (UUID.test(sourceVersionId)) tombstones.push({ kind: "consent", consent_id: hold.consentId, source_version_id: sourceVersionId });
    }
  }
  return { versions, inbox, tombstones };
}

export class PostgresDestination implements ProjectionDestination {
  state: DestinationState;

  constructor(private readonly pool: pg.Pool, businessId: string, mode: DestinationMode, loaded?: DestinationState | null) {
    if (!UUID.test(businessId)) throw new Error("persistent_projection_requires_business_uuid");
    this.state = loaded ?? emptyDestination(businessId, mode);
    if (this.state.businessId !== businessId || this.state.mode !== mode) throw new Error("projection_snapshot_mismatch");
  }

  static async open(pool: pg.Pool, businessId: string, mode: DestinationMode): Promise<PostgresDestination> {
    const { rows } = await pool.query("select canon.load_projection($1::uuid) as body", [businessId]);
    const loaded = rows[0]?.body ? decodeSnapshot<DestinationState>(rows[0].body) : null;
    return new PostgresDestination(pool, businessId, mode, loaded);
  }

  async transaction<T>(work: (draft: DestinationState) => T): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("begin");
      await client.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [this.state.businessId]);
      const loaded = await client.query("select canon.load_projection($1::uuid) as body", [this.state.businessId]);
      const base = loaded.rows[0]?.body ? decodeSnapshot<DestinationState>(loaded.rows[0].body) : emptyDestination(this.state.businessId, this.state.mode);
      const draft = structuredClone(base);
      const result = await work(draft);
      const rows = relationalRows(draft);
      await client.query("select canon.persist_projection($1::uuid, $2, $3::jsonb, $4::jsonb, $5::jsonb, $6::jsonb)", [
        draft.businessId, draft.mode, JSON.stringify(encodeSnapshot(draft)), JSON.stringify(rows.versions), JSON.stringify(rows.inbox), JSON.stringify(rows.tombstones),
      ]);
      await client.query("commit");
      this.state = draft;
      return result;
    } catch (error) {
      await client.query("rollback").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }
}

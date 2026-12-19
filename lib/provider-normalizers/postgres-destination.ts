/** The worker writes deliveries through canon.project_delivery. Reports read the resulting rows. */
import { createHash } from "node:crypto";
import type pg from "pg";
import { identityKeyMaterial } from "../canonical/identity";
import type { NormalizedRecord } from "../canonical/normalize";
import { emptyProjection, projectionSubjectKey } from "../canonical/projection";
import type { EvidenceEnvelope } from "../research/delivery";
import type { Normalizer } from "./index";
import { emptyDestination, type DestinationMode, type DestinationState, type ProjectionDestination } from "./projection-worker";

export function encodeCanonical(value: unknown): unknown {
  if (typeof value === "bigint") return { __bigint: value.toString() };
  if (Array.isArray(value)) return value.map(encodeCanonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, encodeCanonical(item)]));
  }
  return value;
}

function decodeCanonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(decodeCanonical);
  if (value && typeof value === "object") {
    const entries = Object.entries(value);
    if (entries.length === 1 && entries[0][0] === "__bigint" && typeof entries[0][1] === "string") return BigInt(entries[0][1]);
    return Object.fromEntries(entries.map(([key, item]) => [key, decodeCanonical(item)]));
  }
  return value;
}

type ProjectionRow = {
  id: string;
  record: unknown;
  consent: string;
  observedAt: string;
  sourceState: "present" | "cancelled" | "deleted";
  sourceVersion: string;
  normalizer: string;
  normalizerVersion: string;
  selection: "source_time" | "lineage_version" | "collection_order_only" | null;
};

export async function readRelationalState(pool: Pick<pg.Pool, "query">, businessId: string, mode: DestinationMode) {
  const { rows } = await pool.query("select canon.read_projection($1::uuid, $2) as body", [businessId, mode]);
  return hydrateRelationalState(rows[0].body, businessId, mode);
}

export function hydrateRelationalState(body: { versions: ProjectionRow[]; ambiguous: string[] }, businessId: string, mode: DestinationMode) {
  const state = emptyDestination(businessId, mode);
  const ambiguous = new Set(body.ambiguous);
  for (const row of body.versions) {
    const record = decodeCanonical(row.record) as NormalizedRecord;
    if (!record.identity) continue;
    const material = identityKeyMaterial(record.identity);
    const subject = state.subjects[material] ??= {
      identityId: row.id, material, key: record.identity, kind: record.kind, sourceKey: "",
      consentId: null, lifecycleAt: null, observedAt: null, projection: emptyProjection(businessId),
      records: {}, sourceState: "present",
    };
    if (row.sourceState !== "deleted") {
      subject.records[`${row.sourceVersion}|${row.normalizer}@${row.normalizerVersion}`] = { ...record, collectedAt: new Date(row.observedAt).toISOString() };
    }
    if (row.selection || ambiguous.has(row.id)) {
      subject.projection.currentBySubject[projectionSubjectKey({
        identityMaterial: material, normalizerId: row.normalizer, normalizerVersion: row.normalizerVersion,
      })] = { sourceVersionId: row.selection ? row.sourceVersion : null, selection: row.selection ?? "ambiguous", freshnessAt: row.observedAt };
    }
    if (row.selection) {
      subject.consentId = row.consent;
      subject.sourceState = row.sourceState;
      subject.lifecycleAt = record.sourceUpdatedAt;
      subject.observedAt = row.observedAt;
    }
  }
  return state;
}

export class PostgresDestination implements ProjectionDestination {
  private constructor(private readonly pool: pg.Pool, public state: DestinationState) {}

  static async open(pool: pg.Pool, businessId: string, mode: DestinationMode): Promise<PostgresDestination> {
    const state = await readRelationalState(pool, businessId, mode);
    state.inbox = await PostgresDestination.inbox(pool, businessId);
    return new PostgresDestination(pool, state);
  }

  private static async inbox(db: Pick<pg.Pool, "query">, businessId: string): Promise<DestinationState["inbox"]> {
    const { rows } = await db.query("select canon.worker_inbox($1::uuid) as body", [businessId]);
    return rows[0].body;
  }

  async project(envelope: EvidenceEnvelope, provider: string | null, result?: ReturnType<Normalizer["normalize"]>, normalizer?: Normalizer | null) {
    if (envelope.businessId !== this.state.businessId) throw new Error("tenant_boundary");
    const sourceKey = envelope.nativeId ? createHash("sha256").update(JSON.stringify([
      envelope.identityScope,
      envelope.identityScope === "dataset" ? envelope.datasetKey : null,
      envelope.identityScope === "parent" ? envelope.parentKey : null,
      envelope.objectType, envelope.nativeId,
    ])).digest("hex") : null;
    const delivery = {
      businessId: envelope.businessId, deliveryId: envelope.deliveryId, event: envelope.event,
      provider, providerAccountId: envelope.providerAccountId, consentId: envelope.consentId, consentState: "granted",
      synthetic: Boolean(envelope.synthetic), sourceKey, sourceRecordId: envelope.recordId,
      sourceVersionId: envelope.versionId, versionNo: envelope.versionNo, payloadHash: envelope.payloadHash,
      sourceUpdatedAt: envelope.sourceUpdatedAt, observedAt: envelope.observedAt, sourceState: envelope.sourceState,
      connectionId: envelope.connectionId, normalizerId: normalizer?.id ?? "unnormalized", normalizerVersion: normalizer?.version ?? "0",
      records: result?.records.map((record) => ({
        ...record.identity, kind: record.kind, quantityKind: record.quantityKind, record: encodeCanonical(record),
      })) ?? [],
      issues: result?.issues.map((issue, index) => ({ code: String(index), detail: issue.reason, issue })) ?? [],
    };
    const { rows } = await this.pool.query("select canon.project_delivery($1::jsonb) as outcome", [JSON.stringify(delivery)]);
    const outcome = rows[0].outcome as { reason: string; receipt: string | null; status: string };
    if (outcome.status === "applied" || outcome.status === "freshness" || outcome.status === "replay") {
      this.state.inbox[envelope.deliveryId] = {
        deliveryId: envelope.deliveryId, event: envelope.event, status: "applied", receipt: outcome.receipt,
        attempts: 0, effect: outcome.reason, lastError: null, nextAttemptAt: null,
      };
      return { effect: outcome.reason, receipt: outcome.receipt };
    }
    return { effect: outcome.reason, receipt: null };
  }

  // Only retry/ack metadata is mutated here. No normalized body passes through this path.
  async transaction<T>(work: (draft: DestinationState) => T): Promise<T> {
    const client = await this.pool.connect();
    const business = this.state.businessId;
    try {
      await client.query("begin");
      await client.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [business]);
      const base = await PostgresDestination.inbox(client, business);
      const draft = { ...this.state, inbox: structuredClone(base) };
      const result = work(draft);
      for (const [id, entry] of Object.entries(draft.inbox)) {
        const body = JSON.stringify(entry);
        if (body !== JSON.stringify(base[id])) {
          await client.query("select canon.record_worker_attempt($1::uuid, $2, $3::jsonb)", [business, id, body]);
        }
      }
      await client.query("commit");
      this.state.inbox = draft.inbox;
      return result;
    } catch (error) {
      await client.query("rollback").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async refresh() {
    const state = await readRelationalState(this.pool, this.state.businessId, this.state.mode);
    state.inbox = await PostgresDestination.inbox(this.pool, state.businessId);
    this.state = state;
  }
}

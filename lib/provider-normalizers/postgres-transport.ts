/**
 * Database-backed Connect transport. It calls the restricted functions only:
 * pending_evidence, evidence_source, acknowledge_evidence. No table read and no credential read.
 */
import type pg from "pg";
import type { EvidenceEnvelope } from "../research/delivery";
import type { JsonValue } from "../research/json";
import type { ConnectTransport, EvidenceSourceRow } from "./projection-worker";

type PendingRow = { id: string | number; deliveryId: string; envelope: EvidenceEnvelope };

export class PostgresConnectTransport implements ConnectTransport {
  private readonly outboxIds = new Map<string, string>();

  constructor(private readonly pool: pg.Pool) {}

  async pendingEvidence(limit: number): Promise<EvidenceEnvelope[]> {
    const { rows } = await this.pool.query("select research.pending_evidence($1::int) as pending", [limit]);
    const pending = (rows[0]?.pending ?? []) as PendingRow[];
    for (const row of pending) this.outboxIds.set(row.deliveryId, String(row.id));
    return pending.map((row) => row.envelope);
  }

  async acknowledgeEvidence(deliveryId: string, receipt: string): Promise<"missing" | "ack" | "replay" | "conflict"> {
    const id = this.outboxIds.get(deliveryId);
    if (!id) return "missing";
    const { rows } = await this.pool.query("select research.acknowledge_evidence($1::bigint, $2) as decision", [id, receipt]);
    const decision = rows[0]?.decision;
    if (decision !== "ack" && decision !== "replay" && decision !== "conflict" && decision !== "missing") {
      throw new Error("acknowledge_evidence_unexpected");
    }
    return decision;
  }

  async evidenceSource(observationId: string, businessId: string): Promise<EvidenceSourceRow | null> {
    const { rows } = await this.pool.query("select research.evidence_source($1::bigint, $2) as src", [observationId, businessId]);
    const src = rows[0]?.src as Record<string, unknown> | null;
    if (!src) return null;
    const scope = src.identityScope;
    return {
      observationId: String(src.observationId),
      payload: (src.payload ?? null) as JsonValue,
      payloadHash: String(src.payloadHash),
      payloadIntegrity: src.payloadIntegrity === "redacted" ? "redacted" : "original",
      objectType: String(src.objectType),
      nativeId: String(src.nativeId),
      identityScope: scope === "dataset" || scope === "parent" ? scope : "account",
      parentKey: src.parentKey == null ? null : String(src.parentKey),
      sourceCreatedAt: src.sourceCreatedAt == null ? null : String(src.sourceCreatedAt),
      sourceUpdatedAt: src.sourceUpdatedAt == null ? null : String(src.sourceUpdatedAt),
      sensitiveRestricted: src.sensitiveRestricted === true,
      purpose: src.purpose == null ? null : String(src.purpose),
    };
  }
}

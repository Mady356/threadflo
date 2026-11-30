import { ResearchError } from "./contract";
import type { Tx } from "./db";

export interface ConsentRow {
  datasets: string[];
  expiresAt: string | null;
  revokedAt: string | null;
  historyStart: string | null;
  historyEnd: string | null;
  crossTenantUse: boolean;
  modelTraining: boolean;
}

export type ConsentRefusal = "absent" | "expired" | "revoked" | "dataset" | "window" | "cross_tenant" | "training";

/** Rules enforced by research.collection_consent_ok. Research deployments do not call this. */
export function consentDecision(row: ConsentRow | null, request: { dataset: string; since?: string; until?: string; now: string }): "allow" | ConsentRefusal {
  if (!row) return "absent";
  if (row.revokedAt) return "revoked";
  if (row.expiresAt && row.expiresAt <= request.now) return "expired";
  if (row.crossTenantUse) return "cross_tenant";
  if (row.modelTraining) return "training";
  if (row.datasets.length && !row.datasets.includes(request.dataset)) return "dataset";
  const since = request.since?.slice(0, 10);
  const until = request.until?.slice(0, 10);
  if (since && /^\d{4}-\d{2}-\d{2}$/.test(since) && row.historyStart && since < row.historyStart) return "window";
  if (until && /^\d{4}-\d{2}-\d{2}$/.test(until) && row.historyEnd && until > row.historyEnd) return "window";
  return "allow";
}

export async function assertCollectionConsent(tx: Tx, tenantId: string, connectionId: string, dataset: string, since?: string | null, until?: string | null) {
  const { rows } = await tx.query("select research.collection_consent_ok($1,$2,$3,$4,$5) as ok", [tenantId, connectionId, dataset, since ?? null, until ?? null]);
  if (!rows[0]?.ok) throw new ResearchError("Merchant consent is missing, expired, revoked, or does not cover this collection.", "consent_revoked", 403);
}

export async function assertConnectionConsent(tx: Tx, tenantId: string, provider: string) {
  const { rows } = await tx.query("select research.connection_consent_ok($1,$2) as ok", [tenantId, provider]);
  if (!rows[0]?.ok) throw new ResearchError("Merchant consent is required before this provider connection can be stored.", "consent_required", 403);
}

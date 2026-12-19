import { ResearchError } from "./contract";
import type { Tx } from "./db";

export interface ConsentRow {
  datasets: string[];
  capabilities: string[];
  accountId: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  historyStart: string | null;
  historyEnd: string | null;
  retentionUntil: string | null;
  crossTenantUse: boolean;
  modelTraining: boolean;
  bound: boolean;
}

export type ConsentRefusal = "absent" | "expired" | "revoked" | "dataset" | "capability" | "account" | "window" | "retention" | "cross_tenant" | "training" | "unbound";

const day = (value?: string | null) => (value && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : null);

/**
 * Same rules as research.collection_consent_ok. An empty dataset or capability list
 * does not mean "everything". A missing date does not skip a history limit.
 * Supersession is not in this function: the SQL picks the newest consent and ignores older ones.
 */
export function consentDecision(row: ConsentRow | null, request: { dataset: string; accountId?: string | null; capabilities?: string[]; since?: string | null; until?: string | null; now: string; today: string }): "allow" | ConsentRefusal {
  if (!row) return "absent";
  if (row.revokedAt) return "revoked";
  if (row.expiresAt && row.expiresAt <= request.now) return "expired";
  if (row.retentionUntil && row.retentionUntil < request.today) return "retention";
  if (row.crossTenantUse) return "cross_tenant";
  if (row.modelTraining) return "training";
  if (!row.bound) return "unbound";
  if (!row.accountId || row.accountId !== request.accountId) return "account";
  if (!row.datasets.length || !row.datasets.includes(request.dataset)) return "dataset";
  const capabilities = request.capabilities ?? [];
  if (!row.capabilities.length || !capabilities.some((capability) => row.capabilities.includes(capability))) return "capability";
  if (request.since && !day(request.since)) return "window";
  if (request.until && !day(request.until)) return "window";
  if (row.historyStart && (!day(request.since) || day(request.since)! < row.historyStart)) return "window";
  if (row.historyEnd && (!day(request.until) || day(request.until)! > row.historyEnd)) return "window";
  return "allow";
}

export async function assertCollectionConsent(tx: Tx, tenantId: string, connectionId: string, dataset: string, since?: string | null, until?: string | null) {
  const { rows } = await tx.query("select research.collection_consent_ok($1,$2,$3,$4,$5) as ok", [tenantId, connectionId, dataset, since ?? null, until ?? null]);
  if (!rows[0]?.ok) throw new ResearchError("Merchant consent is missing, expired, revoked, or does not cover this collection.", "consent_revoked", 403);
}

export async function assertConnectionConsent(tx: Tx, tenantId: string, provider: string, accountId: string) {
  const { rows } = await tx.query("select research.connection_consent_ok($1,$2,$3) as ok", [tenantId, provider, accountId]);
  if (!rows[0]?.ok) throw new ResearchError("Merchant consent is required before this provider connection can be stored.", "consent_required", 403);
}

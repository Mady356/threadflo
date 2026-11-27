import type { Tx } from "./db";

/** Append-only research audit. Never include payload values or credentials in detail. */
export async function audit(tx: Tx, actor: string, tenantId: string | null, action: string, target: string | null, detail: Record<string, unknown> = {}) {
  await tx.query("insert into research.audit_events(actor, tenant_id, action, target, detail) values ($1, $2, $3, $4, $5)", [actor, tenantId, action, target, JSON.stringify(detail)]);
}

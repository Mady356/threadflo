/**
 * Read-only merchant report load. canon.load_projection is the only read.
 * Screens are not built here; Agent 6 consumes these typed reports.
 */
import type pg from "pg";
import type { HumanDecision } from "./reconciliation";
import { reconcile } from "./reconciliation";
import { decodeSnapshot } from "./postgres-destination";
import { inventoryHealth, orderPaymentReconciliation, productIdentityReview, salesByVariant, settlementDiscrepancies, shippingReports } from "./reports";
import type { DestinationState } from "./projection-worker";

export const REPORT_WINDOW = { from: "2026-11-01T00:00:00Z", to: "2026-12-01T00:00:00Z", days: 30 };

export async function readMerchantReports(pool: pg.Pool, businessId: string, refreshedAt: string, decisions: HumanDecision[] = []) {
  const { rows } = await pool.query("select canon.load_projection($1::uuid) as body", [businessId]);
  if (!rows[0]?.body) return null;
  const state = decodeSnapshot<DestinationState>(rows[0].body);
  const recon = reconcile(state, decisions);
  return {
    state, recon,
    sales: salesByVariant(state, REPORT_WINDOW, refreshedAt),
    inventory: inventoryHealth(state, recon, REPORT_WINDOW, refreshedAt),
    identity: productIdentityReview(state, recon, refreshedAt),
    payments: orderPaymentReconciliation(state, recon, refreshedAt),
    settlements: settlementDiscrepancies(state, refreshedAt),
    shipping: shippingReports(state, recon, refreshedAt),
  };
}

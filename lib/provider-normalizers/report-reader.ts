import type pg from "pg";
import { readRelationalState } from "./postgres-destination";
import { reconcile, type HumanDecision } from "./reconciliation";
import { inventoryHealth, orderPaymentReconciliation, productIdentityReview, salesByVariant, settlementDiscrepancies, shippingReports } from "./reports";
import type { DestinationMode, DestinationState } from "./projection-worker";

export type ReportWindow = { from: string; to: string; days: number };

export function reportWindow(from: string, to: string): ReportWindow {
  const start = Date.parse(from), end = Date.parse(to);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) throw new Error("invalid_report_window");
  return { from: new Date(start).toISOString(), to: new Date(end).toISOString(), days: (end - start) / 86_400_000 };
}

export function calculateReports(state: DestinationState, window: ReportWindow, refreshedAt: string, decisions: HumanDecision[] = []) {
  const recon = reconcile(state, decisions);
  const filter = { window };
  return {
    state, recon,
    sales: salesByVariant(state, window, refreshedAt),
    inventory: inventoryHealth(state, recon, window, refreshedAt),
    identity: productIdentityReview(state, recon, refreshedAt),
    payments: orderPaymentReconciliation(state, recon, refreshedAt, filter),
    settlements: settlementDiscrepancies(state, refreshedAt, filter),
    shipping: shippingReports(state, recon, refreshedAt, filter),
  };
}

/** The report connection is an independently authenticated database login with a business grant. */
export async function readMerchantReports(pool: pg.Pool, businessId: string, options: {
  window: ReportWindow;
  refreshedAt: string;
  decisions?: HumanDecision[];
  mode?: DestinationMode;
}) {
  const state = await readRelationalState(pool, businessId, options.mode ?? "merchant");
  return calculateReports(state, reportWindow(options.window.from, options.window.to), options.refreshedAt, options.decisions);
}

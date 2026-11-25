import { salesDatabase } from "./sales-database";
import { AuthError } from "./auth";
import type { OperationalActor } from "./operational/authz";
export type SalesFinancialState = {
  version: 1;
  retainedBasisVersion?: 1;
  returnAllocationVersion?: 1;
  lineBasis?: import("@/lib/threadflo/sales-finance").RemainingLineBasis[];
  adjusted: number;
  balanceDue: number;
  adjustments: {
    id: string;
    reference: string;
    amount: number;
    balanceReduction: number;
    /** Immutable result of this exact ADJ, not today's outstanding. */
    balanceAfter?: number | null;
    date: string;
    reason: string;
    settlement: string;
    snapshot: import("@/lib/threadflo/sales-finance").AmountCorrectionPreview;
  }[];
  adjustmentCredits: { id: string; amount: number; remaining: number }[];
};
export async function salesFinancialState(
  actor: OperationalActor,
  source: { id: string; company_entity_id: string },
  required = false,
): Promise<SalesFinancialState | null> {
  const db = salesDatabase();
  const result = await db.rpc("sales_v2_financial_state", {
    p_business: actor.businessId,
    p_group: actor.businessGroupId,
    p_entity: source.company_entity_id,
    p_actor: actor.userId,
    p_visit: source.id,
  });
  // The source read carries its own protocol marker. Avoid a second network
  // round-trip just to ask whether that same function is installed.
  if (result.error && ["PGRST202", "42883"].includes(result.error.code || "")) {
    if (!required) return null;
    throw new AuthError(
      "Sales V2 finance needs its reviewed database update. Nothing submitted.",
      503,
    );
  }
  if (result.error || result.data?.version !== 1)
    throw new AuthError("Could not verify corrected invoice balances.", 503);
  return result.data as SalesFinancialState;
}

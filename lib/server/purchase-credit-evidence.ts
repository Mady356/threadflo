import { AuthError } from "@/lib/server/auth";
import {
  assertOperationRole,
  requireOperationalActor,
} from "@/lib/server/operational/authz";
import { assertCaptureAccess } from "@/lib/server/capture-access";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { UUID } from "@/lib/server/sales-workspace";
export type PurchaseCreditTarget = {
  batchId: string | null;
  adjustmentId: string | null;
};
export function purchaseCreditTarget(input: {
  batchId?: unknown;
  adjustmentId?: unknown;
}): PurchaseCreditTarget {
  const batchId =
    input.batchId == null || input.batchId === "" ? null : input.batchId;
  const adjustmentId =
    input.adjustmentId == null || input.adjustmentId === ""
      ? null
      : input.adjustmentId;
  if (
    (batchId !== null &&
      (typeof batchId !== "string" || !UUID.test(batchId))) ||
    (adjustmentId !== null &&
      (typeof adjustmentId !== "string" || !UUID.test(adjustmentId))) ||
    (batchId !== null && adjustmentId !== null)
  )
    throw new AuthError(
      "Choose the actual original purchase, return or correction.",
      400,
    );
  return {
    batchId: typeof batchId === "string" ? batchId.toLowerCase() : null,
    adjustmentId:
      typeof adjustmentId === "string" ? adjustmentId.toLowerCase() : null,
  };
}
export async function requirePurchaseCreditContext(
  purchaseId: string,
  write: boolean,
) {
  const actor = await requireOperationalActor({ write });
  assertOperationRole(actor.role, "purchase_return");
  if (!UUID.test(purchaseId))
    throw new AuthError("Invalid original purchase.", 400);
  const db = createSupabaseAdminClient(),
    purchase = await db
      .from("purchase_entries")
      .select("id,company_entity_id")
      .eq("id", purchaseId)
      .eq("business_group_id", actor.businessGroupId)
      .eq("status", "confirmed")
      .maybeSingle();
  if (purchase.error || !purchase.data)
    throw new AuthError("Original purchase unavailable.", 404);
  await assertCaptureAccess(
    db,
    actor,
    purchase.data.company_entity_id,
    "invoice",
  );
  return { db, actor, purchase: purchase.data };
}
export async function assertPurchaseCreditTarget(
  context: Awaited<ReturnType<typeof requirePurchaseCreditContext>>,
  purchaseId: string,
  target: PurchaseCreditTarget,
) {
  const table = target.batchId
    ? "purchase_return_batches"
    : target.adjustmentId
      ? "purchase_amount_adjustments"
      : null;
  if (!table) return;
  const result = await context.db
    .from(table)
    .select("id")
    .eq("id", target.batchId || target.adjustmentId)
    .eq("business_id", context.actor.businessId)
    .eq("purchase_id", purchaseId)
    .maybeSingle();
  if (result.error || !result.data)
    throw new AuthError(
      "The recorded return or correction is unavailable for this purchase.",
      404,
    );
}

import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { purchaseExport } from "./purchase-export";
import { getBridgeStore } from "./store";
import { connectionScope } from "./connection-scope";
import { gatedOutbox, OPEN_GATE, type AutomationGate } from "./review-gate";
import type { BridgeContext, ErpConnectionRow } from "./types";

export type PurchaseOutbox = {
  id: string;
  purchase_id: string;
  snapshot: unknown;
  status: "pending" | "checking" | "queued" | "blocked";
  check_job_id: string | null;
};

/** Read first; share the manual recovery key. A crash after enqueue returns the
 * original job. Never retry uncertain writes or change operational stock. */
export async function pumpPurchases(
  ctx: BridgeContext,
  c: ErpConnectionRow,
  db = createSupabaseAdminClient(),
  gate: AutomationGate = OPEN_GATE,
) {
  const store = getBridgeStore(),
    scope = connectionScope(c);
  const rows = await gatedOutbox<PurchaseOutbox>(
    store,
    "bridge_purchase_outbox",
    {
      business_id: ctx.businessId,
      connection_id: c.id,
      connection_scope: scope,
    },
    gate,
    { limit: 5, pending: ["pending"], inFlight: ["checking"] },
  );
  for (const row of rows) {
    const guard = {
      business_id: ctx.businessId,
      id: row.id,
      status: ["pending", "checking"],
    };
    try {
      const input = {
        purchaseId: row.purchase_id,
        connectionId: c.id,
        checkJobId: row.check_job_id || undefined,
      };
      const authority = { automatic: true as const, snapshot: row.snapshot };
      let result = await purchaseExport(ctx, input, db, authority);
      if (result.state === "ready")
        result = await purchaseExport(
          ctx,
          { ...input, checkJobId: result.checkJobId, confirm: true },
          db,
          authority,
        );
      if (result.state === "export") {
        await store.update("bridge_purchase_outbox", guard, {
          status: "queued",
          sync_job_id: result.jobId,
          error: null,
        });
      } else if (
        result.state === "check" &&
        ["queued", "running"].includes(result.status || "")
      ) {
        await store.update("bridge_purchase_outbox", guard, {
          status: "checking",
          check_job_id: result.checkJobId,
          error: null,
        });
      } else {
        await store.update("bridge_purchase_outbox", guard, {
          status: "blocked",
          error:
            result.state === "already_present"
              ? "A voucher is already in Tally. Review the existing voucher; it was not resent."
              : result.error || "The automatic purchase check needs review.",
        });
      }
    } catch (error) {
      if ((error as { code?: string }).code === "automation_paused") continue;
      const message =
        error instanceof Error
          ? error.message
          : "Automatic purchase export needs review.";
      await store.update(
        "bridge_purchase_outbox",
        guard,
        /check expired/i.test(message)
          ? { status: "pending", check_job_id: null, error: null }
          : { status: "blocked", error: message.slice(0, 500) },
      );
    }
  }
}

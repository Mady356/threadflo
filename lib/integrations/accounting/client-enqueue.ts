/**
 * Browser-safe helper: enqueue accounting sync without blocking the worker UI.
 * Never throws. Blocked entirely for the synthetic demo tenant.
 */
import { isSyntheticDemoActiveFlag } from "@/lib/demo/synthetic-tenant";

export function enqueueAccountingSync(input: {
  entityType: "customer" | "supplier" | "item" | "sales_invoice" | "purchase_entry" | "sales_return" | "purchase_return";
  entityId: string;
  payloadSnapshot?: Record<string, unknown> | null;
}) {
  if (typeof window === "undefined") return;
  if (isSyntheticDemoActiveFlag()) return;
  void fetch("/api/integrations/accounting/enqueue", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ entityType: input.entityType, entityId: input.entityId }),
  }).catch(() => {
    // Accounting sync must never interrupt operational work.
  });
}

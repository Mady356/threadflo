/**
 * Browser-safe helper: enqueue accounting sync without blocking the worker UI.
 * Never throws.
 */
export function enqueueAccountingSync(input: {
  entityType: "customer" | "supplier" | "item" | "sales_invoice" | "purchase_entry" | "sales_return" | "purchase_return";
  entityId: string;
  payloadSnapshot?: Record<string, unknown> | null;
}) {
  if (typeof window === "undefined") return;
  void fetch("/api/integrations/accounting/enqueue", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  }).catch(() => {
    // Accounting sync must never interrupt operational work.
  });
}

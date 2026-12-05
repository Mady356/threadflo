/**
 * Remote-write decision used before any invoice or bill POST.
 * A timeout is not proof the provider rejected the document.
 */
export type RemoteWriteDecision = "reuse" | "create" | "defer";

export function externalReference(
  kind: "sale" | "purchase" | "sales_return" | "purchase_return",
  localId: string,
) {
  const prefix = {
    sale: "SATVASEEKR-SALE",
    purchase: "SATVASEEKR-PUR",
    sales_return: "SATVASEEKR-SR",
    purchase_return: "SATVASEEKR-PR",
  }[kind];
  return `${prefix}-${localId}`;
}

export function decideRemoteWrite(input: {
  existingRemoteId?: string | null;
  lookedUpRemoteId?: string | null;
  lookupUncertain?: boolean;
}): RemoteWriteDecision {
  if (input.existingRemoteId) return "reuse";
  if (input.lookupUncertain) return "defer";
  if (input.lookedUpRemoteId) return "reuse";
  return "create";
}

export const ACCOUNTING_MAX_ATTEMPTS = 8;
export const PROCESSING_STALE_MS = 15 * 60 * 1000;

export function isFinancialPosting(eventType: string) {
  return eventType === "SALES_INVOICE_POST" || eventType === "PURCHASE_BILL_POST"
    || eventType === "SALES_RETURN_POST" || eventType === "PURCHASE_RETURN_POST";
}

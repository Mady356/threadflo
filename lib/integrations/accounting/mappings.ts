import type { AccountingEventType, AccountingLocalEntityType } from "./types";

/** Which Satvaseekr operations enqueue accounting sync in V1. */
export const ACCOUNTING_V1_ENTITY_TYPES: AccountingLocalEntityType[] = [
  "customer",
  "supplier",
  "item",
  "sales_invoice",
  "purchase_entry",
  "sales_return",
  "purchase_return",
];

/** Explicitly excluded from V1 auto-sync. */
export const ACCOUNTING_V1_EXCLUDED_OPERATIONS = [
  "job_issue",
  "job_receive",
  "godown_transfer",
] as const;

export function eventTypeForEntity(entityType: AccountingLocalEntityType): AccountingEventType {
  switch (entityType) {
    case "customer":
      return "CUSTOMER_UPSERT";
    case "supplier":
      return "SUPPLIER_UPSERT";
    case "item":
      return "ITEM_UPSERT";
    case "sales_invoice":
      return "SALES_INVOICE_POST";
    case "purchase_entry":
      return "PURCHASE_BILL_POST";
    case "sales_return":
      return "SALES_RETURN_POST";
    case "purchase_return":
      return "PURCHASE_RETURN_POST";
    default: {
      const _exhaustive: never = entityType;
      return _exhaustive;
    }
  }
}

export function isAccountingV1Entity(entityType: string): entityType is AccountingLocalEntityType {
  return (ACCOUNTING_V1_ENTITY_TYPES as string[]).includes(entityType);
}

export function gstLocalKey(rate: number) {
  return `gst_${rate}`;
}

/** Exponential backoff with jitter for retries. */
export function nextAttemptAt(attemptCount: number, baseMs = 5000): string {
  const exp = Math.min(attemptCount, 8);
  const delay = baseMs * 2 ** exp;
  const jitter = Math.floor(Math.random() * delay * 0.3);
  return new Date(Date.now() + delay + jitter).toISOString();
}

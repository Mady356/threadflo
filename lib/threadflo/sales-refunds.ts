export const refundMethods = ["Cash", "UPI", "Card", "Bank transfer"] as const;
export type RefundMethod = (typeof refundMethods)[number];
export type RefundPayable = {
  id: string;
  visit_id: string;
  amount: number;
  paid: number;
  remaining: number;
  planned_method: RefundMethod;
  revision: number;
  accounting_date: string;
  created_at: string;
};
export type RefundPayment = {
  id: string;
  amount: number;
  method: RefundMethod;
  reference: string;
  documentReference?: string | null;
  payable: string;
  date: string;
  created_at: string;
};
export type RefundState = {
  payables: RefundPayable[];
  payments: RefundPayment[];
  next: number | null;
};
export type RefundIntent = {
  version: 1;
  visit: string;
  payable: string;
  operation: string;
  revision: number;
  payments: { method: RefundMethod; amount: number; reference: string }[];
  date: string;
};
/** Mirror the issued-value allocation, including the retained legacy branch. */
export function originalReturnValue(
  line: { total: number; quantity: number; returned: number },
  quantity: number,
  reviewed: boolean,
) {
  const round = (value: number) => Math.round(value * 100) / 100;
  return reviewed
    ? round((line.total * (line.returned + quantity)) / line.quantity) -
        round((line.total * line.returned) / line.quantity)
    : line.returned + quantity === line.quantity
      ? line.total - round((line.total * line.returned) / line.quantity)
      : round((line.total * quantity) / line.quantity);
}
/** The refund ledger uses the store's India accounting day, not device UTC. */
export function refundToday() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

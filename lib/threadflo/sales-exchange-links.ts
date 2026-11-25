import {
  validSalesReturnDocument,
  type SalesReturnDocument,
} from "./sales-return-documents";
export type SalesExchangeLink = {
  operationId: string;
  date: string;
  originalVisitId: string;
  returnEventId: string;
  returnReference: string | null;
  returnDocument: SalesReturnDocument | null;
  replacementVisitId: string;
  replacementInvoice: string | null;
  replacementTotal: number;
  customer: string | null;
  replacementLines: {
    lineId: string;
    name: string | null;
    code: string | null;
    colour: string;
    size: string;
    quantity: number;
    unit: string | null;
    amount: number;
  }[];
  payments: {
    id: string;
    method: "Cash" | "UPI" | "Card" | "Bank transfer";
    amount: number;
    reference: string | null;
  }[];
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const nullableText = (value: unknown) =>
  value === null || typeof value === "string";
export function validSalesExchangeLink(
  value: unknown,
  visit: string,
): value is SalesExchangeLink {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const row = value as SalesExchangeLink;
  return (
    [
      row.operationId,
      row.originalVisitId,
      row.returnEventId,
      row.replacementVisitId,
    ].every((id) => typeof id === "string" && uuid.test(id)) &&
    row.originalVisitId !== row.replacementVisitId &&
    [row.originalVisitId, row.replacementVisitId].includes(visit) &&
    typeof row.date === "string" &&
    Number.isFinite(Date.parse(row.date)) &&
    nullableText(row.returnReference) &&
    nullableText(row.replacementInvoice) &&
    nullableText(row.customer) &&
    ((row.returnDocument === null && row.returnReference === null) ||
      (validSalesReturnDocument(row.returnDocument, row.originalVisitId) &&
        row.returnDocument.event_id === row.returnEventId &&
        row.returnDocument.reference === row.returnReference)) &&
    typeof row.replacementTotal === "number" &&
    Number.isFinite(row.replacementTotal) &&
    row.replacementTotal >= 0 &&
    Array.isArray(row.replacementLines) &&
    row.replacementLines.length > 0 &&
    row.replacementLines.length <= 150 &&
    new Set(row.replacementLines.map((line) => line?.lineId)).size ===
      row.replacementLines.length &&
    row.replacementLines.every(
      (l) =>
        l &&
        typeof l.lineId === "string" &&
        uuid.test(l.lineId) &&
        nullableText(l.name) &&
        nullableText(l.code) &&
        nullableText(l.unit) &&
        typeof l.colour === "string" &&
        typeof l.size === "string" &&
        typeof l.quantity === "number" &&
        Number.isFinite(l.quantity) &&
        l.quantity > 0 &&
        typeof l.amount === "number" &&
        Number.isFinite(l.amount) &&
        l.amount >= 0,
    ) &&
    Array.isArray(row.payments) &&
    row.payments.length <= 4 &&
    new Set(row.payments.map((payment) => payment?.id)).size ===
      row.payments.length &&
    row.payments.every(
      (p) =>
        p &&
        typeof p.id === "string" &&
        uuid.test(p.id) &&
        ["Cash", "UPI", "Card", "Bank transfer"].includes(p.method) &&
        typeof p.amount === "number" &&
        Number.isFinite(p.amount) &&
        p.amount > 0 &&
        nullableText(p.reference),
    ) &&
    row.payments.reduce((sum, p) => sum + Math.round(p.amount * 100), 0) <=
      Math.round(row.replacementTotal * 100)
  );
}

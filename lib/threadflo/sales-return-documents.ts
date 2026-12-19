export type SalesReturnDocument = {
  event_id: string;
  visit_id: string;
  reference: string;
  accounting_date: string;
  amount: number;
  outcome: "Refund" | "Store credit" | "Exchange" | "Balance adjustment";
  created_at: string;
  snapshot: {
    invoice: string | null;
    customer: string | null;
    locationId: string;
    location: string;
    reason: string;
    lines: {
      resolutionId: string;
      returnId: string;
      lineId: string;
      name: string | null;
      code: string | null;
      colour: string;
      size: string;
      unit: string | null;
      quantity: number;
      amount: number;
      condition: string;
      disposition: "Back to sale" | "Hold for check";
      taxSnapshot?: unknown;
    }[];
  };
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const nullableText = (value: unknown) =>
  value === null || typeof value === "string";
export function validSalesReturnDocument(
  value: unknown,
  visit: string,
): value is SalesReturnDocument {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const row = value as SalesReturnDocument,
    s = row.snapshot;
  return (
    typeof row.event_id === "string" &&
    uuid.test(row.event_id) &&
    row.visit_id === visit &&
    uuid.test(visit) &&
    typeof row.reference === "string" &&
    Boolean(row.reference.trim()) &&
    row.reference.length <= 200 &&
    typeof row.accounting_date === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(row.accounting_date) &&
    Number.isFinite(Date.parse(row.accounting_date)) &&
    new Date(row.accounting_date).toISOString().slice(0, 10) ===
      row.accounting_date &&
    typeof row.amount === "number" &&
    Number.isFinite(row.amount) &&
    row.amount >= 0 &&
    ["Refund", "Store credit", "Exchange", "Balance adjustment"].includes(
      row.outcome,
    ) &&
    typeof row.created_at === "string" &&
    Number.isFinite(Date.parse(row.created_at)) &&
    Boolean(s) &&
    typeof s === "object" &&
    !Array.isArray(s) &&
    nullableText(s.invoice) &&
    nullableText(s.customer) &&
    typeof s.locationId === "string" &&
    uuid.test(s.locationId) &&
    typeof s.location === "string" &&
    typeof s.reason === "string" &&
    Array.isArray(s.lines) &&
    s.lines.length > 0 &&
    s.lines.length <= 150 &&
    new Set(s.lines.map((line) => line?.resolutionId)).size ===
      s.lines.length &&
    new Set(s.lines.map((line) => line?.lineId)).size === s.lines.length &&
    s.lines.every(
      (line) =>
        line &&
        typeof line === "object" &&
        [line.resolutionId, line.returnId, line.lineId].every(
          (id) => typeof id === "string" && uuid.test(id),
        ) &&
        nullableText(line.name) &&
        nullableText(line.code) &&
        nullableText(line.unit) &&
        typeof line.colour === "string" &&
        typeof line.size === "string" &&
        Number.isFinite(line.quantity) &&
        line.quantity > 0 &&
        Number.isFinite(line.amount) &&
        line.amount >= 0 &&
        ["Unworn, tags on", "Worn", "Damaged", "Sellable", "Repair"].includes(
          line.condition,
        ) &&
        ["Back to sale", "Hold for check"].includes(line.disposition),
    ) &&
    Math.abs(
      s.lines.reduce((sum, line) => sum + Math.round(line.amount * 100), 0) -
        Math.round(row.amount * 100),
    ) === 0
  );
}

export type SalesReturnRecord = {
  context?: string;
  reference: string;
  issuer: string;
  rows: [string, string][];
  notes: string[];
};

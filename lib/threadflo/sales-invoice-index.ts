export type InvoiceIndexFilter = "All" | "Outstanding" | "Paid";
export type InvoiceIndexRow = {
  id: string;
  invoice_number: string | null;
  customer_name: string;
  sale_type: string;
  date: string | null;
  due_date: string | null;
  quantity: number;
  total: number;
  paid: number;
  returned: number;
  adjusted: number;
  balance_due: number;
  payment_modes: string | null;
  adjustment_reference?: string | null;
};
export type InvoiceIndex = {
  version: 1;
  invoices: InvoiceIndexRow[];
  total: number;
  counts: Record<InvoiceIndexFilter, number>;
  outstandingTotal: number;
  pageSize: number;
  legacy: {
    id: string;
    invoice_number?: string | null;
    customer_name?: string | null;
    total: number;
    status?: string | null;
  }[];
  legacyTotal: number;
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const object = (v: unknown): v is Record<string, unknown> =>
  Boolean(v && typeof v === "object" && !Array.isArray(v));
const text = (v: unknown) => typeof v === "string";
const nullableText = (v: unknown) => v === null || text(v);
const positive = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v) && v >= 0;
const count = (v: unknown) => positive(v) && Number.isSafeInteger(v);
/** Validate the actual service-only index DTO before caching or rendering it.
 * Old servers may omit the additive ADJ reference; absence is never invented. */
export function parseInvoiceIndex(
  value: unknown,
  filter: InvoiceIndexFilter,
): InvoiceIndex {
  const fail = () => {
    throw Error("Invoice history returned an invalid source. Reload invoices.");
  };
  if (
    !object(value) ||
    value.version !== 1 ||
    !Array.isArray(value.invoices) ||
    !Array.isArray(value.legacy) ||
    !object(value.counts) ||
    !count(value.total) ||
    !count(value.legacyTotal) ||
    value.pageSize !== 20 ||
    !positive(value.outstandingTotal)
  )
    return fail();
  const counts = value.counts;
  if (
    ![counts.All, counts.Outstanding, counts.Paid].every(count) ||
    counts.All !== Number(counts.Outstanding) + Number(counts.Paid) ||
    value.total !== counts[filter] ||
    value.invoices.length > Math.min(20, Number(value.total)) ||
    value.legacy.length > Math.min(20, Number(value.legacyTotal))
  )
    return fail();
  const seen = new Set<string>();
  for (const row of value.invoices) {
    if (
      !object(row) ||
      !text(row.id) ||
      !uuid.test(String(row.id)) ||
      seen.has(String(row.id)) ||
      !nullableText(row.invoice_number) ||
      !text(row.customer_name) ||
      !text(row.sale_type) ||
      !nullableText(row.date) ||
      !nullableText(row.due_date) ||
      !nullableText(row.payment_modes) ||
      ![
        row.quantity,
        row.total,
        row.paid,
        row.returned,
        row.adjusted,
        row.balance_due,
      ].every(positive) ||
      (row.adjustment_reference !== undefined &&
        !nullableText(row.adjustment_reference)) ||
      (filter === "Outstanding" && Number(row.balance_due) <= 0) ||
      (filter === "Paid" && Number(row.balance_due) > 0)
    )
      return fail();
    seen.add(String(row.id));
  }
  for (const row of value.legacy) {
    if (
      !object(row) ||
      !text(row.id) ||
      !uuid.test(String(row.id)) ||
      seen.has(String(row.id)) ||
      !positive(row.total) ||
      ![row.invoice_number, row.customer_name, row.status].every(
        (v) => v === undefined || nullableText(v),
      )
    )
      return fail();
    seen.add(String(row.id));
  }
  return value as InvoiceIndex;
}

import { validateSalesOrder, type SalesOrder } from "./sales-order";

export type OrderInvoice = {
  id: string;
  reference: string;
  amount: number;
  invoiceTotal: number;
  quantity: number;
  ready: number;
  custom: number;
  handed: number;
  returned: number;
  paid: number;
  due: number;
  date: string;
  advance: number;
  invoiceAdvance: number;
  invoiceCredit: number;
  methods: { method: string; amount: number }[];
};
export type OrderInvoicePage = {
  version: 1;
  snapshot: string;
  order: SalesOrder;
  total: number;
  quantity: number;
  handed: number;
  returned: number;
  containsUnrelatedItems: boolean;
  next: number | null;
  invoices: OrderInvoice[];
};
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const nonnegative = (n: unknown): n is number =>
  typeof n === "number" && Number.isFinite(n) && n >= 0;
const object = (v: unknown): v is Record<string, any> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const same = (a: number, b: number) => Math.abs(a - b) < 0.001;
const failure =
  "The linked invoice records could not be verified. Nothing changed.";

/** Validate bounded source facts before rendering any financial or custody
 * status. Missing/malformed evidence cannot become a zero or a paid invoice. */
export function readOrderInvoicePage(
  value: unknown,
  id: string,
  entity: string,
  offset = 0,
): OrderInvoicePage {
  try {
    if (!object(value)) throw Error(failure);
    validateSalesOrder(value.order);
    if(value.order.lines.some((l:any)=>!nonnegative(l.invoiced)||!nonnegative(l.cancelled)||l.invoiced+l.cancelled>l.quantity+0.001)||!same(value.order.lines.reduce((n:number,l:any)=>n+l.invoiced,0),value.quantity))throw Error(failure);
    if (
      value.version !== 1 ||
      !/^[a-f0-9]{32}$/.test(value.snapshot) ||
      value.order.id !== id ||
      value.order.entity !== entity ||
      ![value.total, value.quantity, value.handed, value.returned].every(
        nonnegative,
      ) ||
      value.handed > value.quantity ||
      value.returned > value.handed ||
      typeof value.containsUnrelatedItems !== "boolean" ||
      !Array.isArray(value.invoices) ||
      value.invoices.length > 40 ||
      (value.next !== null &&
        (value.next !== offset + 40 || value.invoices.length !== 40))
    )
      throw Error(failure);
    const ids = new Set<string>();
    for (const row of value.invoices) {
      if (
        !object(row) ||
        !uuid.test(row.id) ||
        ids.has(row.id) ||
        typeof row.reference !== "string" ||
        !row.reference.trim() ||
        row.reference.length > 200 ||
        typeof row.date !== "string" ||
        !Number.isFinite(Date.parse(row.date)) ||
        ![
          row.amount,
          row.invoiceTotal,
          row.quantity,
          row.ready,
          row.custom,
          row.handed,
          row.returned,
          row.paid,
          row.due,
          row.advance,
          row.invoiceAdvance,
          row.invoiceCredit,
        ].every(nonnegative) ||
        !row.quantity ||
        !same(row.ready + row.custom, row.quantity) ||
        row.amount > row.invoiceTotal + 0.001 ||
        row.handed > row.quantity ||
        row.returned > row.handed ||
        row.advance > row.invoiceAdvance + 0.001 ||
        !Array.isArray(row.methods) ||
        row.methods.length > 4
      )
        throw Error(failure);
      const methods = new Set<string>();
      for (const method of row.methods) {
        if (
          !object(method) ||
          !["Cash", "UPI", "Bank transfer", "Card"].includes(method.method) ||
          methods.has(method.method) ||
          !nonnegative(method.amount) ||
          !method.amount
        )
          throw Error(failure);
        methods.add(method.method);
      }
      ids.add(row.id);
    }
    if (
      value.invoices.reduce((n: number, r: OrderInvoice) => n + r.amount, 0) >
      value.total + 0.001
    )
      throw Error(failure);
    return value as OrderInvoicePage;
  } catch {
    throw Error(failure);
  }
}

export async function loadOrderInvoicePage(
  entity: string,
  order: string,
  offset: number,
  signal: AbortSignal,
) {
  const query = new URLSearchParams({entity, order, view: "progress", offset: String(offset)});
  const response = await fetch(`/api/sales/fulfilment?${query}`, {signal, cache: "no-store"});
  const body = await response.json();
  if (!response.ok) throw Error(body.error || "Could not load original linked invoices.");
  return readOrderInvoicePage(body, order, entity, offset);
}

/** Offset pages must describe the same immutable-source snapshot. Concurrent
 * receipts, returns or allocations require a fresh read, never mixed history. */
export function appendOrderInvoicePage(
  current: OrderInvoicePage,
  next: OrderInvoicePage,
): OrderInvoicePage {
  if (
    current.snapshot !== next.snapshot ||
    current.order.id !== next.order.id ||
    next.invoices.some((row) =>
      current.invoices.some((prior) => prior.id === row.id),
    )
  )
    throw Error(
      "The linked records changed while loading. Reload linked invoices to see the current history.",
    );
  return { ...next, invoices: [...current.invoices, ...next.invoices] };
}

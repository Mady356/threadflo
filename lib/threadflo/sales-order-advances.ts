import { validateSalesOrder, type SalesOrder } from "./sales-order";
export type OrderAdvanceEvent = {
  id: string;
  kind: "received" | "applied";
  amount: number;
  recordedAt: string;
  date: string;
  method: string | null;
  reference: string;
  visitId: string | null;
  invoiceOrdinal: number;
  remainingAfter: number;
  balanceExact: boolean;
  quantities: Record<string, number>;
  ready: number;
  custom: number;
};
export type OrderAdvancePage = {
  version: 1;
  fulfilmentRevision: number;
  order: SalesOrder;
  received: number;
  applied: number;
  aftercareVersion?: 1;
  resolved?: number;
  fundingVersion?: 1;
  transferIn?: number;
  transferOut?: number;
  remaining: number;
  snapshot: string;
  events: OrderAdvanceEvent[];
  next: number | null;
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
  amount = (n: unknown): n is number =>
    typeof n === "number" && Number.isFinite(n) && n >= 0,
  fail =
    "The original advance ledger could not be verified. No new receipt or allocation was submitted.";
export function readOrderAdvancePage(
  value: unknown,
  id: string,
  entity: string,
  offset = 0,
): OrderAdvancePage {
  try {
    const v = value as OrderAdvancePage;
    validateSalesOrder(v.order);
    if (
      v.version !== 1 ||
      !Number.isInteger(v.fulfilmentRevision) ||
      v.fulfilmentRevision < 0 ||
      v.order.id !== id ||
      v.order.entity !== entity ||
      ![v.received, v.applied, v.remaining].every(amount) ||
      (v.aftercareVersion !== undefined && v.aftercareVersion !== 1) ||
      (v.aftercareVersion === 1
        ? !amount(v.resolved)
        : v.resolved !== undefined) ||
      (v.fundingVersion !== undefined &&
        (v.fundingVersion !== 1 ||
          !amount(v.transferIn) ||
          !amount(v.transferOut))) ||
      Math.abs(
        v.received +
          (v.fundingVersion === 1
            ? Number(v.transferIn) - Number(v.transferOut)
            : 0) -
          v.applied -
          (v.resolved || 0) -
          v.remaining,
      ) > 0.001 ||
      !/^[a-f0-9]{32}$/.test(v.snapshot) ||
      !Array.isArray(v.events) ||
      v.events.length > 40 ||
      (v.next !== null && (v.next !== offset + 40 || v.events.length !== 40))
    )
      throw Error();
    const ids = new Set<string>();
    let previous = -Infinity;
    for (const e of v.events) {
      const key = `${e.kind}:${e.id}`,
        at = Date.parse(e.recordedAt);
      if (
        !uuid.test(e.id) ||
        ids.has(key) ||
        !["received", "applied"].includes(e.kind) ||
        !amount(e.amount) ||
        e.amount <= 0 ||
        !amount(e.remainingAfter) ||
        !Number.isInteger(e.invoiceOrdinal) ||
        e.invoiceOrdinal < 0 ||
        typeof e.balanceExact !== "boolean" ||
        !Number.isFinite(at) ||
        at < previous ||
        !/^\d{4}-\d{2}-\d{2}$/.test(e.date) ||
        !Number.isFinite(Date.parse(e.date)) ||
        typeof e.reference !== "string" ||
        e.reference.length > 200 ||
        !e.quantities ||
        typeof e.quantities !== "object" ||
        Array.isArray(e.quantities) ||
        Object.entries(e.quantities).some(
          ([unit, q]) => !unit.trim() || !amount(q) || q <= 0,
        ) ||
        !amount(e.ready) ||
        !amount(e.custom)
      )
        throw Error();
      if (
        e.kind === "received"
          ? e.visitId !== null ||
            e.invoiceOrdinal !== 0 ||
            !["Cash", "UPI", "Bank transfer", "Card"].includes(
              e.method || "",
            ) ||
            e.ready !== 0 ||
            e.custom !== 0 ||
            Object.keys(e.quantities).length !== 0
          : !uuid.test(e.visitId || "") ||
            e.invoiceOrdinal < 1 ||
            e.method !== null ||
            !e.reference.trim() ||
            Math.abs(
              Object.values(e.quantities).reduce((n, q) => n + q, 0) -
                e.ready -
                e.custom,
            ) > 0.001
      )
        throw Error();
      if (e.remainingAfter > v.received + 0.001) throw Error();
      ids.add(key);
      previous = at;
    }
    return v;
  } catch {
    throw Error(fail);
  }
}
export function appendOrderAdvancePage(
  current: OrderAdvancePage,
  next: OrderAdvancePage,
): OrderAdvancePage {
  if (
    current.snapshot !== next.snapshot ||
    current.order.id !== next.order.id ||
    next.events.some((e) =>
      current.events.some((p) => p.id === e.id && p.kind === e.kind),
    ) ||
    (current.events.length &&
      next.events.length &&
      Date.parse(current.events.at(-1)!.recordedAt) >
        Date.parse(next.events[0].recordedAt))
  )
    throw Error(
      "The advance ledger changed while loading. Reload its original records before continuing.",
    );
  return { ...next, events: [...current.events, ...next.events] };
}

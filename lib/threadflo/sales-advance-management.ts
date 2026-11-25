import { validateSalesOrder, type SalesOrder } from "./sales-order";

/** Approved ADV source contract. Transfers are funding, never cash receipts. */
export type AdvanceManagementMethod = "Cash" | "UPI" | "Bank transfer";
export type AdvanceManagementRequest = {
  version: 2;
  orderRevision: number;
  fulfilmentRevision: number;
  amount: number;
  date: string;
} & (
  | { action: "refund_due" }
  | {
      action: "refund_paid";
      method: AdvanceManagementMethod;
      reference: string;
      sent: true;
    }
  | {
      action: "refund_payment";
      payableId: string;
      payableRevision: number;
      method: AdvanceManagementMethod;
      reference: string;
      sent: true;
    }
  | {
      action: "transfer";
      targetOrderId: string;
      targetRevision: number;
      targetFulfilmentRevision: number;
    }
);
export type AdvanceManagementIntent = {
  version: 2;
  entity: string;
  orderId: string;
  operation: string;
  request: AdvanceManagementRequest;
};
export type AdvanceManagementFunding = {
  id: string;
  kind: "receipt" | "transfer";
  amount: number;
  remaining: number;
  method: string;
  reference: string;
  date: string;
  rootAdvanceId: string;
  sourceOrderId: string;
  sourceOrderReference: string;
};
export type AdvanceManagementPayable = {
  id: string;
  amount: number;
  paid: number;
  remaining: number;
  revision: number;
  date: string;
};
export type AdvanceManagementEvent = {
  id: string;
  kind:
    | "received"
    | "applied"
    | "refund_due"
    | "refund_paid"
    | "credit"
    | "transfer_in"
    | "transfer_out";
  amount: number;
  recordedAt: string;
  date: string;
  method: string | null;
  reference: string | null;
  sourceOrderId: string | null;
  sourceOrderReference: string | null;
  targetOrderId: string | null;
  targetOrderReference: string | null;
  visitId: string | null;
  invoiceOrdinal: number;
  quantities: Record<string, number>;
  ready: number;
  custom: number;
  remainingAfter: number | null;
  payableId: string | null;
  payableRemaining: number | null;
};
export type AdvanceManagementState = {
  version: 2;
  orderId: string;
  entity: string;
  order: SalesOrder;
  orderRevision: number;
  fulfilmentRevision: number;
  received: number;
  applied: number;
  remaining: number;
  resolved: number;
  refundDue: number;
  refunded: number;
  converted: number;
  transferIn: number;
  transferOut: number;
  funding: AdvanceManagementFunding[];
  payables: AdvanceManagementPayable[];
  events: AdvanceManagementEvent[];
  next: number | null;
  offset: number;
  snapshot: string;
};
export type AdvanceManagementTarget = {
  id: string;
  reference: string;
  customerId: string;
  customerName: string;
  revision: number;
  fulfilmentRevision: number;
  neededBy: string;
};
export type AdvanceManagementTargets = {
  version: 2;
  orderId: string;
  entity: string;
  customerId: string;
  query: string;
  targets: AdvanceManagementTarget[];
  next: number | null;
  offset: number;
};
export type AdvanceManagementResult = {
  version: 2;
  operation: string;
  orderId: string;
  entity: string;
  action: AdvanceManagementRequest["action"];
  amount: number;
  allocations: {
    sourceAdvanceId: string;
    amount: number;
    resolutionId: string | null;
    paymentId: string | null;
    targetAdvanceId: string | null;
    transferId: string | null;
  }[];
  state: AdvanceManagementState;
};

// PostgreSQL emits canonical lowercase UUIDs. Reject other spellings before
// a command can commit, so strict immutable-intent reconciliation stays exact.
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const object = (v: unknown): v is Record<string, unknown> =>
  Boolean(v && typeof v === "object" && !Array.isArray(v));
const identity = (v: unknown): v is string =>
  typeof v === "string" && uuid.test(v);
const money = (v: unknown): v is number =>
  typeof v === "number" &&
  Number.isFinite(v) &&
  v >= 0 &&
  v <= 9999999999.99 &&
  Math.abs(v * 100 - Math.round(v * 100)) < 1e-5;
const revision = (v: unknown): v is number =>
  Number.isSafeInteger(v) && Number(v) >= 0 && Number(v) <= 2147483647;
const date = (v: unknown): v is string =>
  typeof v === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(v) &&
  Number.isFinite(Date.parse(v)) &&
  new Date(v).toISOString().slice(0, 10) === v;
const text = (v: unknown): v is string =>
  typeof v === "string" && v.length <= 500;
const optionalIdentity = (v: unknown) => v === null || identity(v);
const optionalText = (v: unknown) => v === null || text(v);
export function readAdvanceManagementIntent(
  v: unknown,
): AdvanceManagementIntent {
  if (
    !object(v) ||
    v.version !== 2 ||
    !identity(v.entity) ||
    !identity(v.orderId) ||
    !identity(v.operation) ||
    !object(v.request) ||
    Object.keys(v).some(
      (k) =>
        !["version", "entity", "orderId", "operation", "request"].includes(k),
    )
  )
    throw Error("Review the original advance request.");
  const r = v.request,
    keys = [
      "version",
      "orderRevision",
      "fulfilmentRevision",
      "amount",
      "date",
      "action",
    ];
  if (
    r.version !== 2 ||
    !revision(r.orderRevision) ||
    !revision(r.fulfilmentRevision) ||
    !money(r.amount) ||
    r.amount <= 0 ||
    !date(r.date)
  )
    throw Error("Review the available amount and source revision.");
  if (r.action === "transfer") {
    keys.push("targetOrderId", "targetRevision", "targetFulfilmentRevision");
    if (
      !identity(r.targetOrderId) ||
      r.targetOrderId === v.orderId ||
      !revision(r.targetRevision) ||
      !revision(r.targetFulfilmentRevision)
    )
      throw Error("Choose another eligible order for the same customer.");
  } else if (r.action === "refund_paid" || r.action === "refund_payment") {
    keys.push("method", "reference", "sent");
    if (
      !["Cash", "UPI", "Bank transfer"].includes(String(r.method)) ||
      typeof r.reference !== "string" ||
      !r.reference.trim() ||
      r.reference.length > 200 ||
      r.sent !== true
    )
      throw Error(
        "Record an actual payout with its reference only after money was returned.",
      );
    if (r.action === "refund_payment") {
      keys.push("payableId", "payableRevision");
      if (
        !identity(r.payableId) ||
        !revision(r.payableRevision) ||
        r.payableRevision < 1
      )
        throw Error("Choose the existing refund due.");
    }
  } else if (r.action !== "refund_due")
    throw Error("Advance action not authorised.");
  if (Object.keys(r).some((k) => !keys.includes(k)))
    throw Error("Original advance request contains unsupported fields.");
  return v as AdvanceManagementIntent;
}
export function readAdvanceManagementState(
  v: unknown,
  scope: { entity: string; orderId: string },
  offset = 0,
): AdvanceManagementState {
  const fail = () => {
    throw Error(
      "Original order advance could not be verified. No payment, transfer or available balance is inferred.",
    );
  };
  if (
    !object(v) ||
    v.version !== 2 ||
    v.orderId !== scope.orderId ||
    v.entity !== scope.entity ||
    v.offset !== offset ||
    !revision(v.orderRevision) ||
    !revision(v.fulfilmentRevision) ||
    !text(v.snapshot) ||
    !/^[a-f0-9]{32}$/.test(v.snapshot)
  )
    return fail();
  try {
    validateSalesOrder(v.order as SalesOrder);
  } catch {
    return fail();
  }
  const o = v.order as SalesOrder;
  if (
    o.id !== scope.orderId ||
    o.entity !== scope.entity ||
    o.revision !== v.orderRevision
  )
    return fail();
  if (
    ![
      v.received,
      v.applied,
      v.remaining,
      v.resolved,
      v.refundDue,
      v.refunded,
      v.converted,
      v.transferIn,
      v.transferOut,
    ].every(money) ||
    Math.abs(
      Number(v.received) +
        Number(v.transferIn) -
        Number(v.transferOut) -
        Number(v.applied) -
        Number(v.resolved) -
        Number(v.remaining),
    ) > 0.001 ||
    Math.abs(
      Number(v.resolved) -
        Number(v.refundDue) -
        Number(v.refunded) -
        Number(v.converted),
    ) > 0.001
  )
    return fail();
  if (
    !Array.isArray(v.funding) ||
    v.funding.length > 1000 ||
    !v.funding.every(
      (f) =>
        object(f) &&
        identity(f.id) &&
        ["receipt", "transfer"].includes(String(f.kind)) &&
        money(f.amount) &&
        f.amount > 0 &&
        money(f.remaining) &&
        f.remaining <= f.amount &&
        text(f.method) &&
        text(f.reference) &&
        date(f.date) &&
        identity(f.rootAdvanceId) &&
        identity(f.sourceOrderId) &&
        text(f.sourceOrderReference),
    ) ||
    new Set(v.funding.map((f) => f.id)).size !== v.funding.length
  )
    return fail();
  if (
    !Array.isArray(v.payables) ||
    v.payables.length > 1000 ||
    !v.payables.every(
      (p) =>
        object(p) &&
        identity(p.id) &&
        money(p.amount) &&
        p.amount > 0 &&
        money(p.paid) &&
        money(p.remaining) &&
        Math.abs(p.amount - p.paid - p.remaining) < 0.001 &&
        revision(p.revision) &&
        p.revision >= 1 &&
        date(p.date),
    ) ||
    new Set(v.payables.map((p) => p.id)).size !== v.payables.length
  )
    return fail();
  if (
    !Array.isArray(v.events) ||
    v.events.length > 40 ||
    (v.next !== null && v.next !== offset + 40) ||
    !v.events.every(
      (e) =>
        object(e) &&
        identity(e.id) &&
        [
          "received",
          "applied",
          "refund_due",
          "refund_paid",
          "credit",
          "transfer_in",
          "transfer_out",
        ].includes(String(e.kind)) &&
        money(e.amount) &&
        e.amount > 0 &&
        text(e.recordedAt) &&
        Number.isFinite(Date.parse(e.recordedAt)) &&
        date(e.date) &&
        optionalText(e.method) &&
        optionalText(e.reference) &&
        optionalIdentity(e.sourceOrderId) &&
        optionalText(e.sourceOrderReference) &&
        optionalIdentity(e.targetOrderId) &&
        optionalText(e.targetOrderReference) &&
        optionalIdentity(e.visitId) &&
        revision(e.invoiceOrdinal) &&
        object(e.quantities) &&
        Object.entries(e.quantities).every(
          ([unit, n]) =>
            Boolean(unit.trim()) &&
            typeof n === "number" &&
            Number.isFinite(n) &&
            n > 0,
        ) &&
        typeof e.ready === "number" &&
        e.ready >= 0 &&
        typeof e.custom === "number" &&
        e.custom >= 0 &&
        (e.remainingAfter === null || money(e.remainingAfter)) &&
        optionalIdentity(e.payableId) &&
        (e.payableRemaining === null || money(e.payableRemaining)),
    ) ||
    new Set(v.events.map((e) => `${e.kind}:${e.id}`)).size !== v.events.length
  )
    return fail();
  const cents = (n: number) => Math.round(n * 100);
  if (
    v.funding.reduce((sum, f) => sum + cents(f.remaining), 0) !==
      cents(Number(v.remaining)) ||
    v.funding
      .filter((f) => f.kind === "receipt")
      .reduce((sum, f) => sum + cents(f.amount), 0) !==
      cents(Number(v.received)) ||
    v.funding
      .filter((f) => f.kind === "transfer")
      .reduce((sum, f) => sum + cents(f.amount), 0) !==
      cents(Number(v.transferIn)) ||
    v.payables.reduce((sum, p) => sum + cents(p.remaining), 0) !==
      cents(Number(v.refundDue)) ||
    v.payables.reduce((sum, p) => sum + cents(p.paid), 0) !==
      cents(Number(v.refunded))
  )
    return fail();
  for (const e of v.events) {
    if (e.kind === "applied") {
      if (
        !identity(e.visitId) ||
        !text(e.reference) ||
        !e.reference.trim() ||
        Number(e.invoiceOrdinal) < 1 ||
        Math.abs(
          Object.values(e.quantities as Record<string, number>).reduce(
            (sum, n) => sum + n,
            0,
          ) -
            Number(e.ready) -
            Number(e.custom),
        ) > 0.001
      )
        return fail();
    } else if (
      e.visitId !== null ||
      e.invoiceOrdinal !== 0 ||
      Object.keys(e.quantities).length ||
      e.ready !== 0 ||
      e.custom !== 0
    )
      return fail();
    if (
      e.kind === "received" &&
      (e.sourceOrderId !== scope.orderId ||
        !["Cash", "UPI", "Bank transfer", "Card"].includes(String(e.method)) ||
        e.targetOrderId !== null)
    )
      return fail();
    if (
      ["transfer_in", "transfer_out"].includes(e.kind) &&
      (!identity(e.sourceOrderId) ||
        !identity(e.targetOrderId) ||
        e.sourceOrderId === e.targetOrderId ||
        !text(e.sourceOrderReference) ||
        !e.sourceOrderReference.trim() ||
        !text(e.targetOrderReference) ||
        !e.targetOrderReference.trim() ||
        (e.kind === "transfer_in"
          ? e.targetOrderId !== scope.orderId
          : e.sourceOrderId !== scope.orderId))
    )
      return fail();
    if (
      e.kind === "refund_due" &&
      (!identity(e.payableId) || !money(e.payableRemaining))
    )
      return fail();
  }
  return v as AdvanceManagementState;
}
export function readAdvanceManagementTargets(
  v: unknown,
  scope: { entity: string; orderId: string; customerId: string },
  query = "",
  offset = 0,
): AdvanceManagementTargets {
  if (
    !object(v) ||
    v.version !== 2 ||
    v.entity !== scope.entity ||
    v.orderId !== scope.orderId ||
    v.customerId !== scope.customerId ||
    v.query !== query ||
    v.offset !== offset ||
    !Array.isArray(v.targets) ||
    v.targets.length > 30 ||
    (v.next !== null && v.next !== offset + 30) ||
    !v.targets.every(
      (t) =>
        object(t) &&
        identity(t.id) &&
        t.id !== scope.orderId &&
        text(t.reference) &&
        Boolean(t.reference.trim()) &&
        t.customerId === scope.customerId &&
        text(t.customerName) &&
        revision(t.revision) &&
        revision(t.fulfilmentRevision) &&
        text(t.neededBy),
    ) ||
    new Set(v.targets.map((t) => t.id)).size !== v.targets.length
  )
    throw Error(
      "Eligible orders could not be verified for the original customer.",
    );
  return v as AdvanceManagementTargets;
}
export function readAdvanceManagementResult(
  v: unknown,
  intent: AdvanceManagementIntent,
): AdvanceManagementResult {
  if (
    !object(v) ||
    v.version !== 2 ||
    v.operation !== intent.operation ||
    v.orderId !== intent.orderId ||
    v.entity !== intent.entity ||
    v.action !== intent.request.action ||
    v.amount !== intent.request.amount ||
    !Array.isArray(v.allocations) ||
    v.allocations.length < 1 ||
    v.allocations.length > 1000 ||
    !v.allocations.every(
      (a) =>
        object(a) &&
        identity(a.sourceAdvanceId) &&
        money(a.amount) &&
        a.amount > 0 &&
        optionalIdentity(a.resolutionId) &&
        optionalIdentity(a.paymentId) &&
        optionalIdentity(a.targetAdvanceId) &&
        optionalIdentity(a.transferId),
    ) ||
    Math.round(
      v.allocations.reduce((sum, a) => sum + Math.round(a.amount * 100), 0),
    ) !== Math.round(intent.request.amount * 100)
  )
    throw Error(
      "The original advance result could not be reconciled. Keep the unchanged operation.",
    );
  const state = readAdvanceManagementState(v.state, intent);
  const sourceIds = new Set(state.funding.map((funding) => funding.id));
  if (
    state.fulfilmentRevision <= intent.request.fulfilmentRevision ||
    !v.allocations.every((allocation) =>
      sourceIds.has(allocation.sourceAdvanceId),
    )
  )
    throw Error(
      "The original advance result has not proved its reviewed funding was committed. Keep the unchanged operation.",
    );
  if (
    !v.allocations.every((a) =>
      intent.request.action === "transfer"
        ? identity(a.transferId) &&
          identity(a.targetAdvanceId) &&
          a.resolutionId === null &&
          a.paymentId === null
        : identity(a.resolutionId) &&
          a.transferId === null &&
          a.targetAdvanceId === null &&
          (intent.request.action === "refund_due"
            ? a.paymentId === null
            : identity(a.paymentId)),
    )
  )
    throw Error(
      "Original advance allocation action does not match its reviewed source.",
    );
  return v as AdvanceManagementResult;
}

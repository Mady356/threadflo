/** Order-advance liability aftercare; not an invoice, return or new receipt. */
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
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
const stamp = (v: unknown): v is string =>
  typeof v === "string" && Number.isFinite(Date.parse(v));
export const advanceRefundMethods = [
  "Cash",
  "UPI",
  "Bank transfer",
  "Card",
] as const;
export type AdvanceRefundPayment = {
  method: (typeof advanceRefundMethods)[number];
  amount: number;
  reference: string;
};
type AdvanceRequestBase = {
  version: 1;
  advanceId: string;
  orderRevision: number;
  fulfilmentRevision: number;
  date: string;
};
export type AdvanceAftercareRequest = AdvanceRequestBase &
  (
    | { action: "refund_due" | "credit"; amount: number; reason: string }
    | {
        action: "refund_payment";
        resolutionId: string;
        revision: number;
        sent: true;
        payments: AdvanceRefundPayment[];
      }
  );
export type AdvanceAftercareIntent = {
  version: 1;
  entity: string;
  orderId: string;
  operation: string;
  request: AdvanceAftercareRequest;
};
export function validAdvancePayments(
  value: unknown,
): value is AdvanceRefundPayment[] {
  return (
    Array.isArray(value) &&
    value.length >= 1 &&
    value.length <= 4 &&
    value.every(
      (p) =>
        object(p) &&
        Object.keys(p).every((k) =>
          ["method", "amount", "reference"].includes(k),
        ) &&
        advanceRefundMethods.includes(
          p.method as AdvanceRefundPayment["method"],
        ) &&
        money(p.amount) &&
        p.amount > 0 &&
        typeof p.reference === "string" &&
        p.reference.length <= 200,
    )
  );
}
export function readAdvanceAftercareIntent(
  value: unknown,
): AdvanceAftercareIntent {
  if (
    !object(value) ||
    value.version !== 1 ||
    !identity(value.entity) ||
    !identity(value.orderId) ||
    !identity(value.operation) ||
    !object(value.request) ||
    Object.keys(value).some(
      (k) =>
        !["version", "entity", "orderId", "operation", "request"].includes(k),
    )
  )
    throw Error("Review the original order advance request.");
  const r = value.request,
    base = [
      "version",
      "advanceId",
      "orderRevision",
      "fulfilmentRevision",
      "date",
      "action",
    ];
  if (
    r.version !== 1 ||
    !identity(r.advanceId) ||
    !revision(r.orderRevision) ||
    !revision(r.fulfilmentRevision) ||
    !date(r.date)
  )
    throw Error("Review the original advance source and accounting date.");
  if (r.action === "refund_due" || r.action === "credit") {
    if (
      Object.keys(r).some((k) => ![...base, "amount", "reason"].includes(k)) ||
      !money(r.amount) ||
      r.amount <= 0 ||
      typeof r.reason !== "string" ||
      !r.reason.trim() ||
      r.reason.trim().length > 500
    )
      throw Error("Review the advance amount and agreed treatment.");
  } else if (r.action === "refund_payment") {
    if (
      Object.keys(r).some(
        (k) =>
          ![...base, "resolutionId", "revision", "sent", "payments"].includes(
            k,
          ),
      ) ||
      !identity(r.resolutionId) ||
      !revision(r.revision) ||
      r.revision < 1 ||
      r.sent !== true ||
      !validAdvancePayments(r.payments)
    )
      throw Error(
        "Record only an actual payment sent against the original refund payable.",
      );
  } else throw Error("This advance treatment is not authorised.");
  return value as AdvanceAftercareIntent;
}
export type AdvanceAftercareState = {
  version: 1;
  orderId: string;
  entity: string;
  customerId: string;
  orderRevision: number;
  fulfilmentRevision: number;
  received: number;
  applied: number;
  remaining: number;
  refundDue: number;
  refunded: number;
  converted: number;
  fundingVersion?: 1;
  transferIn?: number;
  transferOut?: number;
  advances: {
    id: string;
    amount: number;
    remaining: number;
    method: string;
    reference: string;
    date: string;
  }[];
  resolutions: {
    id: string;
    advance_id: string;
    order_id: string;
    business_id: string;
    business_group_id: string;
    company_entity_id: string;
    customer_id: string;
    kind: "refund_due" | "credit";
    amount: number;
    accounting_date: string;
    reason: string;
    reference: string | null;
    source_snapshot: {
      order: string;
      orderRevision: number;
      customerId: string;
      customer: string | null;
      advance: {
        id: string;
        amount: number;
        method: string;
        reference: string;
        date: string;
        receivedAt: string;
      };
    };
    created_by: string;
    created_at: string;
    paid: number;
    revision: number;
    creditRemaining: number | null;
  }[];
  payments: {
    id: string;
    resolution_id: string;
    amount: number;
    accounting_date: string;
    reference: string;
    methods: AdvanceRefundPayment[];
    created_by: string;
    created_at: string;
  }[];
  offset: number;
};
export function readAdvanceAftercareState(
  value: unknown,
  scope: { entity: string; orderId: string },
  offset = 0,
): AdvanceAftercareState {
  const fail = () => {
    throw Error(
      "Original advance liabilities could not be verified. No payment, credit or source balance is inferred.",
    );
  };
  if (
    !object(value) ||
    value.version !== 1 ||
    value.orderId !== scope.orderId ||
    value.entity !== scope.entity ||
    !identity(value.customerId) ||
    !revision(value.orderRevision) ||
    !revision(value.fulfilmentRevision) ||
    value.offset !== offset
  )
    return fail();
  const totals = [
    value.received,
    value.applied,
    value.remaining,
    value.refundDue,
    value.refunded,
    value.converted,
  ];
  if (
    !totals.every(money) ||
    Math.abs(
      Number(value.received) +
        (value.fundingVersion === 1
          ? Number(value.transferIn) - Number(value.transferOut)
          : 0) -
        Number(value.applied) -
        Number(value.remaining) -
        Number(value.refundDue) -
        Number(value.refunded) -
        Number(value.converted),
    ) > 0.001
  )
    return fail();
  if (
    value.fundingVersion !== undefined &&
    (value.fundingVersion !== 1 ||
      !money(value.transferIn) ||
      !money(value.transferOut))
  )
    return fail();
  if (
    !Array.isArray(value.advances) ||
    !value.advances.every(
      (a) =>
        object(a) &&
        identity(a.id) &&
        money(a.amount) &&
        a.amount > 0 &&
        money(a.remaining) &&
        a.remaining <= a.amount &&
        advanceRefundMethods.includes(
          a.method as AdvanceRefundPayment["method"],
        ) &&
        typeof a.reference === "string" &&
        a.reference.length <= 200 &&
        date(a.date),
    ) ||
    new Set(value.advances.map((a) => a.id)).size !== value.advances.length
  )
    return fail();
  const advances = new Set(value.advances.map((a) => a.id));
  if (
    !Array.isArray(value.resolutions) ||
    value.resolutions.length > 31 ||
    !value.resolutions.every(
      (r) =>
        object(r) &&
        identity(r.id) &&
        advances.has(r.advance_id) &&
        r.order_id === scope.orderId &&
        r.company_entity_id === scope.entity &&
        r.customer_id === value.customerId &&
        identity(r.business_id) &&
        identity(r.business_group_id) &&
        identity(r.created_by) &&
        ["refund_due", "credit"].includes(String(r.kind)) &&
        money(r.amount) &&
        r.amount > 0 &&
        money(r.paid) &&
        r.paid <= r.amount &&
        revision(r.revision) &&
        r.revision >= 1 &&
        date(r.accounting_date) &&
        stamp(r.created_at) &&
        typeof r.reason === "string" &&
        Boolean(r.reason.trim()) &&
        r.reason.length <= 500 &&
        (r.kind === "credit"
          ? r.paid === 0 &&
            money(r.creditRemaining) &&
            r.creditRemaining <= r.amount &&
            typeof r.reference === "string" &&
            /^SC\/\d{4}\/\d{6,}$/.test(r.reference)
          : r.reference === null && r.creditRemaining === null),
    ) ||
    new Set(value.resolutions.map((r) => r.id)).size !==
      value.resolutions.length
  )
    return fail();
  for (const row of value.resolutions) {
    const r = row as Record<string, unknown>,
      s = r.source_snapshot;
    if (
      !object(s) ||
      typeof s.order !== "string" ||
      !s.order.trim() ||
      s.order.length > 200 ||
      !revision(s.orderRevision) ||
      s.customerId !== value.customerId ||
      (s.customer !== null &&
        (typeof s.customer !== "string" || s.customer.length > 500)) ||
      !object(s.advance) ||
      s.advance.id !== r.advance_id ||
      !money(s.advance.amount) ||
      s.advance.amount < Number(r.amount) ||
      !advanceRefundMethods.includes(
        s.advance.method as AdvanceRefundPayment["method"],
      ) ||
      typeof s.advance.reference !== "string" ||
      s.advance.reference.length > 200 ||
      !date(s.advance.date) ||
      !stamp(s.advance.receivedAt)
    )
      return fail();
  }
  if (
    !Array.isArray(value.payments) ||
    value.payments.length > 31 ||
    !value.payments.every(
      (p) =>
        object(p) &&
        identity(p.id) &&
        identity(p.resolution_id) &&
        money(p.amount) &&
        p.amount > 0 &&
        date(p.accounting_date) &&
        typeof p.reference === "string" &&
        /^RF\/\d{4}\/\d{6,}$/.test(p.reference) &&
        validAdvancePayments(p.methods) &&
        Math.abs(p.methods.reduce((sum, m) => sum + m.amount, 0) - p.amount) <
          0.001 &&
        identity(p.created_by) &&
        stamp(p.created_at),
    ) ||
    new Set(value.payments.map((p) => p.id)).size !== value.payments.length
  )
    return fail();
  return value as AdvanceAftercareState;
}
export type AdvanceAftercareResult = {
  version: 1;
  operation: string;
  orderId: string;
  entity: string;
  advanceId: string;
  action: AdvanceAftercareRequest["action"];
  amount: number;
  reference: string | null;
  state: AdvanceAftercareState;
};
export function readAdvanceAftercareResult(
  value: unknown,
  intent: AdvanceAftercareIntent,
): AdvanceAftercareResult {
  if (
    !object(value) ||
    value.version !== 1 ||
    value.operation !== intent.operation ||
    value.orderId !== intent.orderId ||
    value.entity !== intent.entity ||
    value.advanceId !== intent.request.advanceId ||
    value.action !== intent.request.action ||
    !money(value.amount) ||
    value.amount <= 0
  )
    throw Error(
      "The original advance operation could not be reconciled. Keep its unchanged request.",
    );
  const expected =
    intent.request.action === "refund_payment"
      ? intent.request.payments.reduce(
          (sum, p) => sum + Math.round(p.amount * 100),
          0,
        ) / 100
      : intent.request.amount;
  if (
    value.amount !== expected ||
    (intent.request.action === "refund_due"
      ? value.reference !== null
      : typeof value.reference !== "string" ||
        !(
          intent.request.action === "credit"
            ? /^SC\/\d{4}\/\d{6,}$/
            : /^RF\/\d{4}\/\d{6,}$/
        ).test(value.reference))
  )
    throw Error("Original advance operation source mismatch.");
  readAdvanceAftercareState(value.state, intent);
  return value as AdvanceAftercareResult;
}

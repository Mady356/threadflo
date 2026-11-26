/** Read-only, source-faithful Store Credit display contracts. A credit's
 * availability is never a receipt, invoice discount or invented SC number. */
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const object = (value: unknown): value is Record<string, unknown> =>
  Boolean(value && typeof value === "object" && !Array.isArray(value));
const text = (value: unknown, max = 500): value is string =>
  typeof value === "string" && value.length <= max;
const optionalText = (value: unknown, max = 500): value is string | null =>
  value === null || text(value, max);
const identity = (value: unknown): value is string =>
  typeof value === "string" && uuid.test(value);
const money = (value: unknown): value is number =>
  typeof value === "number" &&
  Number.isFinite(value) &&
  value >= 0 &&
  Number.isSafeInteger(Math.round(value * 100)) &&
  Math.abs(value * 100 - Math.round(value * 100)) < 1e-5;
const timestamp = (value: unknown): value is string =>
  text(value, 100) && Number.isFinite(Date.parse(value));
const kind = (value: unknown): value is "return" | "adjustment" | "advance" =>
  value === "return" || value === "adjustment" || value === "advance";
const pageNext = (value: unknown, offset: number): value is number | null =>
  value === null || (Number.isSafeInteger(value) && Number(value) > offset);

export type CreditGrant = {
  id: string;
  kind: "return" | "adjustment" | "advance";
  remaining: number;
  source_id: string;
  reference: string | null;
  created_at: string;
  documentReference?: string | null;
  returnReference?: string | null;
  documentEvent?: string | null;
};
export type StoreCreditItem = {
  name: string | null;
  code: string | null;
  colour: string;
  size: string;
  quantity: number;
  unit: string | null;
};
export type StoreCreditDocument = {
  event_id: string;
  customer_id: string;
  reference: string;
  accounting_date: string;
  amount: number;
  remaining: number;
  snapshot: {
    invoice: string | null;
    order?: string;
    advance?: {
      id: string;
      amount: number;
      method: string;
      reference: string;
      date: string;
      receivedAt: string;
    };
    returnReference: string | null;
    customer: string | null;
    lines: StoreCreditItem[];
    grants: {
      id: string;
      kind: "return" | "adjustment" | "advance";
      amount: number;
    }[];
  };
  created_at: string;
} & (
  | { source_kind: "return" | "adjustment"; visit_id: string; order_id?: never }
  | { source_kind: "advance"; visit_id: null; order_id: string }
);
export type StoreCreditAllocation = {
  event_id: string;
  grant_id: string;
  document_event_id: string;
  reference: string;
  source_visit_id: string | null;
  source_order_id?: string;
  target_visit_id: string;
  target_invoice: string | null;
  amount: number;
  date: string;
  created_at: string;
  items: StoreCreditItem[];
};
export type StoreCreditHistory = {
  version: 1;
  documentVersion: 1;
  entity: string;
  customer: string;
  visit: string | null;
  available: number;
  documents: StoreCreditDocument[];
  allocations: StoreCreditAllocation[];
  next: number | null;
};
export type StoreCreditScope = {
  entity: string;
  customer: string;
  visit?: string | null;
};

function validItem(value: unknown): value is StoreCreditItem {
  return (
    object(value) &&
    ["name", "code", "unit"].every((key) => optionalText(value[key])) &&
    text(value.colour) &&
    text(value.size) &&
    typeof value.quantity === "number" &&
    Number.isFinite(value.quantity) &&
    value.quantity > 0 &&
    value.quantity <= 1e9
  );
}
function validItems(value: unknown): value is StoreCreditItem[] {
  return Array.isArray(value) && value.length <= 1000 && value.every(validItem);
}
function validDocument(
  value: unknown,
  customer: string,
): value is StoreCreditDocument {
  if (!object(value) || !object(value.snapshot)) return false;
  const s = value.snapshot;
  return (
    identity(value.event_id) &&
    (value.source_kind === "advance"
      ? value.visit_id === null &&
        identity(value.order_id) &&
        text(s.order, 200) &&
        Boolean(s.order.trim()) &&
        s.invoice === null &&
        s.returnReference === null &&
        Array.isArray(s.lines) &&
        s.lines.length === 0 &&
        object(s.advance) &&
        identity(s.advance.id) &&
        money(s.advance.amount) &&
        s.advance.amount >= Number(value.amount) &&
        ["Cash", "UPI", "Bank transfer", "Card"].includes(
          String(s.advance.method),
        ) &&
        text(s.advance.reference, 200) &&
        text(s.advance.date, 10) &&
        /^\d{4}-\d{2}-\d{2}$/.test(s.advance.date) &&
        timestamp(s.advance.receivedAt)
      : identity(value.visit_id) && value.order_id === undefined) &&
    value.customer_id === customer &&
    text(value.reference, 200) &&
    Boolean(value.reference.trim()) &&
    text(value.accounting_date, 10) &&
    /^\d{4}-\d{2}-\d{2}$/.test(value.accounting_date) &&
    money(value.amount) &&
    value.amount > 0 &&
    money(value.remaining) &&
    value.remaining <= value.amount &&
    kind(value.source_kind) &&
    timestamp(value.created_at) &&
    optionalText(s.invoice, 200) &&
    optionalText(s.returnReference, 200) &&
    optionalText(s.customer) &&
    validItems(s.lines) &&
    Array.isArray(s.grants) &&
    s.grants.length > 0 &&
    s.grants.length <= 1000 &&
    s.grants.every(
      (g) =>
        object(g) &&
        identity(g.id) &&
        kind(g.kind) &&
        money(g.amount) &&
        g.amount > 0,
    ) &&
    new Set(s.grants.map((g) => g.id)).size === s.grants.length &&
    s.grants.every((g) => g.kind === value.source_kind) &&
    s.grants.reduce((sum, g) => sum + Math.round(g.amount * 100), 0) ===
      Math.round(value.amount * 100)
  );
}
function validAllocation(value: unknown): value is StoreCreditAllocation {
  return (
    object(value) &&
    identity(value.event_id) &&
    identity(value.grant_id) &&
    identity(value.document_event_id) &&
    text(value.reference, 200) &&
    Boolean(value.reference.trim()) &&
    (value.source_visit_id === null
      ? identity(value.source_order_id)
      : identity(value.source_visit_id) &&
        value.source_order_id === undefined) &&
    identity(value.target_visit_id) &&
    optionalText(value.target_invoice, 200) &&
    money(value.amount) &&
    value.amount > 0 &&
    text(value.date, 10) &&
    /^\d{4}-\d{2}-\d{2}$/.test(value.date) &&
    timestamp(value.created_at) &&
    validItems(value.items)
  );
}
export function readStoreCreditHistory(
  value: unknown,
  scope: StoreCreditScope,
  offset = 0,
): StoreCreditHistory {
  if (
    !identity(scope.entity) ||
    !identity(scope.customer) ||
    (scope.visit != null && !identity(scope.visit)) ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    !object(value) ||
    value.version !== 1 ||
    value.documentVersion !== 1 ||
    value.entity !== scope.entity ||
    value.customer !== scope.customer ||
    value.visit !== (scope.visit || null) ||
    !money(value.available) ||
    !Array.isArray(value.documents) ||
    value.documents.length > 30 ||
    !value.documents.every(
      (d) =>
        validDocument(d, scope.customer) &&
        (!scope.visit || d.visit_id === scope.visit),
    ) ||
    new Set(value.documents.map((d) => d.event_id)).size !==
      value.documents.length ||
    !Array.isArray(value.allocations) ||
    value.allocations.length > 30 ||
    !value.allocations.every(validAllocation) ||
    new Set(value.allocations.map((a) => `${a.event_id}:${a.grant_id}`))
      .size !== value.allocations.length ||
    (scope.visit &&
      !value.allocations.every(
        (a) =>
          a.source_visit_id === scope.visit ||
          a.target_visit_id === scope.visit,
      )) ||
    !pageNext(value.next, offset)
  )
    throw Error(
      "Store credit history could not be verified. No source, balance or document number is inferred.",
    );
  return value as StoreCreditHistory;
}
export function appendStoreCreditHistory(
  previous: StoreCreditHistory,
  page: StoreCreditHistory,
): StoreCreditHistory {
  if (
    previous.entity !== page.entity ||
    previous.customer !== page.customer ||
    previous.visit !== page.visit ||
    previous.next === null
  )
    throw Error(
      "The customer credit scope changed. Reload its original account.",
    );
  const documents = new Map(previous.documents.map((d) => [d.event_id, d]));
  const allocations = new Map(
    previous.allocations.map((a) => [`${a.event_id}:${a.grant_id}`, a]),
  );
  for (const d of page.documents) documents.set(d.event_id, d);
  for (const a of page.allocations)
    allocations.set(`${a.event_id}:${a.grant_id}`, a);
  return {
    ...page,
    documents: [...documents.values()],
    allocations: [...allocations.values()],
  };
}
export async function loadStoreCreditHistory(
  scope: StoreCreditScope,
  offset = 0,
  signal?: AbortSignal,
): Promise<StoreCreditHistory> {
  const params = new URLSearchParams({
    entity: scope.entity,
    customer: scope.customer,
    offset: String(offset),
  });
  if (scope.visit) params.set("visit", scope.visit);
  const response = await fetch(`/api/sales/credit-history?${params}`, {
    cache: "no-store",
    signal,
  });
  const body: unknown = await response.json();
  if (!response.ok)
    throw Error(
      "Store credit history is unavailable. No money or credit has changed.",
    );
  return readStoreCreditHistory(body, scope, offset);
}
export function readCreditGrants(value: unknown): CreditGrant[] {
  if (
    !object(value) ||
    value.version !== 1 ||
    !Array.isArray(value.credits) ||
    value.credits.length > 1000 ||
    !value.credits.every(
      (c) =>
        object(c) &&
        identity(c.id) &&
        kind(c.kind) &&
        money(c.remaining) &&
        c.remaining > 0 &&
        identity(c.source_id) &&
        optionalText(c.reference, 200) &&
        timestamp(c.created_at) &&
        (c.documentReference === undefined ||
          optionalText(c.documentReference, 200)) &&
        (c.returnReference === undefined ||
          optionalText(c.returnReference, 200)) &&
        (c.documentEvent === undefined ||
          c.documentEvent === null ||
          identity(c.documentEvent)),
    ) ||
    new Set(value.credits.map((c) => `${c.kind}:${c.id}`)).size !==
      value.credits.length
  )
    throw Error(
      "Customer credit could not be verified. No credit has been applied.",
    );
  return value.credits as CreditGrant[];
}
export const creditSourceLabel = (credit: CreditGrant) =>
  credit.documentReference?.trim() ||
  credit.reference?.trim() ||
  "Recorded credit source";
/** Draft allocation only. In particular, choosing credit never alters a
 * recorded Cash/UPI/Bank tender or creates another receipt. */
export function selectStoreCredit(
  grants: CreditGrant[],
  requested: number,
  total: number,
) {
  const available = grants.reduce(
    (sum, grant) => sum + Math.round(grant.remaining * 100),
    0,
  );
  if (
    !money(requested) ||
    !money(total) ||
    !Number.isSafeInteger(available) ||
    Math.round(requested * 100) > Math.min(available, Math.round(total * 100))
  )
    throw Error(
      "Review the available credit and invoice amount. No credit has been applied.",
    );
  let remaining = Math.round(requested * 100);
  const selected: {
    id: string;
    kind: "return" | "adjustment" | "advance";
    amount: number;
  }[] = [];
  for (const grant of grants) {
    const amount = Math.min(remaining, Math.round(grant.remaining * 100));
    if (amount > 0)
      selected.push({ id: grant.id, kind: grant.kind, amount: amount / 100 });
    remaining -= amount;
  }
  return selected;
}
export function storeCreditItemLabel(item: StoreCreditItem) {
  return [
    item.name || item.code || "Recorded item",
    [item.colour, item.size].filter(Boolean).join(" / "),
  ]
    .filter(Boolean)
    .join(" · ");
}
/** Several exact grants from one genuine SC can be consumed by the same SI
 * command. Present that one source-document allocation once without merging
 * different commands/documents or changing any grant's actual balance. */
export function storeCreditAllocationActivity(rows: StoreCreditAllocation[]) {
  const grouped = new Map<string, StoreCreditAllocation>();
  for (const row of rows) {
    const key = JSON.stringify([
      row.event_id,
      row.document_event_id,
      row.target_visit_id,
      row.target_invoice,
      row.reference,
      row.date,
      row.items,
    ]);
    const previous = grouped.get(key);
    grouped.set(
      key,
      previous
        ? {
            ...previous,
            amount:
              (Math.round(previous.amount * 100) +
                Math.round(row.amount * 100)) /
              100,
          }
        : row,
    );
  }
  return [...grouped.values()];
}
/** SC14's collapsed settlement is permitted only when genuine allocation
 * documents exactly reconcile to the immutable SI's actual credit receipt.
 * Legacy, partial, mixed-application or returned/corrected invoices keep the
 * existing explicit ledger rows instead of concealing an unknown basis. */
export function verifiedStoreCreditSettlement(
  record: import("./sales-visit").VisitRecord,
  history: StoreCreditHistory | null,
) {
  const h = record.document.document.h;
  if (
    !history ||
    history.visit !== record.id ||
    history.entity !== h.company_entity_id ||
    history.customer !== (record.customer_id || h.party) ||
    history.next !== null ||
    record.returned > 0 ||
    record.adjusted ||
    record.amountCorrections?.length ||
    record.document.exchange ||
    h.apply_return_credit ||
    String(h.sale_type).toLowerCase() !== "retail"
  )
    return null;
  const actual = record.receipts || [],
    credits = actual.filter((r) => r.mode === "Return credit"),
    received = actual.filter((r) =>
      ["UPI", "Cash", "Card", "Bank transfer"].includes(r.mode),
    );
  if (
    actual.length !== credits.length + received.length ||
    !credits.length ||
    received.length > 1 ||
    actual.some((r) => !money(Number(r.amount)))
  )
    return null;
  const credited = credits.reduce(
      (sum, r) => sum + Math.round(Number(r.amount) * 100),
      0,
    ),
    allocations = history.allocations.filter(
      (a) => a.target_visit_id === record.id,
    ),
    allocated = allocations.reduce(
      (sum, a) => sum + Math.round(a.amount * 100),
      0,
    ),
    paid = received.reduce(
      (sum, r) => sum + Math.round(Number(r.amount) * 100),
      0,
    );
  if (
    !credited ||
    allocated !== credited ||
    !allocations.length ||
    credited + paid !== Math.round(record.total * 100)
  )
    return null;
  return {
    credit: credited / 100,
    received: paid / 100,
    total: (credited + paid) / 100,
    mode:
      received[0]?.mode === "Bank transfer" ? "Bank" : received[0]?.mode || "",
  };
}

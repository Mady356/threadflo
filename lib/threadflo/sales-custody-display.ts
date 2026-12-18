import { businessDateOf } from "./business-calendar";
import type { VisitRecord } from "./sales-visit";
import { invoicePaymentStatus } from "./sales-invoice-display";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const stages = new Set(["received", "with_karigar", "ready", "handed_over"]);
const actions = new Set(["intake", "issue", "receive", "handover"]);
const object = (value: unknown): value is Record<string, unknown> =>
  Boolean(value && typeof value === "object" && !Array.isArray(value));
const id = (value: unknown): value is string =>
  typeof value === "string" && uuid.test(value);
const money = (value: unknown): value is number =>
  typeof value === "number" &&
  Number.isFinite(value) &&
  value >= 0 &&
  Math.abs(Math.round(value * 100) - value * 100) < 1e-5;

/** An unfinished intake may contain empty fields, but not malformed values.
 * A damaged cache must be retained, never rewritten as an empty new request. */
export function customerCustodyDraft(value: unknown, legacyLineId: string) {
  if (
    !object(value) ||
    !id(value.id) ||
    !object(value.customer) ||
    ![value.customer.id, value.location].every((v) => v === "" || id(v)) ||
    ![
      value.customer.name,
      value.customer.phone,
      value.garment,
      value.instructions,
      value.quote,
    ].every((v) => typeof v === "string") ||
    (value.serviceLineId !== undefined && !id(value.serviceLineId)) ||
    (value.referenceAssets !== undefined &&
      (!Array.isArray(value.referenceAssets) ||
        !value.referenceAssets.every(id)))
  )
    throw Error(
      "The saved garment intake is damaged. Keep its original data and resolve recovery before submitting.",
    );
  return {
    id: value.id,
    serviceLineId: (value.serviceLineId as string) || legacyLineId,
    referenceAssets: (value.referenceAssets || []) as string[],
    customer: {
      id: value.customer.id as string,
      name: value.customer.name as string,
      phone: value.customer.phone as string,
    },
    garment: value.garment as string,
    instructions: value.instructions as string,
    quote: value.quote as string,
    location: value.location as string,
  };
}

export type CustomerCustodyRecord = {
  version: 1;
  custody: {
    id: string;
    business_id: string;
    company_entity_id: string;
    order_id: string;
    service_line_id: string;
    customer_id: string;
    location_id: string;
    garment: string;
    instructions: string;
    quote: number;
    stage: "received" | "with_karigar" | "ready" | "handed_over";
    revision: number;
  };
  customer: { id: string; name: string; phone: string };
  reference: string;
  events: {
    id: string;
    action: string;
    at: string;
    issueReference?: string;
    issueReceiptId?: string;
  }[];
  invoice: { visitId: string; reference: string } | null;
  referenceAssets?: string[];
  issueReceipt?: {
    id: string;
    reference: string;
    sourceType: "customer_custody";
    createdAt: string;
    snapshot: Record<string, unknown>;
  } | null;
};
export type CustomerCustodyIntent = {
  entity: string;
  id: string;
  operation: string;
  request: Record<string, unknown>;
};

/** Saved custody is customer property, never a product/master projection. */
export function customerCustodyRecord(
  value: unknown,
  scope: { business: string; entity: string; id: string },
): CustomerCustodyRecord {
  if (
    !object(value) ||
    value.version !== 1 ||
    !object(value.custody) ||
    !object(value.customer) ||
    !Array.isArray(value.events)
  )
    throw Error(
      "The original customer garment record is unavailable. Nothing changed.",
    );
  const c = value.custody,
    customer = value.customer;
  if (
    c.id !== scope.id ||
    c.business_id !== scope.business ||
    c.company_entity_id !== scope.entity ||
    !id(c.order_id) ||
    !id(c.service_line_id) ||
    !id(c.location_id) ||
    !id(c.customer_id) ||
    customer.id !== c.customer_id ||
    typeof customer.name !== "string" ||
    typeof customer.phone !== "string" ||
    typeof c.garment !== "string" ||
    !c.garment.trim() ||
    typeof c.instructions !== "string" ||
    !c.instructions.trim() ||
    !(
      (typeof c.quote === "number" ||
        (typeof c.quote === "string" && /^\d+(?:\.\d{1,2})?$/.test(c.quote))) &&
      money(Number(c.quote))
    ) ||
    !Number.isSafeInteger(c.revision) ||
    Number(c.revision) < 1 ||
    !stages.has(String(c.stage)) ||
    typeof value.reference !== "string" ||
    !value.reference.trim() ||
    value.events.some(
      (event) =>
        !object(event) ||
        !id(event.id) ||
        !actions.has(String(event.action)) ||
        typeof event.at !== "string" ||
        !Number.isFinite(Date.parse(event.at)),
    ) ||
    new Set(value.events.map((event) => event.id)).size !==
      value.events.length ||
    (value.invoice !== null &&
      (!object(value.invoice) ||
        !id(value.invoice.visitId) ||
        typeof value.invoice.reference !== "string" ||
        !value.invoice.reference.trim())) ||
    (value.referenceAssets !== undefined &&
      (!Array.isArray(value.referenceAssets) ||
        value.referenceAssets.some((asset) => !id(asset))))
  )
    throw Error(
      "The saved garment does not match this store or source. Nothing changed.",
    );
  if (value.issueReceipt !== undefined && value.issueReceipt !== null) {
    const r = value.issueReceipt;
    if (
      !object(r) ||
      !id(r.id) ||
      r.sourceType !== "customer_custody" ||
      r.reference !==
        `JI/${r.id.replaceAll("-", "").slice(0, 16).toUpperCase()}` ||
      typeof r.createdAt !== "string" ||
      !Number.isFinite(Date.parse(r.createdAt)) ||
      !object(r.snapshot) ||
      r.snapshot.version !== 1 ||
      r.snapshot.sourceType !== "customer_custody" ||
      r.snapshot.ownership !== "customer" ||
      r.snapshot.eventId !== r.id ||
      r.snapshot.custodyId !== c.id ||
      r.snapshot.orderId !== c.order_id ||
      r.snapshot.serviceLineId !== c.service_line_id ||
      r.snapshot.quantity !== 1 ||
      r.snapshot.unit !== "piece" ||
      !object(r.snapshot.customer) ||
      r.snapshot.customer.id !== c.customer_id ||
      !object(r.snapshot.karigar) ||
      !id(r.snapshot.karigar.id) ||
      typeof r.snapshot.karigar.name !== "string" ||
      !object(r.snapshot.location) ||
      !id(r.snapshot.location.id) ||
      typeof r.snapshot.location.name !== "string" ||
      !value.events.some(
        (e) =>
          e.id === r.id &&
          e.action === "issue" &&
          e.issueReference === r.reference &&
          e.issueReceiptId === r.id,
      )
    )
      throw Error(
        "The saved customer-property issue receipt does not match this garment.",
      );
  }
  return {
    ...value,
    custody: { ...c, quote: Number(c.quote) },
  } as CustomerCustodyRecord;
}

export function custodyIssueReference(record: CustomerCustodyRecord) {
  const receipt = record.issueReceipt;
  return receipt &&
    record.events.some(
      (event) =>
        event.action === "issue" &&
        event.id === receipt.id &&
        event.issueReference === receipt.reference,
    )
    ? receipt.reference
    : null;
}

/** Preserve original request bytes on corruption; callers must not replace them. */
export function customerCustodyIntent(
  value: unknown,
  scope: { entity: string; id: string },
): CustomerCustodyIntent {
  if (
    !object(value) ||
    value.entity !== scope.entity ||
    value.id !== scope.id ||
    !id(value.operation) ||
    !object(value.request) ||
    !actions.has(String(value.request.action)) ||
    !Number.isSafeInteger(value.request.revision) ||
    Number(value.request.revision) < 0
  )
    throw Error(
      "Keep the original service request. Resolve its recovery before submitting again.",
    );
  return value as CustomerCustodyIntent;
}

export function custodyDate(value: string) {
  // A timestamp is shown on the business calendar, a stored date as recorded.
  const date = new Date(`${businessDateOf(value)}T12:00:00Z`);
  if (!Number.isFinite(date.getTime())) return "Date unavailable";
  return date.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

/** Quote is deliberately not an input: paid service values come from the SI. */
export function custodyInvoiceSummary(
  record: VisitRecord,
  custody: CustomerCustodyRecord,
) {
  const visit = record.document,
    c = custody.custody;
  if (
    !custody.invoice ||
    visit?.id !== custody.invoice.visitId ||
    record.status !== "confirmed" ||
    visit.document.h.company_entity_id !== c.company_entity_id ||
    visit.document.h.party !== c.customer_id ||
    !money(record.total) ||
    !record.invoice_number ||
    record.invoice_number !== custody.invoice.reference ||
    visit.document.lines.length !== 1 ||
    visit.document.lines[0].serviceOnly !== true ||
    visit.document.lines[0].sourceCustodyId !== c.id
  )
    throw Error(
      "The issued service invoice does not match this customer garment.",
    );
  return {
    total: record.total,
    status: invoicePaymentStatus(record).toLowerCase(),
  };
}

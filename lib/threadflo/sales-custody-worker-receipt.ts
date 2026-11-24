import type { CustomerCustodyRecord } from "./sales-custody-display";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const object = (v: unknown): v is Record<string, unknown> =>
  Boolean(v && typeof v === "object" && !Array.isArray(v));
const text = (v: unknown, limit: number): v is string =>
  typeof v === "string" && Boolean(v.trim()) && v.length <= limit;
const date = (v: unknown): v is string =>
  typeof v === "string" && Number.isFinite(Date.parse(v));

export type CustodyWorkerReceipt = {
  id: string;
  reference: string;
  custodyId: string;
  custodyRevision: number;
  orderId: string;
  orderReference: string;
  serviceLineId: string;
  garment: string;
  instructions: string;
  issuedAt: string;
  issuedBy: string;
  customer: { id: string; name: string };
  worker: { id: string; name: string };
  location: { id: string; name: string };
};

/** Only a real, immutable worker issue supplies printable facts. Current master
 * names, the quote, and a Figma example are deliberately not fallback inputs. */
export function custodyWorkerReceipt(
  record: CustomerCustodyRecord,
): CustodyWorkerReceipt {
  const r = record.issueReceipt,
    s = r?.snapshot,
    c = record.custody;
  if (
    !r ||
    !uuid.test(r.id) ||
    r.sourceType !== "customer_custody" ||
    r.reference !== `JI/${r.id.replaceAll("-", "").slice(0, 16).toUpperCase()}` ||
    !date(r.createdAt) ||
    !object(s) ||
    s.version !== 1 ||
    s.sourceType !== "customer_custody" ||
    s.ownership !== "customer" ||
    s.eventId !== r.id ||
    s.custodyId !== c.id ||
    s.orderId !== c.order_id ||
    s.serviceLineId !== c.service_line_id ||
    !Number.isSafeInteger(s.custodyRevision) ||
    Number(s.custodyRevision) < 2 ||
    Number(s.custodyRevision) > c.revision ||
    s.quantity !== 1 ||
    s.unit !== "piece" ||
    !text(s.orderReference, 500) ||
    !text(s.garment, 500) ||
    !text(s.instructions, 10000) ||
    !date(s.issuedAt) ||
    Date.parse(s.issuedAt) !== Date.parse(r.createdAt) ||
    typeof s.issuedBy !== "string" ||
    !uuid.test(s.issuedBy) ||
    !object(s.customer) ||
    s.customer.id !== c.customer_id ||
    !text(s.customer.name, 1000) ||
    !object(s.karigar) ||
    typeof s.karigar.id !== "string" ||
    !uuid.test(s.karigar.id) ||
    !text(s.karigar.name, 1000) ||
    !object(s.location) ||
    typeof s.location.id !== "string" ||
    !uuid.test(s.location.id) ||
    !text(s.location.name, 1000) ||
    !record.events.some(
      (e) =>
        e.id === r.id &&
        e.action === "issue" &&
        e.issueReceiptId === r.id &&
        e.issueReference === r.reference &&
        Date.parse(e.at) === Date.parse(s.issuedAt as string),
    )
  )
    throw Error("The original customer-property worker receipt is unavailable.");
  return {
    id: r.id,
    reference: r.reference,
    custodyId: c.id,
    custodyRevision: Number(s.custodyRevision),
    orderId: c.order_id,
    orderReference: s.orderReference,
    serviceLineId: c.service_line_id,
    garment: s.garment,
    instructions: s.instructions,
    issuedAt: s.issuedAt,
    issuedBy: s.issuedBy,
    customer: { id: c.customer_id, name: s.customer.name },
    worker: { id: s.karigar.id, name: s.karigar.name },
    location: { id: s.location.id, name: s.location.name },
  };
}

export function custodyWorkerReceiptUrl(record: CustomerCustodyRecord) {
  const r = custodyWorkerReceipt(record);
  return `/api/sales/custody/${r.custodyId}/worker-receipt?${new URLSearchParams({
    entity: record.custody.company_entity_id,
    event: r.id,
  })}`;
}

export function custodyWorkerReceiptRows(r: CustodyWorkerReceipt) {
  return [
    { text: "CUSTOMER-PROPERTY WORKER RECEIPT", size: 10, strong: true },
    { text: r.reference, size: 18, strong: true },
    { text: `Sales Order: ${r.orderReference}` },
    { text: `Customer: ${r.customer.name}` },
    { text: `Job worker: ${r.worker.name}` },
    { text: `Issued from: ${r.location.name}` },
    {
      text: `Issued: ${new Date(r.issuedAt).toLocaleString("en-IN", {
        timeZone: "Asia/Kolkata",
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })}`,
    },
    { text: "Customer garment", strong: true },
    { text: `${r.garment} · 1 piece` },
    { text: "Work requested", strong: true },
    { text: r.instructions },
    { text: "Customer-owned property. Not merchant stock or a payment receipt.", size: 9 },
  ];
}

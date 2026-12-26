import { businessDateOf } from "./business-calendar";
import type { CollectionDocument, VisitRecord } from "./sales-visit";
import { mixedInvoiceServiceCredit } from "./sales-service-correction";
import { validAccountCollection } from "./sales-customer-account";
import { invoiceLineDisplay, invoiceReceipts, receiptEvents } from "./sales-invoice-display";
import type { OrderInvoicePage } from "./sales-order-invoices";
import { readOrderInvoicePage } from "./sales-order-invoices";
import {
  readOrderAdvancePage,
  appendOrderAdvancePage,
  type OrderAdvancePage,
} from "./sales-order-advances";
import { quantityUnit } from "./quantity-unit";
import type { VoucherLine } from "./voucher-config";

export function isMixedPieceInvoice(record: VisitRecord) {
  const { h, lines } = record.document.document;
  const goods = lines.filter((line) => !line.serviceOnly);
  if (
    h.sale_type !== "Retail" ||
    !goods.length ||
    goods.length === lines.length ||
    !goods.every(
      (line) => line.pieceSerialized && quantityUnit(line.unit) === "pcs",
    ) ||
    (record.adjusted && !mixedInvoiceServiceCredit(record)) ||
    Number(h.discount_ch)
  )
    return false;
  const receipts = invoiceReceipts(record);
  return (
    !receipts.applied.length &&
    !receipts.other.length &&
    originalIssuePayment(record) === record.total &&
    issuedReceiptEvents(record).some((event) =>
      originalCollection(event.document),
    )
  );
}

/** Price/discount/handover groups do not create additional products. */
export function issuedProductCount(lines: VoucherLine[]) {
  return new Set(lines.map((line) => line.pid || line.id)).size;
}

const paise = (n: number) => Math.round(n * 100);
/** Quantities with different or absent units must never be presented as pieces.
 * Only spelling aliases are combined; no unit conversion is performed. */
export function issuedQuantityText(record: VisitRecord) {
  const totals = new Map<string, number>();
  for (const line of record.document.document.lines) {
    const quantity = Number(line.qty),
      unit = quantityUnit(line.unit);
    if (!unit || !Number.isFinite(quantity) || quantity <= 0)
      return `${record.document.document.lines.length} invoice ${record.document.document.lines.length === 1 ? "line" : "lines"}`;
    totals.set(unit, (totals.get(unit) || 0) + quantity);
  }
  return (
    [...totals]
      .map(([unit, quantity]) => `${Number(quantity.toFixed(3))} ${unit}`)
      .join(" · ") || "No invoice lines"
  );
}
/** The residual can be labelled original credit only when no saved allocation
 * is present. Prior store credit/advances are not new outstanding liability. */
export function originalIssueCredit(record: VisitRecord) {
  const received = originalIssuePayment(record);
  return received === null || invoiceReceipts(record).applied.length
    ? null
    : Math.max(0, record.total - received);
}
/** Approved full-credit follow-up entry, only with one real, reconciled later
 * receipt. Missing receipt provenance cannot become a new payment link. */
export function fullCreditFollowup(record: VisitRecord) {
  const events = issuedReceiptEvents(record);
  return originalIssueCredit(record) === record.total &&
    events.length === 1 &&
    events[0].document &&
    !originalCollection(events[0].document)
    ? events[0].document
    : null;
}
export function issuedOrderDelivery(
  record: VisitRecord,
  page: OrderInvoicePage,
) {
  const row = page.invoices.find((i) => i.id === record.id);
  if (!row || page.next !== null) return "partial delivery";
  const demanded = page.order.lines.reduce((n, line) => n + line.quantity, 0);
  if (page.invoices.length === 1)
    return row.quantity === demanded ? "deliver together" : "first partial";
  const latest = page.invoices.every(
    (i) => i.id === row.id || Date.parse(i.date) < Date.parse(row.date),
  );
  return latest &&
    page.order.lines.every(
      (line) => line.invoiced + line.cancelled === line.quantity,
    )
    ? "last partial"
    : "partial delivery";
}
/** Exact live SO liability may be shown only after complete, mutually fenced
 * source reads. No remaining balance is derived from an invoice allocation. */
export function issuedOrderAdvanceRemaining(
  record: VisitRecord,
  invoices: OrderInvoicePage,
  advanceValue: unknown,
  freshInvoiceValue: unknown,
  freshAdvanceValue: unknown,
) {
  const raw = advanceValue as OrderAdvancePage;
  if (
    !raw ||
    raw.next !== null ||
    !Array.isArray(raw.events) ||
    raw.events.length > 1000
  )
    throw Error(
      "The complete original SO advance history is unavailable. No balance is inferred.",
    );
  const id = invoices.order.id,
    entity = invoices.order.entity;
  let advances: OrderAdvancePage | null = null;
  for (let offset = 0; offset < Math.max(1, raw.events.length); offset += 40) {
    const page = readOrderAdvancePage(
      {
        ...raw,
        events: raw.events.slice(offset, offset + 40),
        next: offset + 40 < raw.events.length ? offset + 40 : null,
      },
      id,
      entity,
      offset,
    );
    advances = advances ? appendOrderAdvancePage(advances, page) : page;
  }
  if (!advances) throw Error("The original SO advance balance is unavailable.");
  const fresh = readOrderInvoicePage(freshInvoiceValue, id, entity),
    freshAdvance = readOrderAdvancePage(freshAdvanceValue, id, entity),
    funding = verifiedOrderFunding(record, invoices),
    row = invoices.invoices.find((invoice) => invoice.id === record.id),
    applied = advances.events.filter(
      (event) => event.kind === "applied" && event.visitId === record.id,
    );
  if (
    invoices.next !== null ||
    advances.next !== null ||
    fresh.snapshot !== invoices.snapshot ||
    freshAdvance.snapshot !== advances.snapshot ||
    freshAdvance.fulfilmentRevision !== advances.fulfilmentRevision ||
    JSON.stringify(freshAdvance.order) !== JSON.stringify(advances.order) ||
    ["received", "applied", "remaining"].some(
      (key) => freshAdvance[key as "received"] !== advances[key as "received"],
    ) ||
    JSON.stringify(fresh.order) !== JSON.stringify(invoices.order) ||
    JSON.stringify(advances.order) !== JSON.stringify(invoices.order) ||
    advances.order.customer.id !==
      String(record.customer_id || record.document.document.h.party || "") ||
    issuedOrderDelivery(record, invoices) !== "first partial" ||
    !funding ||
    !row ||
    applied.length !== 1 ||
    applied[0].reference !== row.reference ||
    paise(applied[0].amount) !== paise(funding.advance) ||
    Math.abs(applied[0].ready - row.ready) > 0.001 ||
    Math.abs(applied[0].custom - row.custom) > 0.001 ||
    advances.events
      .filter((event) => event.kind === "received")
      .reduce((sum, event) => sum + paise(event.amount), 0) !==
      paise(advances.received) ||
    advances.events
      .filter((event) => event.kind === "applied")
      .reduce((sum, event) => sum + paise(event.amount), 0) !==
      paise(advances.applied) ||
    ![advances.received, advances.applied, advances.remaining].every((value) =>
      Number.isSafeInteger(paise(value)),
    )
  )
    throw Error(
      "The original SO advance balance changed or could not be verified. No balance is inferred.",
    );
  return advances.remaining;
}
/** A reference may be displayed only when the saved receipt and every actual
 * method agree. A mismatched supplementary document never relabels history. */
export function issuedReceiptEvents(record: VisitRecord) {
  const reference =
    record.invoice_number ||
    String(record.document.document.h.issued_invoice_number || "");
  return receiptEvents(invoiceReceipts(record).received)
    .map((event) => {
      const document = record.collections?.find((d) => {
        if (
          !validAccountCollection(d) ||
          d.event_id !== event.id ||
          paise(d.amount) !== paise(event.amount) ||
          (d.snapshot.invoice !== null && d.snapshot.invoice !== reference)
        )
          return false;
        const amounts = (rows: { mode: string; amount: number }[]) => {
          const totals = new Map<string, number>();
          for (const row of rows)
            totals.set(
              row.mode,
              (totals.get(row.mode) || 0) + paise(Number(row.amount)),
            );
          return [...totals].sort(([a], [b]) => a.localeCompare(b));
        };
        return (
          JSON.stringify(amounts(d.snapshot.methods)) ===
          JSON.stringify(amounts(event.rows))
        );
      });
      return {
        ...event,
        document,
        date: document?.accounting_date || event.rows[0].created_at,
      };
    })
    .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
}
export function originalIssuePayment(record: VisitRecord): number | null {
  const original = issuedReceiptEvents(record).filter(
    (e) => e.document?.snapshot.origin === "invoice_issue",
  );
  if (original.length)
    return original.reduce((n, e) => n + paise(e.amount), 0) / 100;
  // The retained visit contains the original submitted receipts, not subsequent
  // collections. Do not substitute the mutable paid aggregate here.
  const payments = record.document.payments;
  if (
    !Array.isArray(payments) ||
    payments.some(
      (p) =>
        !["Cash", "UPI", "Bank transfer", "Card"].includes(p.mode) ||
        !Number.isFinite(p.amount) ||
        p.amount < 0,
    )
  )
    return null;
  const amount = payments.reduce((n, p) => n + paise(p.amount), 0) / 100;
  return amount > record.total ? null : amount;
}
export function issuedInvoiceNote(record: VisitRecord) {
  const events = issuedReceiptEvents(record),
    issue = originalIssuePayment(record),
    allocated = invoiceReceipts(record).applied.reduce(
      (n, r) => n + paise(Number(r.amount)),
      0,
    );
  const correction = issuedCorrection(record);
  if (correction && events.length) {
    const amount =
      "₹" +
      correction.amount.toLocaleString("en-IN", { maximumFractionDigits: 2 });
    if (events.length === 1)
      return `${correction.reference} · ${amount} price correction`;
    return record.balance_due === 0
      ? `${events.length} receipts · ${correction.reference} ${amount} · invoice unchanged`
      : `${correction.reference} ${amount} · ${events.length} receipts · invoice unchanged`;
  }
  if (issue === 0 && !allocated && events.length)
    return `Full-credit origin · ${events.length} later ${events.length === 1 ? "receipt" : "receipts"}`;
  if (issue === 0 && !allocated)
    return "Full-credit invoice · no payment on issue";
  if (events.length > 1)
    return `${events.length} payment records · ${record.balance_due === 0 ? "invoice unchanged" : "1 invoice"}`;
  return `Invoice issued${record.customer_id || record.document.document.h.party ? " · customer linked" : ""}`;
}
export function issuedCorrection(record: VisitRecord) {
  const correction = record.amountCorrections?.at(-1);
  return correction &&
    /^[0-9a-f-]{36}$/i.test(correction.id) &&
    typeof correction.reference === "string" &&
    correction.reference.trim() &&
    correction.reference.length <= 200 &&
    Number.isFinite(correction.amount) &&
    correction.amount > 0
    ? correction
    : null;
}
export function receiptMethodLabel(method: string) {
  return method === "Bank transfer" ? "Bank" : method;
}
export function receiptDateShort(date: string) {
  const d = new Date(`${businessDateOf(date)}T12:00:00Z`);
  return Number.isFinite(d.getTime())
    ? d.toLocaleDateString("en-IN", {
        day: "numeric",
        month: "short",
        timeZone: "UTC",
      })
    : date;
}
export function originalCollection(document: CollectionDocument | undefined) {
  return document?.snapshot.origin === "invoice_issue";
}
/** A prior SO advance is never relabelled as fresh cash. Compact funding is
 * allowed only when original receipts reconcile with the scoped order source. */
export function verifiedOrderFunding(
  record: VisitRecord,
  page: OrderInvoicePage | null,
) {
  if (
    !page ||
    page.containsUnrelatedItems ||
    record.returned ||
    record.adjusted
  )
    return null;
  const row = page.invoices.find((i) => i.id === record.id),
    parts = invoiceReceipts(record),
    cash = parts.received.reduce((n, r) => n + paise(Number(r.amount)), 0),
    advances = parts.applied.filter((r) =>
      ["Advance applied", "Sales advance"].includes(r.mode),
    ),
    advance = advances.reduce((n, r) => n + paise(Number(r.amount)), 0);
  if (
    !row ||
    parts.refunds.length ||
    parts.other.length ||
    advances.length !== parts.applied.length ||
    paise(row.invoiceAdvance) !== advance ||
    paise(row.invoiceTotal) !== paise(record.total) ||
    cash + advance + paise(row.due) !== paise(record.total)
  )
    return null;
  const actual = new Map<string, number>();
  for (const r of parts.received)
    actual.set(r.mode, (actual.get(r.mode) || 0) + paise(Number(r.amount)));
  if (
    row.methods.length !== actual.size ||
    row.methods.some((m) => actual.get(m.method) !== paise(m.amount))
  )
    return null;
  return {
    advance: advance / 100,
    methods: row.methods,
    settled: (advance + cash) / 100,
    due: row.due,
  };
}

export function orderInvoiceDocumentValues(
  record: VisitRecord,
  source: OrderInvoicePage,
) {
  const row = source.invoices.find((invoice) => invoice.id === record.id);
  const funding = verifiedOrderFunding(record, source);
  if (!row || !funding || (!row.custom && !row.ready))
    return null;

  const { lines, h } = record.document.document;
  const amounts = lines.map((line) => invoiceLineDisplay(record, line).amount);
  if (amounts.some((amount) => amount === undefined)) return null;
  const subtotal = amounts.reduce<number>(
    (sum, amount) => sum + Math.round(Number(amount) * 100),
    0,
  );
  if (subtotal !== Math.round(record.total * 100)) return null;
  const receipts = issuedReceiptEvents(record);
  if (!receipts.every((event) => originalCollection(event.document)))
    return null;
  const products = [...new Set(lines.map((line) => line.name))].join(" / ");
  const combined = row.custom > 0 && row.ready > 0;
  const itemRows = [];
  if (combined) {
    const groups = { ready: { quantity: 0, cents: 0 }, custom: { quantity: 0, cents: 0 } };
    const orderLines = new Map(source.order.lines.map(item => [item.id, item]));
    for (const [i, line] of lines.entries()) {
      const original = typeof line.sourceSalesOrderLineId === "string" && orderLines.get(line.sourceSalesOrderLineId);
      const quantity = typeof line.qty === "number" || typeof line.qty === "string" ? Number(line.qty) : NaN;
      if (!original || line.sourceSalesOrderId !== source.order.id || quantityUnit(line.unit) !== "pcs" || !Number.isSafeInteger(quantity) || quantity <= 0)
        return null;
      // A later order edit cannot reclassify an issued amount.
      if (line.sourceSalesOrderRevision !== source.order.revision &&
          (typeof line.custom !== "boolean" || line.custom !== (original.kind === "custom")))
        return null;
      groups[original.kind].quantity += quantity;
      groups[original.kind].cents += Math.round(Number(amounts[i]) * 100);
    }
    if (groups.ready.quantity !== row.ready || groups.custom.quantity !== row.custom) return null;
    itemRows.push(
      { label: `Ready-made · ${row.ready} pcs`, amount: groups.ready.cents / 100 },
      { label: `Custom · ${row.custom} pcs`, amount: groups.custom.cents / 100 },
    );
  } else {
    itemRows.push({
      label: row.custom ? "Finished " + products.replace(/^Custom\b/, "custom") : "Ready-made pieces",
      amount: subtotal / 100,
    });
  }
  return {
    reference: row.reference,
    customer: String(h.customer_name || source.order.customer.name),
    order: source.order.reference,
    issuer:
      receipts[0]?.document?.snapshot.issuer ||
      String(h.seller_name || "Issuer not recorded"),
    itemRows,
    combined,
    funding,
    handover:
      row.handed === 0
        ? "The customer will collect the pieces later."
        : row.handed === row.quantity
          ? "Handed over to " + String(h.customer_name || source.order.customer.name) + "."
          : row.handed +
            " handed over · " +
            (row.quantity - row.handed) +
            " still to collect.",
    custom: Boolean(row.custom),
  };
}

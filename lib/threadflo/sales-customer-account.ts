import { customerUUID, type CustomerContact } from "./customer-master";
import type { CollectionDocument } from "./sales-visit";
import type { RefundPayable } from "./sales-refunds";

export type AccountInvoiceSource = {
  quantity: number;
  units: string[];
  saleType: "Retail" | "Wholesale" | null;
};
export type CustomerAccountEntry = {
  key: string;
  kind: string;
  source_id: string;
  invoice_id: string;
  reference: string;
  date: string;
  amount: number;
  mode: string;
  balance?: number | null;
  credit_remaining?: number | null;
  due_date?: string | null;
  status: string;
  recorded_at?: string;
  event_id?: string;
  collectionDocument?: CollectionDocument;
  invoiceSource?: AccountInvoiceSource;
  correctionSource?: {
    lines: {
      lineId: string;
      quantity: number;
      unit: string;
      name: string | null;
    }[];
  };
};
export type OpeningAccount = {
  openingSummary?: { due: number; unappliedAdvance: number; counterpartyCredit: number };
  originalBills?: {
    line_id: string;
    bill_reference: string;
    verified_due_minor: number;
    reserved_minor: number;
    credit_reserved_minor: number;
    provider: string;
  }[];
  originalBillsNext?: number | null;
};

export type CustomerAccount = OpeningAccount & {
  contact: CustomerContact;
  summary: Record<string, number>;
  entries: CustomerAccountEntry[];
  next: number | null;
  sourceProjectionVersion?: 1;
  outstandingInvoice?: { id: string; reference: string } | null;
  focusInvoice?: { id: string; reference: string } | null;
  linkedSourcesAvailable?: boolean;
  collectionDocumentsAvailable?: boolean;
  refundPayables?: RefundPayable[];
  refundNext?: number | null;
  adjustmentNext?: number | null;
  advanceNext?: number | null;
  amountCorrections?: CustomerAccountEntry[];
  advances?: {
    id: string;
    order_id: string;
    reference: string;
    amount: number;
    method: string;
    payment_reference: string;
    accounting_date: string;
    remaining: number;
  }[];
};
const object = (v: unknown): v is Record<string, unknown> =>
  Boolean(v && typeof v === "object" && !Array.isArray(v));
const finite = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v) && v >= 0;
const date = (v: unknown): v is string =>
  typeof v === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(v) &&
  Number.isFinite(Date.parse(v));
const text = (v: unknown, limit = 1000): v is string =>
  typeof v === "string" && v.length <= limit;
const cursor = (v: unknown, offset: number) =>
  v === null ||
  v === undefined ||
  (Number.isSafeInteger(v) && Number(v) === offset + 30);

/** A genuine saved receipt, including every original split method. Never infer
 * a new RC reference from a raw payment, current balance or historical number. */
export function validAccountCollection(v: unknown): v is CollectionDocument {
  if (!object(v) || !object(v.snapshot)) return false;
  const s = v.snapshot;
  return (
    customerUUID.test(String(v.event_id)) &&
    text(v.reference, 120) &&
    Boolean(v.reference.trim()) &&
    date(v.accounting_date) &&
    finite(v.amount) &&
    v.amount > 0 &&
    finite(v.due_before) &&
    finite(v.due_after) &&
    finite(v.actual_received_total) &&
    text(v.created_at) &&
    Number.isFinite(Date.parse(v.created_at)) &&
    (s.invoice === null || text(s.invoice, 120)) &&
    (s.customer === null || text(s.customer, 150)) &&
    (s.customerPhone === undefined ||
      s.customerPhone === null ||
      text(s.customerPhone, 30)) &&
    (s.issuer === undefined || text(s.issuer, 250)) &&
    (s.recordedBy === undefined || text(s.recordedBy, 250)) &&
    customerUUID.test(String(s.locationId)) &&
    text(s.location, 250) &&
    s.verification === "staff_recorded" &&
    (s.origin === undefined || s.origin === "invoice_issue") &&
    Array.isArray(s.methods) &&
    s.methods.length > 0 &&
    s.methods.length <= 20 &&
    s.methods.every(
      (p) =>
        object(p) &&
        ["Cash", "UPI", "Card", "Bank transfer"].includes(String(p.mode)) &&
        finite(p.amount) &&
        p.amount > 0 &&
        text(p.reference, 200),
    ) &&
    s.methods.reduce((sum, p) => sum + Math.round(p.amount * 100), 0) ===
      Math.round(v.amount * 100) &&
    Math.round(v.due_before * 100) - Math.round(v.amount * 100) ===
      Math.round(v.due_after * 100)
  );
}
function validEntry(v: unknown): v is CustomerAccountEntry {
  if (
    !object(v) ||
    !text(v.key, 200) ||
    !v.key ||
    !text(v.kind, 80) ||
    !customerUUID.test(String(v.source_id)) ||
    !customerUUID.test(String(v.invoice_id)) ||
    !text(v.reference, 200) ||
    !date(v.date) ||
    !finite(v.amount) ||
    !text(v.mode, 200) ||
    !text(v.status, 200) ||
    (v.balance !== undefined && v.balance !== null && !finite(v.balance)) ||
    (v.credit_remaining !== undefined &&
      v.credit_remaining !== null &&
      !finite(v.credit_remaining)) ||
    (v.due_date !== undefined && v.due_date !== null && !date(v.due_date)) ||
    (v.event_id !== undefined && !customerUUID.test(String(v.event_id)))
  )
    return false;
  if (
    v.collectionDocument !== undefined &&
    (!validAccountCollection(v.collectionDocument) ||
      v.collectionDocument.event_id !== v.event_id ||
      (v.collectionDocument.snapshot.invoice !== null &&
        v.collectionDocument.snapshot.invoice !== v.reference) ||
      v.kind !== "receipt")
  )
    return false;
  if (v.invoiceSource !== undefined) {
    const s = v.invoiceSource;
    if (
      !object(s) ||
      !finite(s.quantity) ||
      !Array.isArray(s.units) ||
      !s.units.every((u) => text(u, 40)) ||
      ![null, "Retail", "Wholesale"].includes(s.saleType as null)
    )
      return false;
  }
  if (v.correctionSource !== undefined) {
    const source = v.correctionSource;
    if (
      v.kind !== "amount_correction" ||
      !object(source) ||
      !Array.isArray(source.lines) ||
      source.lines.length < 1 ||
      source.lines.length > 150 ||
      new Set(source.lines.map((line) => (object(line) ? line.lineId : null)))
        .size !== source.lines.length ||
      !source.lines.every(
        (line) =>
          object(line) &&
          customerUUID.test(String(line.lineId)) &&
          finite(line.quantity) &&
          line.quantity > 0 &&
          text(line.unit, 40) &&
          (line.name === null || text(line.name, 500)),
      )
    )
      return false;
  }
  return true;
}
/** The account remains a read projection. Unknown/cross-customer responses and
 * non-monotonic paging are rejected without discarding previously read rows. */
export function readCustomerAccount(
  v: unknown,
  customer: string,
  offset: number,
): CustomerAccount {
  if (
    !object(v) ||
    !object(v.contact) ||
    v.contact.id !== customer ||
    !text(v.contact.name, 150) ||
    !v.contact.name.trim() ||
    !text(v.contact.phone, 30) ||
    !["Retail", "Wholesale"].includes(String(v.contact.type)) ||
    !object(v.summary) ||
    !Object.values(v.summary).every(finite) ||
    !finite(v.summary.balanceDue) ||
    !Array.isArray(v.entries) ||
    v.entries.length > 30 ||
    !v.entries.every(validEntry) ||
    new Set(v.entries.map((e) => e.key)).size !== v.entries.length ||
    !cursor(v.next, offset) ||
    !cursor(v.refundNext, offset) ||
    !cursor(v.adjustmentNext, offset) ||
    !cursor(v.advanceNext, offset) ||
    !cursor(v.originalBillsNext, offset) ||
    (v.amountCorrections !== undefined &&
      (!Array.isArray(v.amountCorrections) ||
        v.amountCorrections.length > 30 ||
        !v.amountCorrections.every(validEntry))) ||
    (v.sourceProjectionVersion !== undefined &&
      v.sourceProjectionVersion !== 1) ||
    (v.linkedSourcesAvailable !== undefined &&
      typeof v.linkedSourcesAvailable !== "boolean") ||
    (v.collectionDocumentsAvailable !== undefined &&
      typeof v.collectionDocumentsAvailable !== "boolean")
  )
    throw Error(
      "The linked customer account could not be verified. No balance or payment is inferred.",
    );
  if (
    v.outstandingInvoice !== undefined &&
    v.outstandingInvoice !== null &&
    (!object(v.outstandingInvoice) ||
      !customerUUID.test(String(v.outstandingInvoice.id)) ||
      !text(v.outstandingInvoice.reference, 200) ||
      !v.outstandingInvoice.reference.trim() ||
      v.summary.outstandingInvoices !== 1)
  )
    throw Error("The outstanding invoice could not be verified.");
  if (
    v.focusInvoice !== undefined &&
    v.focusInvoice !== null &&
    (!object(v.focusInvoice) ||
      !customerUUID.test(String(v.focusInvoice.id)) ||
      !text(v.focusInvoice.reference, 200) ||
      !v.focusInvoice.reference.trim())
  )
    throw Error("The source invoice could not be verified.");
  if (
    v.advances !== undefined &&
    (!Array.isArray(v.advances) ||
      v.advances.length > 30 ||
      !v.advances.every(
        (a) =>
          object(a) &&
          customerUUID.test(String(a.id)) &&
          customerUUID.test(String(a.order_id)) &&
          text(a.reference, 200) &&
          finite(a.amount) &&
          finite(a.remaining) &&
          a.remaining <= a.amount &&
          text(a.method, 100) &&
          text(a.payment_reference, 200) &&
          date(a.accounting_date),
      ))
  )
    throw Error("The original customer advances could not be verified.");
  if (
    v.refundPayables !== undefined &&
    (!Array.isArray(v.refundPayables) ||
      v.refundPayables.length > 30 ||
      !v.refundPayables.every(
        (p) =>
          object(p) &&
          customerUUID.test(String(p.id)) &&
          customerUUID.test(String(p.visit_id)) &&
          finite(p.amount) &&
          finite(p.paid) &&
          finite(p.remaining) &&
          Math.round((p.paid + p.remaining) * 100) ===
            Math.round(p.amount * 100),
      ))
  )
    throw Error("The original customer refunds could not be verified.");
  return v as unknown as CustomerAccount;
}
export function appendCustomerAccount(
  old: CustomerAccount,
  page: CustomerAccount,
): CustomerAccount {
  if (old.contact.id !== page.contact.id)
    throw Error("The customer changed while loading account history.");
  const unique = <T>(rows: T[], key: (r: T) => string) => [
    ...new Map(rows.map((row) => [key(row), row])).values(),
  ];
  return {
    ...page,
    entries: unique([...old.entries, ...page.entries], (e) => e.key),
    originalBills: unique([...(old.originalBills || []), ...(page.originalBills || [])], bill => bill.line_id),
    amountCorrections: unique(
      [...(old.amountCorrections || []), ...(page.amountCorrections || [])],
      (e) => e.key,
    ),
    refundPayables: unique(
      [...(old.refundPayables || []), ...(page.refundPayables || [])],
      (e) => e.id,
    ),
    advances: unique(
      [...(old.advances || []), ...(page.advances || [])],
      (e) => e.id,
    ),
  };
}
/** SI rows lead their linked activity, then actual receipt events newest-first.
 * Raw split rows remain retained for pagination but render one original RC. */
export function customerAccountActivity(
  account: CustomerAccount,
): CustomerAccountEntry[] {
  const seen = new Set<string>(),
    rows: CustomerAccountEntry[] = [];
  for (const row of [
    ...account.entries,
    ...(account.amountCorrections || []),
  ]) {
    const key = row.collectionDocument
      ? `rc:${row.invoice_id}:${row.collectionDocument.event_id}`
      : row.key;
    if (!seen.has(key)) {
      seen.add(key);
      rows.push(row);
    }
  }
  return rows.toSorted(
    (a, b) =>
      (a.kind === "invoice" ? 0 : 1) - (b.kind === "invoice" ? 0 : 1) ||
      b.date.localeCompare(a.date) ||
      (b.recorded_at || "").localeCompare(a.recorded_at || ""),
  );
}
/** Compact T04/T39/T44 is valid only when the complete linked source proves
 * one invoice, actual numbered cash receipts and separately saved corrections.
 * Unloaded history/credits/refunds must never be summarized as three receipts. */
export function customerAccountCorrectionView(account: CustomerAccount) {
  if (
    account.next !== null ||
    account.adjustmentNext != null ||
    account.refundNext != null ||
    account.advanceNext != null ||
    account.collectionDocumentsAvailable === false ||
    account.summary.legacyInvoices > 0 ||
    account.summary.spendableCredit > 0 ||
    account.summary.returnCredit > 0 ||
    account.summary.refundDue > 0 ||
    account.summary.refundRecorded > 0 ||
    account.summary.unappliedAdvance > 0
  )
    return null;
  const rows = customerAccountActivity(account),
    invoices = rows.filter((row) => row.kind === "invoice"),
    corrections = rows.filter((row) => row.kind === "amount_correction"),
    receipts = rows
      .filter((row) => row.collectionDocument)
      .toSorted(
        (a, b) =>
          a.date.localeCompare(b.date) ||
          (a.recorded_at || "").localeCompare(b.recorded_at || ""),
      );
  if (
    invoices.length !== 1 ||
    !corrections.length ||
    !receipts.length ||
    rows.some(
      (row) => !["invoice", "receipt", "amount_correction"].includes(row.kind),
    ) ||
    rows.some((row) => row.invoice_id !== invoices[0].invoice_id) ||
    rows.some((row) => row.kind === "receipt" && !row.collectionDocument)
  )
    return null;
  const paise = (value: number) => Math.round(value * 100),
    adjusted = corrections.reduce((sum, row) => sum + paise(row.amount), 0),
    received = receipts.reduce(
      (sum, row) => sum + paise(row.collectionDocument!.amount),
      0,
    );
  if (
    adjusted !== paise(account.summary.amountCorrections) ||
    received !== paise(account.summary.actualCollected) ||
    paise(invoices[0].amount) !== paise(account.summary.originalInvoiced) ||
    paise(invoices[0].amount) - adjusted - received !==
      paise(account.summary.balanceDue)
  )
    return null;
  const invoice = invoices[0];
  return {
    invoice,
    corrections,
    receipts,
    settled: account.summary.balanceDue === 0,
    laterReceipts: receipts.filter(
      (row) => row.collectionDocument!.snapshot.origin !== "invoice_issue",
    ),
    chronological: rows.toSorted(
      (a, b) =>
        (a.kind === "invoice" ? 0 : 1) - (b.kind === "invoice" ? 0 : 1) ||
        a.date.localeCompare(b.date) ||
        (a.recorded_at || "").localeCompare(b.recorded_at || ""),
    ),
  };
}

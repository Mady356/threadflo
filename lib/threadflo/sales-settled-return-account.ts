import {
  customerAccountActivity,
  type CustomerAccount,
} from "./sales-customer-account";
import { validCorrectionRefundState } from "./sales-correction-display";
import {
  isMixedPieceInvoice,
  issuedQuantityText,
} from "./sales-issued-display";
import { validSalesReturnDocument } from "./sales-return-documents";
import type { VisitRecord } from "./sales-visit";

/** A compact refund summary is appropriate only for one fully linked account.
 * Keep the full account available for legacy activity, paging and split payments. */
function linkedReturnEntries(account: CustomerAccount) {
  const s = account.summary;
  if (
    account.next !== null ||
    account.refundNext != null ||
    account.adjustmentNext != null ||
    account.advanceNext != null ||
    !account.linkedSourcesAvailable ||
    !account.collectionDocumentsAvailable ||
    account.advances?.length ||
    account.amountCorrections?.length ||
    account.refundPayables?.length !== 1 ||
    s.balanceDue !== 0 ||
    s.spendableCredit !== 0 ||
    s.unappliedAdvance > 0 ||
    s.legacyInvoices > 0 ||
    s.returnCredit <= 0
  )
    return null;
  const rows = customerAccountActivity(account);
  const invoice = rows.find((row) => row.kind === "invoice");
  const receipt = rows.find((row) => row.kind === "receipt");
  const returned = rows.find((row) => row.kind === "return");
  const refund = rows.find((row) => row.kind === "refund");
  const payable = account.refundPayables[0];
  const awaitingPayment =
    payable.remaining === payable.amount &&
    payable.paid === 0 &&
    s.refundRecorded === 0 &&
    s.refundDue === payable.amount;
  const paidInFull =
    payable.remaining === 0 &&
    payable.paid === payable.amount &&
    s.refundDue === 0 &&
    s.refundRecorded === payable.amount;
  if (
    (!awaitingPayment && !paidInFull) ||
    s.returnCredit !== payable.amount ||
    rows.length !== (awaitingPayment ? 3 : 4) ||
    !invoice ||
    !receipt ||
    !returned ||
    (awaitingPayment
      ? Boolean(refund)
      : !refund || refund.amount !== payable.amount) ||
    rows.some((row) => row.invoice_id !== payable.visit_id) ||
    receipt.collectionDocument?.snapshot.origin !== "invoice_issue" ||
    receipt.collectionDocument.amount !== invoice.amount ||
    returned.mode !== "Refund" ||
    payable.paid !== s.refundRecorded ||
    payable.amount !== returned.amount ||
    s.originalInvoiced !== invoice.amount ||
    s.actualCollected !== invoice.amount
  )
    return null;
  return { invoice, returned, refund, payable };
}

export async function readLinkedReturnAccount(
  account: CustomerAccount,
  entity: string,
  signal: AbortSignal,
) {
  const entries = linkedReturnEntries(account);
  if (!entries) return null;
  const { invoice, returned, refund, payable } = entries;
  const visit = invoice.invoice_id;
  const read = async (url: string) => {
    const response = await fetch(url, { cache: "no-store", signal });
    if (!response.ok) throw Error("Original return source unavailable.");
    return response.json();
  };
  const [source, refunds]: [VisitRecord, unknown] = await Promise.all([
    read("/api/sales/visits?" + new URLSearchParams({ id: visit })),
    read("/api/sales/refunds?" + new URLSearchParams({ visit })),
  ]);
  if (
    source.id !== visit ||
    source.customer_id !== account.contact.id ||
    source.document?.document?.h.company_entity_id !== entity ||
    source.status !== "confirmed" ||
    !isMixedPieceInvoice(source) ||
    source.total !== invoice.amount ||
    !source.returnDocumentsAvailable ||
    source.returnDocumentsNext != null ||
    source.returnDocuments?.length !== 1 ||
    !validCorrectionRefundState(refunds, visit) ||
    refunds.next !== null ||
    refunds.payments.length !== (refund ? 1 : 0) ||
    refunds.payables.length !== 1
  )
    return null;
  const document = source.returnDocuments[0],
    original = refunds.payables[0],
    payment = refunds.payments[0];
  if (
    !validSalesReturnDocument(document, visit) ||
    document.outcome !== "Refund" ||
    document.event_id !== payable.id ||
    document.amount !== returned.amount ||
    document.snapshot.invoice !== invoice.reference ||
    document.snapshot.lines.length !== 1 ||
    document.snapshot.lines[0].returnId !== returned.source_id ||
    original.id !== payable.id ||
    original.amount !== document.amount ||
    original.remaining !== payable.remaining ||
    original.paid !== payable.paid
  )
    return null;
  if (
    refund &&
    (!payment ||
      payment.id !== refund.source_id ||
      payment.payable !== original.id ||
      payment.amount !== refund.amount ||
      payment.method !== refund.mode)
  )
    return null;
  return {
    invoice,
    document,
    quantityText: issuedQuantityText(source),
    payment: refund ? payment : null,
  };
}

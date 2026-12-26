"use client";
import { shortRefs } from "@/lib/threadflo/short-reference";
import Link from "next/link";
import type { VisitRecord } from "@/lib/threadflo/sales-visit";
import { invoiceBalance } from "@/lib/threadflo/sales-finance";
import { invoiceLineDisplay, invoiceReceipts, receiptLabel } from "@/lib/threadflo/sales-invoice-display";
import { issuedReceiptEvents, originalCollection, originalIssueCredit, receiptMethodLabel } from "@/lib/threadflo/sales-issued-display";
import { SalesInvoicePaper } from "./SalesInvoicePaper";
import { money } from "../ui";
import { CustomerGarmentHandover } from "./CustomerGarmentHandover";
import "./custody.css";

/** Read only: every amount is an issued/source projection. The custody link
 * records a separate physical handover; opening this invoice never does it. */
export function ServiceInvoiceRecord({
  record,
  issuer,
  location,
  collect,
  tax,
}: {
  record: VisitRecord;
  issuer: string;
  location: string;
  collect: () => void;
  tax: () => void;
}) {
  const visit = record.document,
    h = visit.document.h,
    reference =
      record.invoice_number || String(h.issued_invoice_number || "Invoice"),
    due = invoiceBalance(record),
    quantity = visit.document.lines.reduce(
      (sum, line) => sum + Number(line.qty),
      0,
    ),
    custodyId = String(visit.document.lines[0]?.sourceCustodyId || ""),
    date = String(h.date || ""),
    formattedDate = /^\d{4}-\d{2}-\d{2}$/.test(date)
      ? new Date(`${date}T12:00:00Z`).toLocaleDateString("en-IN", {
          day: "numeric",
          month: "short",
          year: "numeric",
          timeZone: "UTC",
        })
      : date;
  return (
    <section
      className="sales-v2-service-record"
      aria-label="Issued service invoice"
      data-figma-node="2548:13683"
    >
      <header className="sales-v2-service-record-heading">
        <div>
          <h2>{reference}</h2>
          <small>{due > 0 ? "Payment due" : "Paid"}</small>
        </div>
        <p>
          {String(h.customer_name || "Customer")}
          {h.mobile ? ` · •••• ${String(h.mobile).slice(-4)}` : ""}
        </p>
        <small>Issued {formattedDate}</small>
      </header>
      <div className="sales-v2-service-record-items">
        <h3>Items</h3>
        <span>
          {quantity} {quantity === 1 ? "service" : "services"}
        </span>
      </div>
      {visit.document.lines.map((line) => {
        const snapshotLine = visit.document.taxSnapshot?.lines.find(
          (item) => item.id === line.id,
        );
        const amount =
          record.lines?.find((item) => item.id === line.id)?.total ??
          (snapshotLine?.amount === undefined
            ? undefined
            : snapshotLine.amount / 100);
        return (
          <div key={line.id} className="sales-v2-service-record-line">
            <strong>{line.name}</strong>
            <b>{amount === undefined ? "—" : money(amount)}</b>
            <small>
              {[h.custody_reference, `${line.qty} service`, "customer garment"]
                .filter(Boolean)
                .join(" · ")}
            </small>
          </div>
        );
      })}
      <div className="sales-v2-service-record-row">
        <span>Invoice total</span>
        <strong>{money(record.total)}</strong>
      </div>
      {record.receipts
        ?.filter((receipt) => receipt.mode !== "Refund")
        .map((receipt) => (
          <div key={receipt.id} className="sales-v2-service-record-row">
            <span>{receiptLabel(receipt)}</span>
            <strong>{money(receipt.amount)}</strong>
          </div>
        ))}
      {record.adjusted ? (
        <div className="sales-v2-service-record-row">
          <span>Amount corrections</span>
          <strong>{money(record.adjusted)}</strong>
        </div>
      ) : null}
      {record.amountCorrections?.map((adjustment) => (
        <Link
          className="sales-v2-caption"
          key={adjustment.id}
          href={`/sales/corrections?visit=${visit.id}&adjustment=${adjustment.id}`}
        >
          {adjustment.reference} · {money(adjustment.amount)} ›
        </Link>
      ))}
      {due > 0 ? (
        <button className="sales-v2-service-record-row" onClick={collect}>
          <span>Outstanding · Record payment ›</span>
          <strong>{money(due)}</strong>
        </button>
      ) : (
        <div className="sales-v2-service-record-row">
          <span>Outstanding</span>
          <strong>{money(due)}</strong>
        </div>
      )}
      <div className="sales-v2-service-record-source">
        <button onClick={tax}>
          {visit.document.taxSnapshot
            ? "Service tax reviewed on issue"
            : "View original service tax details"}
        </button>
        <span>{[issuer, location].filter(Boolean).join(" · ")}</span>
      </div>
      {custodyId ? (
        <div className="sales-v2-service-handover">
          <CustomerGarmentHandover
            key={`${visit.id}:${custodyId}`}
            record={record}
          />
        </div>
      ) : null}
    </section>
  );
}

export function serviceIssueDocument(record: VisitRecord) {
  const visit = record.document;
  const line = visit.document.lines[0];
  const receipts = invoiceReceipts(record);
  if (visit.document.lines.length !== 1 || !line.serviceOnly || !line.sourceCustodyId ||
      visit.exchange || visit.advanceAllocations?.length || record.adjusted || record.returned ||
      receipts.applied.length || receipts.refunds.length || receipts.other.length ||
      invoiceLineDisplay(record,line).amount !== record.total) return null;
  const due = originalIssueCredit(record);
  if (due === null) return null;
  const events = issuedReceiptEvents(record).filter(event => originalCollection(event.document));
  const payments = events.length ? events.flatMap(event => event.rows) : visit.payments;
  if (payments.reduce((sum,p) => sum + Math.round(p.amount * 100),0) !== Math.round((record.total - due) * 100)) return null;
  return {line, due, payments, issuer: events[0]?.document?.snapshot.issuer};
}

export function IssuedServiceDocument({record, values, issuer, onDone, onPreview}: {
  record: VisitRecord;
  values: NonNullable<ReturnType<typeof serviceIssueDocument>>;
  issuer: string;
  onDone: () => void;
  onPreview: () => void;
}) {
  const h = record.document.document.h;
  return <SalesInvoicePaper record={record} reference={record.invoice_number || "Invoice"} issuer={values.issuer || issuer}
    node="2959:32985" serviceOnly onBack={onDone} onPreview={onPreview}>
    <dl>
      <div><dt>Customer</dt><dd>{String(h.customer_name || "Customer")}</dd></div>
      {h.custody_reference && <div><dt>Sales Order</dt><dd>{shortRefs(String(h.custody_reference))}</dd></div>}
      <div><dt>{values.line.name}</dt><dd>{money(record.total)}</dd></div>
      {values.payments.filter(p => p.amount > 0).map(p =>
        <div key={p.id}><dt>{receiptMethodLabel(p.mode)} received</dt><dd>{money(p.amount)}</dd></div>)}
      <div className="invoice-receipt-total"><dt>Outstanding</dt><dd>{money(values.due)}</dd></div>
    </dl>
    <small>Service only. The garment belongs to the customer.</small>
  </SalesInvoicePaper>;
}

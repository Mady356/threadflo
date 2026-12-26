"use client";
import { variantLabel } from "@/lib/threadflo/sales-variant";
import type { VisitRecord } from "@/lib/threadflo/sales-visit";
import {
  invoiceDate,
  invoiceLineDisplay,
  invoicePaymentStatus,
  invoiceReceipts,
  receiptLabel,
} from "@/lib/threadflo/sales-invoice-display";
import { invoiceBalance } from "@/lib/threadflo/sales-finance";
import { quantityUnit } from "@/lib/threadflo/quantity-unit";
import {
  originalIssuePayment,
  originalIssueCredit,
  originalCollection,
  issuedReceiptEvents,
} from "@/lib/threadflo/sales-issued-display";
import { groupCartLines } from "@/lib/threadflo/sales-cart";
import { Button, money } from "../ui";
import "./issued-invoice.css";

/** I19/45: immutable issued fields only. The official, authorization-gated PDF
 * remains the export/print source; this screen never re-prices or posts it. */
export function InvoicePreview({
  record,
  issuer,
  location = "",
}: {
  record: VisitRecord;
  issuer: string;
  location?: string;
}) {
  if (retailInvoicePreview(record))
    return (
      <RetailInvoicePreview
        record={record}
        issuer={issuer}
        location={location}
      />
    );
  const doc = record.document.document,
    reference =
      record.invoice_number || String(doc.h.issued_invoice_number || "Invoice"),
    received = originalIssuePayment(record),
    credit = originalIssueCredit(record),
    savedIssuer = issuedReceiptEvents(record).find((e) =>
      originalCollection(e.document),
    )?.document?.snapshot.issuer,
    discount = Number(doc.h.discount_ch || 0),
    separate =
      discount > 0 &&
      doc.lines.every((l) => invoiceLineDisplay(record, l).beforeBillDiscount);
  return (
    <section
      className="tf-issued-preview"
      aria-label="Original issued invoice preview"
      data-figma-node={received === 0 ? "2481:9959" : "2475:9780"}
    >
      <article className="tf-issued-preview-paper">
        <header>
          <h2>{savedIssuer || issuer || "Issuer not recorded"}</h2>
          <small>TAX INVOICE</small>
        </header>
        <h3>{reference}</h3>
        <p className="tf-issued-preview-date">
          Issued {invoiceDate(doc.h.date)}
        </p>
        <p className="tf-issued-preview-customer">
          Bill to · {String(doc.h.customer_name || "Walk-in")}
        </p>
        <div className="tf-issued-preview-columns">
          <span>DESCRIPTION</span>
          <span>AMOUNT</span>
        </div>
        <div className="tf-issued-preview-lines">
          {groupCartLines(doc.lines).map((group) => {
            const line = group[0],
              quantity = group.reduce((n, l) => n + Number(l.qty), 0),
              amounts = group.map((l) => invoiceLineDisplay(record, l).amount),
              amount = amounts.some((a) => a === undefined)
                ? undefined
                : amounts.reduce<number>(
                    (n, a) => n + Math.round(Number(a) * 100),
                    0,
                  ) / 100;
            return (
              <div key={line.id}>
                <span>
                  {[line.name, variantLabel(line.variant)].filter(Boolean).join(" · ")} ×
                  {quantity}
                </span>
                <strong>{amount === undefined ? "—" : money(amount)}</strong>
              </div>
            );
          })}
          {discount > 0 ? (
            <div>
              <span>
                {separate
                  ? "Wholesale bill discount"
                  : "Bill discount included in total"}
              </span>
              <strong>
                {separate ? "−" : ""}
                {money(discount)}
              </strong>
            </div>
          ) : null}
        </div>
        <div className="tf-issued-preview-total">
          <strong>Total</strong>
          <b>{money(record.total)}</b>
        </div>
        <p className="tf-issued-preview-payment">
          {received === null
            ? "Payment-at-issue details unavailable"
            : credit === null
              ? `${money(received)} received at issue · prior allocations retained`
              : `${money(received)} ${received === 0 ? "received " : ""}at issue · ${money(credit)} credit`}
        </p>
        <p className="tf-issued-preview-note">
          Original issued tax document · rates and HSN/GST captured at issuance.
        </p>
      </article>
    </section>
  );
}
export function InvoicePreviewFooter({
  record,
  share,
}: {
  record: VisitRecord;
  share: () => void;
}) {
  const retail = retailInvoicePreview(record);
  return (
    <footer className="sales-v2-service-record-footer sales-v2-record-task-footer tf-issued-preview-footer">
      <strong>
        {record.invoice_number ||
          String(
            record.document.document.h.issued_invoice_number || "Invoice",
          )}{" "}
        · {retail ? money(record.total) : "document preview"}
      </strong>
      <Button variant="primary" onClick={share}>
        {retail ? "Share" : "Share / print invoice"}
      </Button>
      <small>
        {retail
          ? "Recorded once · receipts linked to this invoice"
          : "Preview only · no customer communication or printing occurs here"}
      </small>
    </footer>
  );
}

/** N31 is the immutable retail record, not the wholesale paper preview. No
 * catalogue/master price, inferred receipt, or mutable checkout is used. */
export function retailInvoicePreview(record: VisitRecord) {
  return (
    String(record.document.document.h.sale_type).toLowerCase() === "retail" &&
    record.document.document.lines.every(
      (line) => !line.serviceOnly && !line.sourceSalesOrderId,
    )
  );
}
function RetailInvoicePreview({
  record,
  issuer,
  location,
}: {
  record: VisitRecord;
  issuer: string;
  location: string;
}) {
  const doc = record.document.document,
    h = doc.h,
    reference =
      record.invoice_number || String(h.issued_invoice_number || "Invoice"),
    groups = groupCartLines(doc.lines),
    receipts = invoiceReceipts(record),
    quantity = doc.lines.reduce((sum, line) => sum + Number(line.qty), 0),
    counted = doc.lines.every((line) => quantityUnit(line.unit) === "pcs"),
    sourceIssuer =
      issuedReceiptEvents(record).find((event) =>
        originalCollection(event.document),
      )?.document?.snapshot.issuer || issuer;
  return (
    <section
      className="sales-v2-invoice-record tf-retail-issued-preview"
      aria-label="Original issued invoice preview"
      data-figma-node="2488:16357"
    >
      <span className="tf-retail-preview-caption">Preview · read-only</span>
      <header className="sales-v2-service-record-heading">
        <div>
          <h2>{reference}</h2>
          <small>{invoicePaymentStatus(record)}</small>
        </div>
        <p>
          {String(h.customer_name || "Walk-in")}
          {h.mobile ? ` · •••• ${String(h.mobile).slice(-4)}` : ""}
        </p>
        <small>Issued {invoiceDate(h.date)}</small>
      </header>
      <div className="sales-v2-service-record-items">
        <h3>Items</h3>
        <span>
          {counted
            ? `${quantity} ${quantity === 1 ? "piece" : "pieces"}`
            : `${doc.lines.length} invoice ${doc.lines.length === 1 ? "line" : "lines"}`}
        </span>
      </div>
      {groups.map((group) => {
        const line = group[0],
          qty = group.reduce((sum, row) => sum + Number(row.qty), 0),
          values = group.map((row) => invoiceLineDisplay(record, row).amount),
          amount = values.some((value) => value === undefined)
            ? undefined
            : values.reduce<number>(
                (sum, value) => sum + Math.round(Number(value) * 100),
                0,
              ) / 100,
          rate =
            line.rate !== undefined &&
            line.rate !== "" &&
            Number.isFinite(Number(line.rate))
              ? money(Number(line.rate))
              : "Rate not recorded";
        return (
          <div key={line.id} className="sales-v2-service-record-line">
            <strong>
              {line.name || line.code || "Item details unavailable"}
            </strong>
            <b>{amount === undefined ? "—" : money(amount)}</b>
            <small>
              {variantLabel(line.variant) || String(line.code || "")} · {qty} × {rate}
            </small>
          </div>
        );
      })}
      <div className="sales-v2-service-record-row">
        <span>Invoice total</span>
        <strong>{money(record.total)}</strong>
      </div>
      {[...receipts.received, ...receipts.applied, ...receipts.other].map(
        (receipt) => (
          <div key={receipt.id} className="sales-v2-service-record-row">
            <span>{receiptLabel(receipt)}</span>
            <strong>{money(Number(receipt.amount))}</strong>
          </div>
        ),
      )}
      <div className="sales-v2-service-record-row">
        <span>Outstanding</span>
        <strong>{money(invoiceBalance(record))}</strong>
      </div>
      <div className="sales-v2-service-record-source">
        <p>
          Retail sale ·{" "}
          {[
            ...new Set(
              doc.lines.map((line) => line.name || line.code).filter(Boolean),
            ),
          ].join(" / ") || "Item details unavailable"}
        </p>
        <span>{[sourceIssuer, location].filter(Boolean).join(" · ")}</span>
      </div>
    </section>
  );
}

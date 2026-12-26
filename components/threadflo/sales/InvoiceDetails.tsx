"use client";
import { variantLabel } from "@/lib/threadflo/sales-variant";

import Link from "next/link";
import type { VisitRecord } from "@/lib/threadflo/sales-visit";
import {
  invoiceDate,
  invoiceLineDisplay,
} from "@/lib/threadflo/sales-invoice-display";
import { money } from "../ui";

/** I05 is a read-only view of the issued snapshot, never a new tax calculation. */
export function InvoiceDetails({
  record,
  location,
  onPreview,
}: {
  record: VisitRecord;
  location: string;
  onPreview?: () => void;
}) {
  const doc = record.document.document,
    reference =
      record.invoice_number || String(doc.h.issued_invoice_number || "Invoice"),
    separateDiscount = doc.lines.every(
      (line) => invoiceLineDisplay(record, line).beforeBillDiscount,
    );
  return (
    <section
      className="sales-v2-invoice-details"
      aria-label="Immutable invoice details"
      data-figma-node="2475:9248"
    >
      <header>
        <h2>
          {reference} · {String(doc.h.customer_name || "Walk-in")}
        </h2>
        <p>
          {[
            `Issued ${invoiceDate(doc.h.date)}`,
            String(doc.h.sale_type || "Retail"),
            location,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </header>
      <h3>Issued invoice lines</h3>
      <div className="sales-v2-immutable-lines">
        {doc.lines.map((line) => {
          const display = invoiceLineDisplay(record, line);
          return (
            <div key={line.id}>
              <span>
                {[line.name, variantLabel(line.variant)].filter(Boolean).join(" · ")} ×
                {line.qty}
              </span>
              <strong>
                {display.amount === undefined ? "—" : money(display.amount)}
              </strong>
            </div>
          );
        })}
      </div>
      {Number(doc.h.discount_ch) > 0 ? (
        <div className="sales-v2-immutable-discount">
          <span>
            {separateDiscount
              ? "Bill discount"
              : "Bill discount included in total"}
          </span>
          <strong>
            {separateDiscount ? "−" : ""}
            {money(Number(doc.h.discount_ch))}
          </strong>
        </div>
      ) : null}
      <aside className="sales-v2-immutable-tax">
        <strong>Tax classification · recorded at issue</strong>
        <p>
          HSN/GST and place of supply are retained on the original issued
          invoice. Do not invent or recalculate a rate in this view.
        </p>
      </aside>
      <div className="sales-v2-immutable-total">
        <span>Invoice total</span>
        <strong>{money(record.total)}</strong>
      </div>
      {onPreview ? (
        <button
          type="button"
          className="sales-v2-record-option"
          onClick={onPreview}
        >
          <span>Open the invoice</span>
          <span aria-hidden="true">›</span>
        </button>
      ) : (
        <Link
          className="sales-v2-record-option"
          href={`/print/sales-visit/${record.id}`}
        >
          <span>Open the invoice</span>
          <span aria-hidden="true">›</span>
        </Link>
      )}
    </section>
  );
}

export function InvoiceDetailsFooter({ record }: { record: VisitRecord }) {
  const reference =
    record.invoice_number ||
    String(record.document.document.h.issued_invoice_number || "Invoice");
  return (
    <footer className="sales-v2-service-record-footer sales-v2-record-task-footer">
      <strong>
        {reference} · {money(record.total)} recorded
      </strong>
      <Link
        className="tf-button tf-primary"
        href={`/print/sales-visit/${record.id}`}
      >
        Preview issued document
      </Link>
      <small>Items, rates, taxes and totals cannot be edited in place</small>
    </footer>
  );
}

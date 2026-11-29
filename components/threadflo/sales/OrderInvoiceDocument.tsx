"use client";

import { useState } from "react";
import type { OrderInvoicePage } from "@/lib/threadflo/sales-order-invoices";
import type { VisitRecord } from "@/lib/threadflo/sales-visit";
import {
  issuedReceiptEvents,
  originalCollection,
  verifiedOrderFunding,
} from "@/lib/threadflo/sales-issued-display";
import { invoiceLineDisplay } from "@/lib/threadflo/sales-invoice-display";
import { PrimaryActionBar } from "../foundation";
import { Button, money, TaskHeader } from "../ui";
import { InvoiceShare } from "./InvoiceShare";

export function orderInvoiceDocumentValues(
  record: VisitRecord,
  source: OrderInvoicePage,
) {
  const row = source.invoices.find((invoice) => invoice.id === record.id);
  const funding = verifiedOrderFunding(record, source);
  if (!row || !funding || Boolean(row.custom) === Boolean(row.ready))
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
  return {
    reference: row.reference,
    customer: String(h.customer_name || source.order.customer.name),
    order: source.order.reference,
    issuer:
      receipts[0]?.document?.snapshot.issuer ||
      String(h.seller_name || "Issuer not recorded"),
    description: row.custom
      ? "Finished " + products.replace(/^Custom\b/, "custom")
      : "Ready-made pieces",
    subtotal: subtotal / 100,
    funding,
    handover:
      row.handed === 0
        ? "Handover pending."
        : row.handed === row.quantity
          ? "Handed over."
          : row.handed +
            " handed over · " +
            (row.quantity - row.handed) +
            " awaiting handover.",
    custom: Boolean(row.custom),
  };
}

export function OrderInvoiceDocument({
  record,
  values,
  onBack,
}: {
  record: VisitRecord;
  values: NonNullable<ReturnType<typeof orderInvoiceDocumentValues>>;
  onBack: () => void;
}) {
  const [sharing, setSharing] = useState(false);
  const [message, setMessage] = useState("");
  const row = (label: string, value: string, total = false) => (
    <div key={label} className={total ? "invoice-receipt-total" : undefined}>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
  return (
    <section
      className="sales-v2-collection-task invoice-receipt-summary sales-return-document order-invoice-document"
      data-figma-node={values.custom ? "2960:32666" : "2960:32404"}
    >
      <TaskHeader
        title="Sales invoice"
        context={values.reference}
        onBack={onBack}
        backIcon="invoice-wholesale"
      />
      <div className="invoice-receipt-body">
        <article>
          <p>{values.issuer}</p>
          <h2>Sales invoice · {values.reference}</h2>
          <dl>
            {row("Customer", values.customer)}
            {row("Sales Order", values.order)}
            {row(values.description, money(values.subtotal))}
            {row("Invoice total", money(record.total), true)}
            {values.funding.advance > 0 &&
              row("Advance applied", money(values.funding.advance))}
            {values.funding.methods.map(({ method, amount }) =>
              row(method + " received", money(amount)),
            )}
            {row("Outstanding", money(values.funding.due), true)}
          </dl>
          <small>{values.handover}</small>
        </article>
        {message && <p role="status">{message}</p>}
      </div>
      <PrimaryActionBar>
        <Button variant="primary" onClick={() => setSharing(true)}>
          Share invoice
        </Button>
        <Button onClick={onBack}>Done</Button>
      </PrimaryActionBar>
      <InvoiceShare
        record={record}
        hideFooter
        open={sharing}
        onOpenChange={setSharing}
        onDone={setMessage}
      />
    </section>
  );
}

"use client";

import { useState } from "react";
import type { VisitRecord } from "@/lib/threadflo/sales-visit";
import type { orderInvoiceDocumentValues } from "@/lib/threadflo/sales-issued-display";
import { PrimaryActionBar } from "../foundation";
import { Button, money, TaskHeader } from "../ui";
import { InvoiceShare } from "./InvoiceShare";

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
      data-figma-node={values.combined ? "2957:29452" : values.custom ? "2960:32666" : "2960:32404"}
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
            {values.itemRows.map(item => row(item.label, money(item.amount)))}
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

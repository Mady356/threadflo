"use client";

import { useState, type ReactNode } from "react";
import type { VisitRecord } from "@/lib/threadflo/sales-visit";
import { PrimaryActionBar } from "../foundation";
import { Button, TaskHeader } from "../ui";
import { InvoiceShare } from "./InvoiceShare";

export function SalesInvoicePaper({
  record,
  node,
  reference,
  issuer,
  context = reference,
  heading,
  serviceOnly = false,
  onBack,
  onPreview,
  children,
}: {
  record: VisitRecord;
  node: string;
  reference: string;
  issuer: string;
  context?: string;
  heading?: string;
  serviceOnly?: boolean;
  onBack: () => void;
  onPreview?: () => void;
  children: ReactNode;
}) {
  const [sharing, setSharing] = useState(false);
  const [message, setMessage] = useState("");
  return (
    <section
      className="sales-v2-collection-task invoice-receipt-summary sales-return-document order-invoice-document"
      aria-label={serviceOnly ? "Issued service invoice" : "Issued invoice"}
      data-figma-node={node}
    >
      <TaskHeader
        title="Sales invoice"
        context={context}
        onBack={onBack}
        backIcon="invoice-wholesale"
      />
      <div className="invoice-receipt-body">
        <article>
          <p>{issuer}</p>
          <h2>{heading ?? ((serviceOnly ? "Service invoice" : "Sales invoice") + " · " + reference)}</h2>
          {children}
          <a className="tf-inline-add-action" href={`/print/sales-visit/${record.id}`} target="_blank" rel="noreferrer">Open or print PDF ›</a>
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
        serviceOnly={serviceOnly}
        hideFooter
        open={sharing}
        onOpenChange={setSharing}
        onDone={setMessage}
        onPreview={onPreview}
      />
    </section>
  );
}

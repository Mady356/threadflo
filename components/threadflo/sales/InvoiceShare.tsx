"use client";
import { useState } from "react";
import Link from "next/link";
import type { VisitRecord } from "@/lib/threadflo/sales-visit";
import { salesVisitShareAdapter } from "@/lib/share/adapters/sales-visit";
import { ShareButton } from "@/components/share/ShareSheet";
import { PrintDocumentButton } from "@/components/bridge/PrintDocumentButton";
import { Button, Sheet, money } from "../ui";
export function InvoiceShare({
  record,
  onDone,
  serviceOnly = false,
}: {
  record: VisitRecord;
  onDone: (message: string) => void;
  serviceOnly?: boolean;
}) {
  const [open, setOpen] = useState(false),
    reference =
      record.invoice_number ||
      String(record.document.document.h.issued_invoice_number || "Invoice");
  return (
    <>
      <footer
        className={
          serviceOnly
            ? "sales-v2-service-record-footer"
            : "wf-action-bar wf-invoice-share"
        }
      >
        <strong>
          {reference} · {money(record.total)}
        </strong>
        <Button variant="primary" onClick={() => setOpen(true)}>
          Share
        </Button>
        <small>
          {serviceOnly
            ? "Recorded once · receipts linked to this invoice"
            : "Document, print and sharing options"}
        </small>
      </footer>
      {open ? (
        <Sheet title="Share invoice" onClose={() => setOpen(false)}>
          <div className="wf-invoice-share-options">
            <small>
              {reference} ·{" "}
              {String(record.document.document.h.customer_name || "Walk-in")}
            </small>
            <section className="wf-review-card wf-tax-callout">
              <strong>Invoice {reference}</strong>
              <small>
                {record.lines?.reduce((sum, line) => sum + line.quantity, 0) ||
                  0}{" "}
                pieces · {money(record.total)}
              </small>
            </section>
            <Link
              className="tf-button"
              href={`/print/sales-visit/${record.id}`}
              target="_blank"
            >
              Preview invoice ›
            </Link>
            <PrintDocumentButton source="sale" id={record.id} />
            <a
              className="tf-button"
              href={`/api/sales/visits/${record.id}/invoice`}
              download
            >
              Save PDF
            </a>
            <ShareButton
              label="Share with customer"
              adapter={() => salesVisitShareAdapter(record)}
              onDone={onDone}
            />
            <p className="wf-caption">
              Sharing starts only when staff select an option. Opening this
              sheet does not issue, print or send the invoice.
            </p>
          </div>
        </Sheet>
      ) : null}
    </>
  );
}

"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import type { VisitRecord } from "@/lib/threadflo/sales-visit";
import { salesVisitShareAdapter } from "@/lib/share/adapters/sales-visit";
import { ShareButton } from "@/components/share/ShareSheet";
import { PrintDocumentButton } from "@/components/bridge/PrintDocumentButton";
import { Button, Sheet, money } from "../ui";
import { invoiceBalance } from "@/lib/threadflo/sales-finance";
import {
  originalIssuePayment,
  issuedQuantityText,
} from "@/lib/threadflo/sales-issued-display";
import "./issued-invoice.css";
import { downloadFiles } from "@/lib/share/native";
import { fileSafe } from "@/lib/share/filename";
export function InvoiceShare({
  record,
  onDone,
  serviceOnly = false,
  open: controlledOpen,
  onOpenChange,
  hideFooter = false,
  onPreview,
  accountContext = false,
}: {
  record: VisitRecord;
  onDone: (message: string) => void;
  serviceOnly?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  hideFooter?: boolean;
  onPreview?: () => void;
  accountContext?: boolean;
}) {
  const [localOpen, setLocalOpen] = useState(false),
    open = controlledOpen ?? localOpen,
    setOpen = onOpenChange ?? setLocalOpen,
    reference =
      record.invoice_number ||
      String(record.document.document.h.issued_invoice_number || "Invoice");
  const [exportError, setExportError] = useState(""),
    [saving, setSaving] = useState(false);
  const exportRequest = useRef<AbortController | null>(null);
  useEffect(() => {
    setExportError("");
    setSaving(false);
    return () => exportRequest.current?.abort();
  }, [record.id, open]);
  async function savePdf() {
    if (exportRequest.current && !exportRequest.current.signal.aborted) return;
    const request = new AbortController();
    exportRequest.current = request;
    setSaving(true);
    setExportError("");
    try {
      const response = await fetch(`/api/sales/visits/${record.id}/invoice`, {
        cache: "no-store",
        signal: request.signal,
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw Error(
          typeof body.error === "string"
            ? body.error
            : "The original PDF could not be loaded. Retry without posting again.",
        );
      }
      if (
        response.headers.get("content-type")?.split(";")[0] !==
        "application/pdf"
      )
        throw Error(
          "The original PDF could not be verified. Retry without posting again.",
        );
      const bytes = await response.arrayBuffer();
      if (new TextDecoder().decode(bytes.slice(0, 5)) !== "%PDF-")
        throw Error(
          "The original PDF could not be verified. Retry without posting again.",
        );
      if (!request.signal.aborted)
        downloadFiles([
          new File([bytes], `Sale-${fileSafe(reference)}.pdf`, {
            type: "application/pdf",
          }),
        ]);
    } catch (reason) {
      if (!request.signal.aborted)
        setExportError(
          reason instanceof Error
            ? reason.message
            : "The original PDF could not be loaded. Retry without posting again.",
        );
    } finally {
      if (exportRequest.current === request) {
        exportRequest.current = null;
        if (!request.signal.aborted) setSaving(false);
      }
    }
  }
  return (
    <>
      {!hideFooter ? (
        <footer className="sales-v2-service-record-footer">
          <strong>
            {reference} · {money(record.total)}
          </strong>
          <Button variant="primary" onClick={() => setOpen(true)}>
            Share
          </Button>
          <small>Recorded once · receipts linked to this invoice</small>
        </footer>
      ) : null}
      {open ? (
        <div
          className={`tf-issued-share${exportError ? " tf-issued-share-error" : ""}${accountContext && invoiceBalance(record) > 0 ? " tf-issued-share-account-unpaid" : ""}`}
          data-figma-node={
            accountContext && invoiceBalance(record) > 0
              ? "2488:16282"
              : originalIssuePayment(record) === 0
                ? "2481:9900"
                : invoiceBalance(record) > 0
                  ? "2481:9407"
                  : "2475:9742"
          }
        >
          <Sheet title="Share invoice" onClose={() => setOpen(false)}>
            <div className="tf-issued-share-options">
              <small>
                {reference} ·{" "}
                {String(record.document.document.h.customer_name || "Walk-in")}
              </small>
              <section className="tf-issued-share-summary">
                <strong>Sales invoice {reference}</strong>
                <small>
                  {serviceOnly
                    ? `${record.document.document.lines.length} services`
                    : issuedQuantityText(record)}{" "}
                  · {money(record.total)} ·{" "}
                  {invoiceBalance(record) <= 0
                    ? "Paid"
                    : originalIssuePayment(record) === 0
                      ? "full credit"
                      : `${money(invoiceBalance(record))} due`}
                </small>
              </section>
              {onPreview ? (
                <Button
                  variant="navigation"
                  className="tf-issued-share-option"
                  onClick={() => {
                    setOpen(false);
                    onPreview();
                  }}
                >
                  Preview issued invoice <span aria-hidden="true">›</span>
                </Button>
              ) : (
                <Link
                  className="tf-button tf-issued-share-option"
                  href={`/print/sales-visit/${record.id}`}
                  target="_blank"
                >
                  Preview issued invoice <span aria-hidden="true">›</span>
                </Link>
              )}
              <PrintDocumentButton
                source="sale"
                id={record.id}
                className="tf-button tf-issued-share-option"
                label="Print via Bridge"
              />
              <Button
                variant="navigation"
                className="tf-issued-share-option"
                disabled={saving}
                onClick={() => void savePdf()}
              >
                {saving ? "Opening original PDF…" : "Save invoice PDF"}{" "}
                <span aria-hidden="true">›</span>
              </Button>
              {exportError ? (
                <p role="alert" className="sales-v2-caption">
                  {exportError}
                </p>
              ) : null}
              <ShareButton
                label="Share with customer"
                className="tf-issued-share-option"
                adapter={() => salesVisitShareAdapter(record)}
                onDone={onDone}
              />
              <p className="tf-issued-share-caption">
                Choose an option explicitly. Nothing is sent to the customer
                automatically. Native share and print depend on device
                integration.
              </p>
            </div>
          </Sheet>
        </div>
      ) : null}
    </>
  );
}

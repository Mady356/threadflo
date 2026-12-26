"use client";
import dynamic from "next/dynamic";
import { useEffect, useMemo, useState } from "react";
import {
  ShareSheet,
  recordShareAudit,
  type ShareAdapter,
} from "@/components/share/ShareSheet";
import { preparePurchaseShare } from "@/lib/threadflo/purchase-share";
import type { VoucherDocument } from "@/lib/threadflo/voucher-config";
import { calculate } from "@/lib/threadflo/voucher-config";
import { invoiceInterstate } from "@/lib/threadflo/purchase-invoice";
import { receiptInvoicedSummary } from "@/lib/threadflo/purchase-receiving";
import { documentDate, PurchaseDocumentSummary } from "../retail/PurchaseDocumentActions";
import { PrimaryActionBar } from "../foundation";
import { ProductionFlow } from "../production/ProductionFlow";
import { Button, TaskHeader } from "../ui";

const PdfPreview = dynamic(() => import("./InvoicePdfPreview"), { ssr: false });

export function HistoricalPurchaseInvoice({
  id,
  document,
  onClose,
}: {
  id: string;
  document: VoucherDocument;
  onClose: () => void;
}) {
  const [prepared, setPrepared] = useState<{ file: File; url: string } | null>(
    null,
  );
  const [error, setError] = useState(""),
    [retry, setRetry] = useState(0),
    [sharing, setSharing] = useState(false);
  useEffect(() => {
    let active = true,
      url = "";
    setError("");
    setPrepared(null);
    void (async () => {
      await recordShareAudit(
        { sourceType: "purchase", sourceId: id },
        "document",
        { phase: "prepared", format: "pdf", files: 1 },
      );
      if (!active) return;
      const { invoice } = await preparePurchaseShare(
        document,
        false,
        new Map(),
        false,
      );
      if (!active) return;
      url = URL.createObjectURL(invoice);
      setPrepared({ file: invoice, url });
    })().catch((reason) => {
      if (active)
        setError(
          reason instanceof Error
            ? reason.message
            : "The saved invoice could not be prepared.",
        );
    });
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [id, document, retry]);
  const adapter = useMemo<ShareAdapter | null>(
    () =>
      prepared && {
        request: { sourceType: "purchase", sourceId: id },
        title: "Share invoice",
        options: [
          {
            id: "invoice",
            label: "Purchase invoice",
            detail: prepared.file.name,
            intent: "document",
            kind: "file",
            defaultSelected: true,
          },
        ],
        prepare: async () => ({
          title: "Purchase invoice",
          files: [prepared.file],
          format: "pdf",
        }),
      },
    [id, prepared],
  );
  return (
    <ProductionFlow
      label="Purchase invoice"
      onClose={onClose}
      className="purchase-archive-document"
    >
      <TaskHeader
        title="Purchase invoice"
        onBack={onClose}
        backLabel="Back to purchase details"
      />
      <div className="purchase-archive-pages">
        {!error && <PurchaseDocumentSummary
          title={String(document.h.supplier_name || "Supplier")}
          detail={[document.h.vchr || document.h.bill_no, documentDate(document.h.date), `${document.lines.length} ${document.lines.length === 1 ? "item" : "items"}`, receiptInvoicedSummary(document)].filter(Boolean).join(" · ")}
          amount={calculate(document, invoiceInterstate(document)).net}
          url={prepared?.url}
        />}
        {prepared ? (
          <PdfPreview src={prepared.url} label="Saved purchase invoice PDF" openLink={false} />
        ) : error ? (
          <div role="alert">
            <p>{error}</p>
            <Button onClick={() => setRetry((n) => n + 1)}>
              Retry invoice
            </Button>
          </div>
        ) : (
          <p role="status">Preparing invoice…</p>
        )}
      </div>
      <PrimaryActionBar flow>
        <Button
          variant="primary"
          disabled={!prepared}
          onClick={() => setSharing(true)}
        >
          Share invoice
        </Button>
        <Button onClick={onClose}>
          Done
        </Button>
      </PrimaryActionBar>
      {sharing && adapter && (
        <ShareSheet adapter={adapter} onClose={() => setSharing(false)} />
      )}
    </ProductionFlow>
  );
}

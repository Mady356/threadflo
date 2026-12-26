"use client";
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { Button, TaskHeader, money, NavigationAction } from "../ui";
import { PrimaryActionBar } from "../foundation";
import { PurchaseDocumentActions, PurchaseDocumentSummary } from "./PurchaseDocumentActions";
import { ProductionFlow } from "../production/ProductionFlow";
import { purchaseReturnPDF } from "@/lib/threadflo/purchase-return-pdf";
import { purchaseLinkedPDF } from "@/lib/threadflo/purchase-linked-pdf";
import { downloadFiles, handOff } from "@/lib/share/native";
const PdfPreview = dynamic(
  () => import("../purchase-entry/InvoicePdfPreview"),
  { ssr: false },
);
export function PurchaseLinkedShare({
  purchaseId,
  recordId,
  kind,
  documentPreview = false,
  onClose,
}: {
  purchaseId: string;
  recordId: string;
  kind: "return" | "adjustment";
  documentPreview?: boolean;
  onClose: () => void;
}) {
  const [file, setFile] = useState<File | null>(null),
    [selected, setSelected] = useState(true),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [retry, setRetry] = useState(0),
    [url, setUrl] = useState(""),
    [summary, setSummary] = useState<{ title: string; detail: string; amount?: number } | null>(null);
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    setError("");
    setFile(null);
    void (async () => {
      const response = await fetch(
          kind === "return"
            ? `/api/purchase-invoices/return-batch?id=${encodeURIComponent(recordId)}`
            : `/api/purchase-invoices/adjustments?purchase=${encodeURIComponent(purchaseId)}`,
          { signal: controller.signal, cache: "no-store" },
        ),
        body = await response.json();
      if (!response.ok) throw Error(body.error);
      let prepared: File;
      if (kind === "return") {
        if (
          !body.display ||
          body.purchase_id !== purchaseId ||
          body.display.intent?.id !== recordId
        )
          throw Error(
            "The saved return source is unavailable for this purchase.",
          );
        const creditStatus = body.creditNote
          ? `${body.creditNote.reference} · ${money(body.creditNote.amount)} · linked (not settlement)`
          : "Awaiting";
        // The same saved lines and tax totals the PDF is built from.
        const { plan: source, intent } = body.display,
          units = new Map<string, number>();
        for (const row of intent.lines) {
          const unit = source.items.find((item: any) => item.id === row.itemId)?.unit || "pcs";
          units.set(unit, (units.get(unit) || 0) + Number(row.quantity));
        }
        const quantity = [...units].map(([unit, qty]) => `${Number(qty.toFixed(3))} ${unit}`).join(" · "),
          amount = intent.lines.reduce((sum: number, row: any) => sum + Number(row.value?.total), 0);
        if (active) setSummary({
          title: `Return to ${source.supplier || "supplier"}`,
          detail: [quantity, `from ${source.reference || source.invoice}`].filter(Boolean).join(" · "),
          amount: Number.isFinite(amount) ? amount : undefined,
        });
        prepared = await purchaseReturnPDF(
          body.display,
          body.accounting || "Status unavailable",
          creditStatus,
        );
      } else {
        const record = body.adjustments.find((row: any) => row.id === recordId);
        if (!record) throw Error("Saved correction unavailable.");
        const rows: [string, string][] = [
          ["Supplier", String(body.document.h.supplier_name || "Supplier")],
          ["Original invoice", String(body.document.h.bill_no || "")],
          ["Correction date", record.accounting_date],
          ["Reason", record.reason],
          ["Amount adjustment", money(record.total_delta)],
          ["Stock movement", "None"],
          [
            "Accounting",
            (
              {
                needs_attention: "Needs attention",
                queued: "Queued",
                acknowledged: "Acknowledged",
                paused: "Paused",
              } as Record<string, string>
            )[record.accounting_status] || "Status unavailable",
          ],
        ];
        prepared = await purchaseLinkedPDF("Amount adjustment", recordId, rows);
      }
      if (active) setFile(prepared);
    })().catch((failure) => {
      if (active && !controller.signal.aborted) setError(failure.message);
    });
    return () => {
      active = false;
      controller.abort();
    };
  }, [purchaseId, recordId, kind, retry]);
  useEffect(() => {
    if (!file) { setUrl(""); return; }
    const url = URL.createObjectURL(file);
    setUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  if (documentPreview)
    return (
      <ProductionFlow
        label="Return document"
        onClose={onClose}
        className="purchase-return-document"
      >
        <TaskHeader title="Return document" onBack={onClose} />
        <div className="purchase-document-pages">
          {summary && !error ? <PurchaseDocumentSummary {...summary} url={url || undefined} /> : null}
          {url ? (
            <PdfPreview key={url} src={url} label="Purchase return PDF" openLink={false} />
          ) : error ? (
            <div role="alert">
              {error}
              <Button onClick={() => setRetry((n) => n + 1)}>
                Retry preparation
              </Button>
            </div>
          ) : (
            <p role="status">Preparing saved return…</p>
          )}
        </div>
        <PurchaseDocumentActions kind="return" file={file} previewUrl={url} onDone={onClose} />
      </ProductionFlow>
    );
  return (
    <ProductionFlow
      label={kind === "return" ? "Share return" : "Share adjustment"}
      onClose={onClose}
    >
      <TaskHeader
        title={kind === "return" ? "Share return" : "Share adjustment"}
        context="Select individual files"
        onBack={onClose}
      />
      <div
        className="purchase-return-content purchase-return-focused"
        data-figma-node={kind === "return" ? "2387:8239" : "2387:8254"}
      >
        <section className="purchase-return-summary">
          <strong>Documents</strong>
          <small>Selected</small>
          <div className="purchase-financial-row">
            <label>
              <input
                type="checkbox"
                checked={selected}
                onChange={(event) => setSelected(event.target.checked)}
              />
              {kind === "return" ? "Return record" : "Amount adjustment"}
            </label>
            {url ? (
              <a href={url} target="_blank" rel="noopener noreferrer">
                Preview
              </a>
            ) : null}
          </div>
        </section>
        <small>
          Each selected document and photo is shared as its own file.
        </small>
        <NavigationAction
          disabled={!file}
          onClick={() => file && downloadFiles([file])}
        >
          <span>Print / Save PDF</span>
          <span>Open</span>
        </NavigationAction>
        {!file && !error ? <p role="status">Preparing saved record…</p> : null}
        {error ? (
          <p role="alert">
            {error}
            <Button
              variant="navigation"
              onClick={() => setRetry((value) => value + 1)}
            >
              Retry preparation
            </Button>
          </p>
        ) : null}
        {notice ? <p role="status">{notice}</p> : null}
      </div>
      <PrimaryActionBar flow>
        <Button
          variant="primary"
          disabled={!file || !selected}
          onClick={() => {
            if (file)
              void handOff(
                {
                  files: [file],
                  title:
                    kind === "return"
                      ? "Purchase return record"
                      : "Amount adjustment",
                  text: "",
                },
                { withText: false },
              ).then((outcome) =>
                setNotice(
                  outcome.status === "shared"
                    ? "Sharing opened. Delivery is not confirmed."
                    : outcome.status === "cancelled"
                      ? "Sharing cancelled."
                      : outcome.reason,
                ),
              );
          }}
        >
          Share selected files
        </Button>
      </PrimaryActionBar>
    </ProductionFlow>
  );
}

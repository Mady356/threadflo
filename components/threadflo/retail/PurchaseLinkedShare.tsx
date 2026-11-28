"use client";
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { Button, TaskHeader, Sheet, money, NavigationAction } from "../ui";
import { PrimaryActionBar } from "../foundation";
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
  const [choosingFiles, setChoosingFiles] = useState(false);
  const [file, setFile] = useState<File | null>(null),
    [selected, setSelected] = useState(true),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [retry, setRetry] = useState(0),
    [url, setUrl] = useState("");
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
  const back = () => {
    if (documentPreview && choosingFiles) setChoosingFiles(false);
    else onClose();
  };
  function shareReturn() {
    if (!file) return;
    setChoosingFiles(true);
    setNotice("Choose an app in your device’s share sheet.");
    void handOff(
      { files: [file], title: "Purchase return", text: "" },
      { withText: false },
    )
      .then((outcome) => {
        if (outcome.status === "unsupported" || outcome.status === "failed")
          setNotice(outcome.reason);
        if (outcome.status === "cancelled")
          setNotice(
            "Sharing cancelled. You can save the PDF or return to the document.",
          );
      })
      .catch(() =>
        setNotice(
          "The share sheet could not open. Use the filename to save the PDF.",
        ),
      );
  }
  if (documentPreview)
    return (
      <ProductionFlow
        label="Return document"
        onClose={onClose}
        className="purchase-return-document"
      >
        <TaskHeader title="Return document" onBack={onClose} />
        <div className="purchase-document-pages">
          {url ? (
            <PdfPreview key={url} src={url} label="Purchase return PDF" />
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
        <PrimaryActionBar flow>
          <Button variant="primary" disabled={!file} onClick={shareReturn}>
            Share return
          </Button>
          <Button className="purchase-document-back" onClick={onClose}>Done</Button>
        </PrimaryActionBar>
        {choosingFiles && (
          <Sheet
            compact
            title="Share return"
            className="purchase-return-share-sheet"
            headerAction={<span aria-hidden="true" />}
            onClose={back}
          >
            <a href={url} download={file?.name} title={file?.name}>
              {file?.name}
            </a>
            <p role="status">{notice}</p>
            <Button onClick={back}>Back to return</Button>
          </Sheet>
        )}
      </ProductionFlow>
    );
  return (
    <ProductionFlow
      label={kind === "return" ? "Share return" : "Share adjustment"}
      onClose={back}
    >
      <TaskHeader
        title={kind === "return" ? "Share return" : "Share adjustment"}
        context="Select individual files"
        onBack={back}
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

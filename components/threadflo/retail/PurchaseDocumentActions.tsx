"use client";
import { useEffect, useRef, useState } from "react";
import { recordShareAudit } from "@/components/share/ShareSheet";
import { handOff } from "@/lib/share/native";
import { preparePurchaseShare } from "@/lib/threadflo/purchase-share";
import type { VoucherDocument } from "@/lib/threadflo/voucher-config";
import { PrimaryActionBar } from "../foundation";
import { Button, Sheet, money } from "../ui";
import "./purchase-document-share.css";

type OpenDocument = { file: File; url: string; notice: string };

export function documentDate(value: unknown) {
  const date = new Date(`${value}T12:00:00`);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}
/** The facts at phone size. The document itself is an A4 page and opens as a PDF. */
export function PurchaseDocumentSummary({ title, detail, amount, url, failed }: {
  title: string; detail: string; amount?: number; url?: string; failed?: boolean;
}) {
  return (
    <section className="purchase-document-summary" aria-label="Document summary">
      <strong>{title}</strong>
      <small>{detail}</small>
      <div>
        <b>{typeof amount === "number" && Number.isFinite(amount) ? money(amount) : ""}</b>
        {url ? <a href={url} target="_blank" rel="noopener noreferrer">Open PDF <span aria-hidden="true">›</span></a> : failed ? null : <small>Preparing PDF…</small>}
      </div>
    </section>
  );
}

export function PurchaseDocumentActions({
  kind,
  file,
  onDone,
  purchaseId,
  previewUrl,
}: {
  kind: "invoice" | "return";
  file: File | null;
  onDone: () => void;
  purchaseId?: string;
  previewUrl?: string;
}) {
  const [open, setOpen] = useState<OpenDocument | null>(null);
  const url = open?.url === previewUrl ? undefined : open?.url;
  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url);
    },
    [url],
  );

  function share() {
    if (!file) return;
    const url = previewUrl || URL.createObjectURL(file);
    const attempt = {
      file,
      url,
      notice: "Choose an app in your device’s share sheet.",
    };
    setOpen(attempt);
    // Call from the original click. Browsers require user activation for file sharing.
    void handOff(
      { files: [file], title: "Purchase " + kind, text: "" },
      { withText: false },
    ).then((outcome) => {
      if (purchaseId)
        void recordShareAudit(
          { sourceType: "purchase", sourceId: purchaseId },
          "document",
          {
            phase: outcome.status === "failed" ? "failed" : "handoff",
            format: "pdf",
            files: 1,
            outcome: outcome.status,
          },
        ).catch(() => undefined);
      const notice =
        outcome.status === "cancelled"
          ? "Sharing cancelled. You can save the PDF or return to the document."
          : outcome.status === "unsupported" || outcome.status === "failed"
            ? outcome.reason
            : "";
      if (notice)
        setOpen((current) =>
          current === attempt ? { ...current, notice } : current,
        );
    });
  }
  return (
    <>
      <PrimaryActionBar flow>
        <Button variant="primary" disabled={!file} onClick={share}>
          Share {kind}
        </Button>
        <Button
          onClick={onDone}
        >
          Done
        </Button>
      </PrimaryActionBar>
      {open && open.file === file && (
        <Sheet
          compact
          title={"Share " + kind}
          className="purchase-document-share-sheet"
          headerAction={<span aria-hidden="true" />}
          onClose={() => setOpen(null)}
        >
          <a href={open.url} download={open.file.name} title={open.file.name}>
            {open.file.name}
          </a>
          <p role="status">{open.notice}</p>
          <Button onClick={() => setOpen(null)}>Back to {kind}</Button>
        </Sheet>
      )}
    </>
  );
}

export function PurchaseInvoiceActions({
  doc,
  invoice,
  onDone,
  onPrepared,
}: {
  doc: VoucherDocument;
  invoice?: File;
  onDone: () => void;
  onPrepared?: (file: File | null) => void;
}) {
  const [prepared, setPrepared] = useState<{
    doc: VoucherDocument;
    file: File;
  } | null>(null);
  const [error, setError] = useState(""),
    [retry, setRetry] = useState(0);
  const prepareDone = useRef(onPrepared);
  prepareDone.current = onPrepared;
  useEffect(() => {
    let active = true;
    setError("");
    setPrepared(null);
    async function prepare() {
      if (!doc.recordId)
        throw Error(
          "The saved invoice reference is unavailable. Reopen the purchase record.",
        );
      await recordShareAudit(
        { sourceType: "purchase", sourceId: doc.recordId },
        "document",
        {
          phase: "prepared",
          format: "pdf",
          files: 1,
        },
      );
      if (!active) return;
      const file =
        invoice ||
        (await preparePurchaseShare(doc, false, new Map(), false)).invoice;
      if (!active) return;
      setPrepared({ doc, file });
      prepareDone.current?.(file);
    }
    void prepare().catch((failure) => {
      if (!active) return;
      setError(
        failure instanceof Error
          ? failure.message
          : "Unable to prepare the invoice.",
      );
      prepareDone.current?.(null);
    });
    return () => {
      active = false;
    };
  }, [doc, invoice, retry]);
  return (
    <>
      {error && (
        <div role="alert" className="purchase-document-actions-error">
          <span>{error}</span>
          <Button onClick={() => setRetry((n) => n + 1)}>
            Retry preparation
          </Button>
        </div>
      )}
      <PurchaseDocumentActions
        kind="invoice"
        file={prepared?.doc === doc ? prepared.file : null}
        purchaseId={doc.recordId}
        onDone={onDone}
      />
    </>
  );
}

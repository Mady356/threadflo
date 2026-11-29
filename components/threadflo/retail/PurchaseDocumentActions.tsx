"use client";
import { useEffect, useState } from "react";
import { recordShareAudit } from "@/components/share/ShareSheet";
import { handOff } from "@/lib/share/native";
import { preparePurchaseShare } from "@/lib/threadflo/purchase-share";
import type { VoucherDocument } from "@/lib/threadflo/voucher-config";
import { PrimaryActionBar } from "../foundation";
import { Button, Sheet } from "../ui";
import "./purchase-document-share.css";

type OpenDocument = { file: File; url: string; notice: string };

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
          variant={kind === "invoice" ? "navigation" : "secondary"}
          className={kind === "return" ? "purchase-document-back" : "purchase-summary-back"}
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
}: {
  doc: VoucherDocument;
  invoice?: File;
  onDone: () => void;
}) {
  const [prepared, setPrepared] = useState<{
    doc: VoucherDocument;
    file: File;
  } | null>(null);
  const [error, setError] = useState(""),
    [retry, setRetry] = useState(0);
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
      if (active) setPrepared({ doc, file });
    }
    void prepare().catch((failure) => {
      if (active)
        setError(
          failure instanceof Error
            ? failure.message
            : "Unable to prepare the invoice.",
        );
    });
    return () => {
      active = false;
    };
  }, [doc, invoice, retry]);
  return (
    <>
      {error && (
        <div role="alert">
          {error}{" "}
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

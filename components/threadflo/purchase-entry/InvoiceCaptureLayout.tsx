"use client";
import { useEffect, useState, type ReactNode } from "react";
import type { ScanPageRow } from "@/lib/threadflo/purchase-invoice-scan";
import { Button, TaskHeader } from "../ui";
import { PrimaryActionBar } from "../foundation";
import "./invoice-capture.css";
function CapturedPage({
  page,
  index,
  busy,
  onRetake,
  onRemove,
  onReview,
}: {
  page: ScanPageRow;
  index: number;
  busy: boolean;
  onRetake: () => void;
  onRemove: () => void;
  onReview: () => void;
}) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const value = URL.createObjectURL(page.file);
    setUrl(value);
    return () => URL.revokeObjectURL(value);
  }, [page.file]);
  return (
    <article className="purchase-captured-page">
      <button
        type="button"
        className="purchase-page-preview"
        aria-label={`Review captured page ${index + 1}`}
        disabled={busy}
        onClick={onReview}
      >
        {url ? <img src={url} alt="" /> : null}
        <span>
          Captured invoice<small>Captured page {index + 1}</small>
        </span>
      </button>
      <div>
        <Button disabled={busy} onClick={onRetake}>
          Retake
        </Button>
        <Button disabled={busy} onClick={onRemove}>
          Remove
        </Button>
      </div>
    </article>
  );
}
/** Camera pixels and original files are supplied by the existing scanner/outbox. */
export function InvoiceCaptureLayout({
  children,
  pages,
  busy,
  ready,
  error,
  hint,
  unsaved,
  unsavedPreview,
  pendingPhoto,
  reading = false,
  unavailable,
  flash,
  onClose,
  onCapture,
  onRead,
  onUpload,
  onManual,
  onRetake,
  onRemove,
  onReview,
  onRetry,
  onDiscard,
}: {
  children: ReactNode;
  pages: ScanPageRow[];
  busy: boolean;
  ready: boolean;
  error?: string;
  hint?: string;
  unsaved?: boolean;
  unsavedPreview?: ReactNode;
  pendingPhoto?: ReactNode;
  reading?: boolean;
  unavailable?:{message:string;retry:()=>void};
  flash?: ReactNode;
  onClose: () => void;
  onCapture: () => void;
  onRead: () => void;
  onUpload: () => void;
  onManual?: () => void;
  onRetake: (row: string) => void;
  onRemove: (row: string) => void;
  onReview: () => void;
  onRetry?: () => void;
  onDiscard?: () => void;
}) {
  if(unavailable&&!pages.length&&!pendingPhoto&&!unsaved)return <section className="purchase-invoice-camera purchase-invoice-paused" data-figma-node="2387:1550"><TaskHeader title="Camera unavailable" onBack={onClose}/><div className="purchase-invoice-camera-content purchase-reading-paused"><p>Check your camera permission, or use an invoice photo or PDF.</p><Button disabled={busy} onClick={unavailable.retry}>Try camera again</Button>{error?<p role="alert">{error}</p>:null}</div><PrimaryActionBar flow><Button variant="primary" disabled={busy} onClick={onUpload}>Upload invoice</Button><Button disabled={busy} onClick={onManual}>Enter manually</Button></PrimaryActionBar></section>;
  return (
    <section
      className="purchase-invoice-camera"
      data-figma-node={unsaved ? "2387:1564" : reading ? "2387:1405" : pages.length === 3 ? "2387:1251" : pages.length ? "2387:1117" : "2387:1047"}
      data-page-count={pages.length}
    >
      <TaskHeader
        title="Scan invoice"
        onBack={onClose}
        backDisabled={busy || unsaved || Boolean(pendingPhoto)}
        action={flash}
      />
      <div className="purchase-invoice-camera-content">
        <div className="purchase-invoice-viewfinder">
          {children}
          <button
            type="button"
            className="tf-camera-shutter"
            aria-label="Capture invoice page"
            disabled={
              busy || reading || !ready || unsaved || Boolean(pendingPhoto)
            }
            onClick={onCapture}
          />
        </div>
        <Button
          variant="primary"
          disabled={unsaved ? busy || !onRetry : busy || reading || !pages.length || Boolean(pendingPhoto)}
          onClick={unsaved ? onRetry : onRead}
        >
          {unsaved ? "Retry saving" : reading
            ? "Reading invoice…"
            : busy
              ? "Saving original…"
              : "Read invoice"}
        </Button>
        {reading && hint && !unsaved ? <details className="purchase-reading-guidance">
          <summary aria-label="Invoice reading details">{pages.length} {pages.length === 1 ? "page" : "pages"} captured</summary>
          <p role="status">{hint}</p>
        </details> : <small>
          {unsaved ? "Page not saved · retry before reading" : <>{pages.length} {pages.length === 1 ? "page" : "pages"} captured{pages.length > 2 ? " · swipe for more" : ""}</>}
        </small>}
        {error ? <p role="alert">{error}</p> : null}
        {hint && !reading && !unsaved && (pages.length > 0 || pendingPhoto) ? (
          <small className={pages.length && !pendingPhoto ? "sr-only" : undefined} role="status">{hint}</small>
        ) : null}
        {unsaved ? (
          <article className="purchase-captured-page purchase-unsaved-page">
            <div className="purchase-unsaved-source">{unsavedPreview}<span>Unsaved photo<small>Not counted</small></span></div>
            <div><Button disabled={busy} onClick={onDiscard}>Retake</Button><Button disabled={busy} onClick={onDiscard}>Discard</Button></div>
            {hint ? <details><summary>Save details</summary><small>{hint}</small></details> : null}
          </article>
        ) : null}
        {pendingPhoto}
        {pages.length ? (
          <div className="purchase-captured-pages">
            {pages.map((page, index) => (
              <CapturedPage
                key={page.rowId}
                page={page}
                index={index}
                busy={busy || reading}
                onRetake={() => onRetake(page.rowId)}
                onRemove={() => onRemove(page.rowId)}
                onReview={onReview}
              />
            ))}
          </div>
        ) : !unsaved && !pendingPhoto ? (
          <div className="purchase-capture-help">
            <span>Capture every invoice page</span>
            <small role="status">{hint || "Your pages appear here with Retake and Remove."}</small>
          </div>
        ) : null}
      </div>
      <PrimaryActionBar flow>
        <Button disabled={busy} onClick={onUpload}>
          Upload
        </Button>
        <Button disabled={busy} onClick={onManual}>
          Enter manually
        </Button>
      </PrimaryActionBar>
    </section>
  );
}

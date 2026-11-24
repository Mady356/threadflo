"use client";
import { useEffect, useState, type ReactNode } from "react";
import { purchasePhotos } from "@/lib/threadflo/purchase-photo-outbox";
import {
  scanSessionFrom,
  type ScanPageRow,
} from "@/lib/threadflo/purchase-invoice-scan";
import { Button, TaskHeader, Sheet } from "../ui";
import { PrimaryActionBar } from "../foundation";
import { InvoiceCaptureLayout } from "./InvoiceCaptureLayout";
import { InvoiceScanPreview } from "./InvoiceScanPreview";
import { ReadingProgress } from "./ReadingProgress";
import "./invoice-capture.css";
/** Shows retained originals; rendering this view never starts inference or uploads. */
export function InvoiceReading({
  scope,
  file,
  url,
  pdf,
  paused,
  offline,
  uploaded,
  stage,
  error,
  diagnostics,
  onClose,
  onReplace,
  onManual,
  onRetry,
}: {
  scope: string;
  file?: File;
  url?: string;
  pdf: boolean;
  paused: boolean;
  offline: boolean;
  uploaded?: boolean;
  stage?: string;
  error?: string;
  diagnostics?: ReactNode;
  onClose: () => void;
  onReplace: () => void;
  onManual: () => void;
  onRetry: () => void;
}) {
  const [pages, setPages] = useState<ScanPageRow[]>([]),
    [review, setReview] = useState(false);
  useEffect(() => {
    let alive = true;
    void purchasePhotos(scope)
      .then((rows) => {
        const open = scanSessionFrom(rows)?.pages;
        const retained = rows
          .filter(
            (row) => row.lineId === "__invoice__" && row.invoiceFiles?.length,
          )
          .sort((a, b) => b.createdAt - a.createdAt)[0];
        if (alive)
          setPages(
            open?.length
              ? open
              : (retained?.invoiceFiles || []).map((file, index) => ({
                  rowId: `${retained.id}:${index}`,
                  file,
                  page: retained.invoiceScanPages?.[index] || {
                    pageId: `${retained.id}:${index}`,
                    version: 1,
                    corners: null,
                    method: "upload",
                    width: null,
                    height: null,
                    automatic: false,
                    capturedAt: retained.createdAt,
                  },
                })),
          );
      })
      .catch(() => {
        /* The original remains accessible through its retained file/URL. */
      });
    return () => {
      alive = false;
    };
  }, [scope]);
  const source = (
    <InvoiceScanPreview
      file={file || pages[0]?.file}
      url={url}
      pdf={pdf}
      paused={paused}
    />
  );
  return (
    <>
      {paused || offline ? (
        <section
          className="purchase-invoice-camera purchase-invoice-paused"
          data-figma-node="2387:1557"
        >
          <TaskHeader title="Invoice reading paused" onBack={onClose} />
          <div className="purchase-invoice-camera-content purchase-reading-paused">
            <p>
              Your captured pages are still saved on this device. Reading could
              not finish. Retry, review the saved pages, or enter the invoice
              details manually.
            </p>
            {offline ? (
              <p role="status">
                Offline. Reading will resume when you reconnect.
              </p>
            ) : null}
            <Button onClick={() => setReview(true)}>Review saved pages</Button>
          </div>
          <PrimaryActionBar flow>
            <Button variant="primary" disabled={offline} onClick={onRetry}>
              Retry reading
            </Button>
            <Button onClick={onManual}>Enter manually</Button>
          </PrimaryActionBar>
        </section>
      ) : (
        <InvoiceCaptureLayout
          pages={pages}
          reading
          busy={false}
          ready={false}
          onClose={onClose}
          onCapture={() => {}}
          onRead={() => {}}
          onUpload={onReplace}
          onManual={onManual}
          onRetake={() => {}}
          onRemove={() => {}}
          onReview={() => setReview(true)}
          hint={
            stage === "waiting_for_worker"
              ? "Getting ready to read. You can leave and reopen this purchase."
              : "Checking supplier, items and totals. You can leave and reopen this purchase."
          }
        >
          {source}
          <div className="sr-only">
            <ReadingProgress uploaded={uploaded} stage={stage} />
          </div>
        </InvoiceCaptureLayout>
      )}
      {review ? (
        <Sheet title="Saved invoice pages" onClose={() => setReview(false)}>
          {error ? <p role="status">Reading did not finish. Review the saved pages before retrying or entering the details manually.</p> : null}
          <div className="purchase-saved-page-review">
            {pages.length
              ? pages.map((page, index) => (
                  <section key={page.rowId}>
                    <small>
                      Page {index + 1} of {pages.length}
                    </small>
                    <InvoiceScanPreview file={page.file} pdf={false} />
                  </section>
                ))
              : source}
          </div>
          {diagnostics}
          <Button
            variant="navigation"
            onClick={() => {
              setReview(false);
              onReplace();
            }}
          >
            Replace invoice
          </Button>
          <Button onClick={() => setReview(false)}>Done</Button>
        </Sheet>
      ) : null}
    </>
  );
}

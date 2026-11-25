"use client";
import { useState, useEffect } from "react";
import { ZoomIn, RotateCw, FileText, Crop, ChevronLeft, ChevronRight } from "lucide-react";
import dynamic from "next/dynamic";
import type { VoucherDocument } from "@/lib/threadflo/voucher-config";
import { PageCorners } from "@/components/vision/PageCorners";
const Pdf = dynamic(() => import("./InvoicePdfPreview"), {
  ssr: false,
  loading: () => <p>Loading PDF…</p>,
});
export function InvoiceSource({
  doc,
  localFiles,
  readOnly = false,
}: {
  doc: VoucherDocument;
  localFiles?: File[];
  readOnly?: boolean;
}) {
  const [localPages, setLocalPages] = useState<{ url: string; mime: string }[]>(
    [],
  );
  useEffect(() => {
    const pages = (localFiles || []).map((file) => ({
      url: URL.createObjectURL(file),
      mime: file.type,
    }));
    setLocalPages(pages);
    return () => pages.forEach((page) => URL.revokeObjectURL(page.url));
  }, [localFiles]);
  const [page, setPage] = useState(0),
    [rotation, setRotation] = useState(0),
    [zoom, setZoom] = useState(false),
    [corners, setCorners] = useState(""),
    [corrected, setCorrected] = useState(false);
  let pages: { id?: string; url: string; mime?: string }[] = [];
  try {
    pages = JSON.parse(String(doc.h.capture_pages || "[]"));
  } catch {}
  if (localPages.length) pages = localPages;
  if (!pages.length && doc.sourceUrl)
    pages = [
      {
        url: doc.sourceUrl,
        mime: doc.source === "pdf" ? "application/pdf" : "image/jpeg",
      },
    ];
  const current = pages[Math.min(page, pages.length - 1)];
  // Corrections create a new derivative of the saved original; "Read invoice again" reads it.
  if (corners)
    return (
      <PageCorners
        id={corners}
        onSaved={() => setCorrected(true)}
        onClose={() => setCorners("")}
      />
    );
  return (
    <div className={`pe-source${zoom ? " pe-source-zoom" : ""}${readOnly ? " pe-source-readonly" : ""}`}>
      {readOnly && current ? <div className="purchase-original-toolbar">
        <span>Page {page + 1} of {pages.length}</span>
        <button aria-label="Previous invoice page" disabled={!page} onClick={() => setPage(n => n - 1)}><ChevronLeft size={14}/></button>
        <button aria-label="Next invoice page" disabled={page >= pages.length - 1} onClick={() => setPage(n => n + 1)}><ChevronRight size={14}/></button>
        <button aria-pressed={zoom} onClick={() => setZoom(v => !v)}>{zoom ? "Fit" : "Zoom"}</button>
      </div> : null}
      <div
        className="pe-source-frame"
        style={{ transform: `rotate(${rotation}deg)` }}
      >
        {current ? (
          current.mime === "application/pdf" ? (
            <Pdf src={current.url} />
          ) : (
            <img src={current.url} alt={`Original invoice page ${page + 1}`} />
          )
        ) : (
          <p>
            <FileText /> No source document attached.
          </p>
        )}
      </div>
      {!readOnly ? <div className="pe-source-tools">
        <button onClick={() => setZoom((v) => !v)}>
          <ZoomIn size={16} />
          {zoom ? "Fit" : "Zoom"}
        </button>
        <button onClick={() => setRotation((n) => (n + 90) % 360)}>
          <RotateCw size={16} /> Rotate
        </button>
        {current?.id && current.mime !== "application/pdf" ? (
          <button onClick={() => setCorners(current.id!)}>
            <Crop size={16} /> Adjust corners
          </button>
        ) : null}
        {current ? (
          <a href={current.url} target="_blank" rel="noreferrer" download>
            Download
          </a>
        ) : null}
      </div> : null}
      {!readOnly && pages.length > 1 ? (
        <div className="pe-page-controls">
          <button disabled={!page} onClick={() => setPage((n) => n - 1)}>
            Previous
          </button>
          <span>
            {page + 1} / {pages.length}
          </span>
          <button
            disabled={page === pages.length - 1}
            onClick={() => setPage((n) => n + 1)}
          >
            Next
          </button>
        </div>
      ) : null}
      {readOnly && current ? <div className="purchase-original-caption">
        <small>Original supplier file · {pages.length} captured {pages.length === 1 ? "page" : "pages"}</small>
        <small>Saved with this purchase for reference.</small>
      </div> : <small>
        {corrected
          ? "Straightened copy saved. Use Read invoice again to read it; the original is unchanged."
          : "Display changes do not alter the original."}
      </small>}
    </div>
  );
}

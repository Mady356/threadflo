"use client";
import { useState } from "react";
import { ZoomIn, RotateCw, FileText } from "lucide-react";
import dynamic from "next/dynamic";
import type { VoucherDocument } from "@/lib/threadflo/voucher-config";
const Pdf = dynamic(() => import("./InvoicePdfPreview"), {
  ssr: false,
  loading: () => <p>Loading PDF…</p>,
});
export function InvoiceSource({ doc }: { doc: VoucherDocument }) {
  const [page, setPage] = useState(0),
    [rotation, setRotation] = useState(0),
    [zoom, setZoom] = useState(false);
  let pages: { url: string; mime?: string }[] = [];
  try {
    pages = JSON.parse(String(doc.h.capture_pages || "[]"));
  } catch {}
  if (!pages.length && doc.sourceUrl)
    pages = [
      {
        url: doc.sourceUrl,
        mime: doc.source === "pdf" ? "application/pdf" : "image/jpeg",
      },
    ];
  const current = pages[Math.min(page, pages.length - 1)];
  return (
    <div className={`pe-source${zoom ? " pe-source-zoom" : ""}`}>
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
      <div className="pe-source-tools">
        <button onClick={() => setZoom((v) => !v)}>
          <ZoomIn size={16} />
          {zoom ? "Fit" : "Zoom"}
        </button>
        <button onClick={() => setRotation((n) => (n + 90) % 360)}>
          <RotateCw size={16} /> Rotate
        </button>
        {current ? (
          <a href={current.url} target="_blank" rel="noreferrer" download>
            Download
          </a>
        ) : null}
      </div>
      {pages.length > 1 ? (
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
      <small>Display changes do not alter the original.</small>
    </div>
  );
}

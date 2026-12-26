"use client";
import { useEffect, useRef, useState } from "react";

export default function InvoicePdfPreview({ src, label = "Invoice PDF", openLink = true }: { src: string; label?: string; openLink?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [status, setStatus] = useState("Loading invoice preview…");
  const [pageNumber,setPageNumber]=useState(1),[pageCount,setPageCount]=useState(1);
  useEffect(() => {
    let cancelled = false;
    let dispose: (() => void) | undefined;
    void (async () => {
      // The pre-minified build avoids PDF.js/Next dev-bundler export-name collisions.
      const pdfjs: typeof import("pdfjs-dist") =
        // @ts-expect-error The equivalent minified entry has no separate declarations.
        await import("pdfjs-dist/build/pdf.min.mjs");
      if (cancelled || !canvas.current) return;
      pdfjs.GlobalWorkerOptions.workerSrc = new URL(
        "pdfjs-dist/build/pdf.worker.min.mjs",
        import.meta.url,
      ).toString();
      const task = pdfjs.getDocument({
        url: src,
        isEvalSupported: false,
        enableXfa: false,
        useSystemFonts: true,
      });
      dispose = () => {
        void task.destroy().catch(() => undefined);
      };
      // Password-protected files remain available through the original link.
      task.onPassword = () => {
        setStatus("Preview unavailable. Open the original PDF below.");
        dispose?.();
      };
      try {
        const pdf = await task.promise;
        setPageCount(pdf.numPages);
        const page = await pdf.getPage(Math.min(pageNumber,pdf.numPages));
        if (cancelled || !canvas.current) return;
        const original = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({
          scale: Math.min(2, 1200 / Math.max(original.width, original.height)),
        });
        const target = canvas.current;
        target.width = Math.ceil(viewport.width);
        target.height = Math.ceil(viewport.height);
        await page.render({ canvas: target, viewport }).promise;
        if (!cancelled) setStatus("");
      } finally {
        dispose?.();
      }
    })().catch(() => {
      if (!cancelled)
        setStatus("Preview unavailable. Open the original PDF below.");
    });
    return () => {
      cancelled = true;
      dispose?.();
    };
  }, [src,pageNumber]);
  return (
    <>
      <canvas
        ref={canvas}
        aria-label={`${label} page ${pageNumber}`}
        hidden={Boolean(status)}
        style={status ? {display:'none'} : undefined}
      />
      {status ? <p role="status">{status}</p> : null}
      {pageCount>1?<div className="pe-page-controls"><button disabled={pageNumber<=1} onClick={()=>{setStatus('Loading page…');setPageNumber(n=>n-1);}}>Previous page</button><span>{pageNumber} / {pageCount}</span><button disabled={pageNumber>=pageCount} onClick={()=>{setStatus('Loading page…');setPageNumber(n=>n+1);}}>Next page</button></div>:null}
      {openLink ? <a
        className="pe-pdf-original"
        href={src}
        target="_blank"
        rel="noopener noreferrer"
      >
        Open original PDF
      </a> : null}
    </>
  );
}

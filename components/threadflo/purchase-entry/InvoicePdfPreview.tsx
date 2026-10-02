"use client";
import { useEffect, useRef, useState } from "react";

export default function InvoicePdfPreview({ src }: { src: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [status, setStatus] = useState("Loading invoice preview…");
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
        const page = await pdf.getPage(1);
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
  }, [src]);
  return (
    <>
      <canvas
        ref={canvas}
        aria-label="Invoice PDF first page"
        hidden={Boolean(status)}
      />
      {status ? <p role="status">{status}</p> : null}
      <a
        className="pe-pdf-original"
        href={src}
        target="_blank"
        rel="noopener noreferrer"
      >
        Open original PDF
      </a>
    </>
  );
}

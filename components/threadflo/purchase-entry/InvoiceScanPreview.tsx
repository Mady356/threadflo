"use client";
import { useEffect, useState } from "react";
import dynamic from "next/dynamic";

const InvoicePdfPreview = dynamic(() => import("./InvoicePdfPreview"), {
  ssr: false,
  loading: () => <p role="status">Loading invoice preview…</p>,
});

/** Preview the retained original immediately; never wait for its cloud upload. */
export function InvoiceScanPreview({
  file,
  url,
  pdf,
  paused = false,
}: {
  file?: File;
  url?: string;
  pdf: boolean;
  paused?: boolean;
}) {
  const [local, setLocal] = useState<{ file: File; url: string } | null>(null);
  useEffect(() => {
    if (!file) return;
    const objectUrl = URL.createObjectURL(file);
    setLocal({ file, url: objectUrl });
    return () => URL.revokeObjectURL(objectUrl);
  }, [file]);
  const src = file && local?.file === file ? local.url : url;
  return (
    <div
      className={`pe-scan-photo${paused ? " pe-scan-paused" : ""}`}
      aria-label="Invoice preview"
    >
      {src ? (
        pdf ? (
          <InvoicePdfPreview key={src} src={src} />
        ) : (
          <img src={src} alt="Original invoice being scanned" />
        )
      ) : (
        <p role="status">Loading invoice preview…</p>
      )}
    </div>
  );
}

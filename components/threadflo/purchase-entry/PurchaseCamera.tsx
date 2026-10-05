"use client";
import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ImagePlus, LoaderCircle } from "lucide-react";
import type { VoucherLine } from "@/lib/threadflo/voucher-config";
import { money } from "../ui";
import { INVOICE_ACCEPT } from "@/lib/smart-capture/invoice-files";

export function PurchaseCamera({
  line,
  index = 0,
  total = 1,
  busy,
  error,
  retake,
  onClose,
  onFiles,
  initialUpload = false,
  onManual,
  onSkip,
}: {
  line?: VoucherLine;
  index?: number;
  total?: number;
  busy: boolean;
  error: string;
  retake?: boolean;
  onClose: () => void;
  onFiles: (files: File[]) => void;
  initialUpload?: boolean;
  onManual?: () => void;
  onSkip?: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null),
    input = useRef<HTMLInputElement>(null);
  const [camera, setCamera] = useState(false),
    [message, setMessage] = useState("Opening camera…");
  useEffect(() => {
    let alive = true,
      stream: MediaStream | undefined;
    if (initialUpload) {
      setMessage("Choose a PDF or images of the supplier’s invoice.");
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setMessage("Camera unavailable. Choose a photo from your phone.");
      return;
    }
    void navigator.mediaDevices
      .getUserMedia({ video: { facingMode: "environment" }, audio: false })
      .then((s) => {
        if (!alive) {
          s.getTracks().forEach((t) => t.stop());
          return;
        }
        stream = s;
        if (video.current) video.current.srcObject = s;
        setCamera(true);
      })
      .catch(() =>
        setMessage("Camera unavailable. Choose a photo from your phone."),
      );
    return () => {
      alive = false;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [initialUpload]);
  const take = () => {
    const v = video.current;
    if (!v?.videoWidth || busy) return;
    const c = document.createElement("canvas");
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    c.getContext("2d")?.drawImage(v, 0, 0);
    c.toBlob(
      (blob) => {
        if (blob)
          onFiles([
            new File([blob], line ? "item.jpg" : "invoice.jpg", {
              type: "image/jpeg",
            }),
          ]);
      },
      "image/jpeg",
      0.95,
    );
  };
  return (
    <section className="pe-camera pe-design">
      <header className="pe-top">
        <button disabled={busy} onClick={onClose}>
          <ChevronLeft size={18} />
            {retake ? "Cancel" : !onSkip && line && index > 0 ? `Item ${index}` : "Close"}
        </button>
        <div>
          <strong>
            {line
              ? retake
                ? "Retake"
                : `Item ${index + 1} of ${total}`
              : "Supplier invoice"}
          </strong>
        </div>
        {line&&onSkip?<button disabled={busy} onClick={onSkip}>Skip item</button>:null}
      </header>
      {!line ? (
        <div className="pe-entry-options pe-camera-options">
          <button disabled={busy} onClick={() => input.current?.click()}>
            Upload document
          </button>
          <button disabled={busy} onClick={onManual}>
            Enter manually
          </button>
        </div>
      ) : null}
      {line ? (
        <>
          <div
            className="pe-progress"
            aria-label={`Item ${index + 1} of ${total}`}
          >
            {Array.from({ length: total }, (_, i) => (
              <span
                key={i}
                className={i < index ? "done" : i === index ? "current" : ""}
              />
            ))}
          </div>
          <div className="pe-camera-card">
            <small>ON THE INVOICE</small>
            <h2>{line.name || String(line.supplierCode || "Item name not read")}</h2>
            <p>
              {line.qty} ×{" "}
              {money(Number(line.rate))}
            </p>
          </div>
        </>
      ) : null}
      <div className="pe-viewfinder">
        <video ref={video} autoPlay playsInline muted />
        {busy ? (
          <p>
            <LoaderCircle className="pe-spin" />
            {line ? "Saving on device…" : "Saving original…"}
          </p>
        ) : !camera ? (
          <div
            style={{
              textAlign: "center",
              padding: 24,
              position: "relative",
              zIndex: 1,
            }}
          >
            <p>{message}</p>
            {initialUpload ? (
              <button
                className="pe-primary"
                disabled={busy}
                onClick={() => input.current?.click()}
              >
                Choose document
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
      <p
        style={{
          color: "white",
          textAlign: "center",
          fontSize: 13,
          marginTop: 12,
        }}
      >
        {line
          ? "Lay the piece flat. Whole item in frame."
          : initialUpload
            ? "PDF (up to 30 pages), JPG, PNG or WebP · 25 MB per file · one PDF or up to eight images · 50 MB total"
            : "Fit the whole page in the frame"}
      </p>
      {error ? (
        <div role="alert" className="pe-notice">
          {error}
        </div>
      ) : null}
      {!initialUpload ? (
        <div className="pe-camera-controls">
          <button
            disabled={busy}
            aria-label={line ? "Choose item photo" : "Choose invoice photo"}
            onClick={() => input.current?.click()}
          >
            <ImagePlus />
          </button>
          <button
            disabled={busy || !camera}
            className="pe-shutter"
            aria-label="Take photo"
            onClick={take}
          />
          <span style={{ width: 44 }} />
        </div>
      ) : null}
      <input
        ref={input}
        className="pe-file"
        aria-label={line ? "Item photo file" : "Invoice document file"}
        type="file"
        accept={line ? "image/jpeg,image/png,image/webp" : INVOICE_ACCEPT}
        multiple={!line}
        onChange={(e) => {
          if (e.target.files?.length) onFiles(Array.from(e.target.files));
          e.target.value = "";
        }}
      />
    </section>
  );
}

"use client";
import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ImagePlus, LoaderCircle } from "lucide-react";
import type { VoucherLine } from "@/lib/threadflo/voucher-config";
import { money } from "../ui";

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
  pdfOnly = false,
  onManual,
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
  pdfOnly?: boolean;
  onManual?: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null),
    input = useRef<HTMLInputElement>(null);
  const pdfInput = useRef<HTMLInputElement>(null);
  const [camera, setCamera] = useState(false),
    [message, setMessage] = useState("Opening camera…");
  useEffect(() => {
    let alive = true,
      stream: MediaStream | undefined;
    if (initialUpload) {
      setMessage(
        pdfOnly
          ? "Choose the supplier’s PDF from your files."
          : "Choose a photo from your phone.",
      );
      (pdfOnly ? pdfInput : input).current?.click();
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
  }, [initialUpload, pdfOnly]);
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
          {retake ? "Cancel" : line && index > 0 ? `Item ${index}` : "Close"}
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
      </header>
      {!line ? (
        <div className="pe-entry-options pe-camera-options">
          <button disabled={busy} onClick={() => pdfInput.current?.click()}>
            Upload PDF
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
            <h2>{line.name}</h2>
            <p>
              {line.supplierCode || "No supplier code"} · {line.qty} ×{" "}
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
          <p>{message}</p>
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
          : "Fit the whole page in the frame"}
      </p>
      {error ? (
        <div role="alert" className="pe-notice">
          {error}
        </div>
      ) : null}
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
      <input
        ref={pdfInput}
        className="pe-file"
        aria-label="Invoice PDF file"
        type="file"
        accept="application/pdf"
        onChange={(e) => {
          if (e.target.files?.length) onFiles(Array.from(e.target.files));
          e.target.value = "";
        }}
      />
      <input
        ref={input}
        className="pe-file"
        aria-label={line ? "Item photo file" : "Invoice file"}
        type="file"
        accept={
          line
            ? "image/jpeg,image/png,image/webp"
            : "image/jpeg,image/png,image/webp,application/pdf"
        }
        multiple={!line}
        onChange={(e) => {
          if (e.target.files?.length) onFiles(Array.from(e.target.files));
          e.target.value = "";
        }}
      />
    </section>
  );
}

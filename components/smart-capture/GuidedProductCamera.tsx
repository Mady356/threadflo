"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, CheckCircle2, ImagePlus, X } from "lucide-react";
import {
  assessProductPhotoPixels,
  type PhotoPurpose,
  type QualityResult,
} from "@/lib/smart-capture/photo-quality";
import styles from "./GuidedProductCamera.module.css";

type Stage = "camera" | "review" | "detail_offer";

/**
 * Reusable product-only camera. onUse MUST durably retain the original before
 * resolving; cloud upload/analysis remains the caller's independent concern.
 * Never call this for supplier-invoice OCR.
 */
export function GuidedProductCamera({
  initialPurpose = "overview",
  allowDetail = true,
  onUse,
  onClose,
  onFinish,
}: {
  initialPurpose?: PhotoPurpose;
  allowDetail?: boolean;
  onUse: (file: File, purpose: PhotoPurpose) => Promise<void>;
  onClose: () => void;
  onFinish: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const galleryInput = useRef<HTMLInputElement>(null);
  const [purpose, setPurpose] = useState<PhotoPurpose>(initialPurpose);
  const [stage, setStage] = useState<Stage>("camera");
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraMessage, setCameraMessage] = useState("Opening camera…");
  const [liveHint, setLiveHint] = useState<QualityResult | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState("");
  const [fileHint, setFileHint] = useState<QualityResult | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  // Camera access is only needed in the live view. Stop tracks on review,
  // navigation, unmount or camera failure.
  useEffect(() => {
    if (stage !== "camera") return;
    let active = true;
    let stream: MediaStream | undefined;
    let interval: ReturnType<typeof setInterval> | undefined;
    setCameraReady(false);
    setLiveHint(null);
    setCameraMessage("Opening camera…");
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraMessage("Camera unavailable. Use your device camera or choose a photo.");
      return;
    }
    void navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: { ideal: "environment" },
        width: { ideal: 2560 },
        height: { ideal: 1920 },
      },
    }).then(async source => {
      if (!active) { source.getTracks().forEach(t => t.stop()); return; }
      stream = source;
      const element = video.current;
      if (element) {
        element.srcObject = source;
        try { await element.play(); } catch { /* May require user activation. */ }
      }
      if (!active) return;
      setCameraReady(Boolean(element));
      setCameraMessage("Use your device camera or choose a photo.");
      const sample = document.createElement("canvas");
      const context = sample.getContext("2d", { willReadFrequently: true });
      interval = setInterval(() => {
        const v = video.current;
        if (!active || !context || !v || !v.videoWidth || !v.videoHeight) return;
        const ratio = v.videoHeight / v.videoWidth;
        sample.width = 256;
        sample.height = Math.max(1, Math.round(256 * ratio));
        context.drawImage(v, 0, 0, sample.width, sample.height);
        const pixels = context.getImageData(0, 0, sample.width, sample.height);
        const next = assessProductPhotoPixels(pixels, purpose, v.videoWidth, v.videoHeight);
        setLiveHint(prev => prev?.reason === next.reason ? prev : next);
      }, 1100);
    }).catch(() => {
      if (active) {
        setCameraReady(false);
        setCameraMessage("Camera permission unavailable. Use your device camera or choose a photo.");
      }
    });
    return () => {
      active = false;
      if (interval) clearInterval(interval);
      stream?.getTracks().forEach(t => t.stop());
      if (video.current) video.current.srcObject = null;
    };
  }, [stage, purpose]);

  useEffect(() => {
    if (!file) { setPreview(""); return; }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const choose = useCallback(async (next: File | undefined) => {
    if (!next) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(next.type)
      || next.size > 25 * 1024 * 1024) {
      setError("Choose a JPG, PNG or WebP image up to 25 MB.");
      return;
    }
    setError("");
    setFile(next); // Preserve the original File bytes, never the quality thumbnail.
    setFileHint(null);
    setStage("review");
    try {
      const bitmap = await createImageBitmap(next);
      const width = bitmap.width, height = bitmap.height;
      const canvas = document.createElement("canvas");
      canvas.width = 320;
      canvas.height = Math.max(1, Math.round(320 * height / width));
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (ctx) {
        ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        setFileHint(assessProductPhotoPixels(
          ctx.getImageData(0, 0, canvas.width, canvas.height),
          purpose, width, height,
        ));
      }
      bitmap.close();
    } catch {
      // Camera/image decoding varies by browser. Never block a valid original.
      setFileHint(null);
    }
  }, [purpose]);

  const take = useCallback(() => {
    const element = video.current;
    if (!element?.videoWidth || !element.videoHeight) return;
    const canvas = document.createElement("canvas");
    canvas.width = element.videoWidth;
    canvas.height = element.videoHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) { setError("Camera capture unavailable. Choose a photo instead."); return; }
    ctx.drawImage(element, 0, 0);
    canvas.toBlob(blob => {
      if (!blob) { setError("Photo capture failed. Please try again."); return; }
      void choose(new File([blob], `threadflo-${purpose}-${Date.now()}.jpg`, {
        type: "image/jpeg",
      }));
    }, "image/jpeg", .96);
  }, [choose, purpose]);

  const usePhoto = async () => {
    if (!file || saving) return;
    setSaving(true);
    setError("");
    try {
      // Only returns after the existing outbox confirms local retention.
      await onUse(file, purpose);
      setFile(null);
      setFileHint(null);
      if (purpose === "overview" && allowDetail) setStage("detail_offer");
      else onFinish();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Photo was not saved. Please retry.");
    } finally {
      setSaving(false);
    }
  };

  const startDetail = () => {
    setPurpose("detail");
    setFile(null);
    setError("");
    setStage("camera");
  };

  return (
    <div className={styles.root}>
      <div className={styles.header}>
        <div>
          <h3 className={styles.title}>{stage === "detail_offer" ? "Overview saved" : purpose === "detail" ? "Design close-up" : "Product overview"}</h3>
          <span className={styles.subtitle}>{purpose === "detail" ? "Optional design detail" : "One clear photo is enough to continue"}</span>
        </div>
        <button type="button" className={styles.button} aria-label="Close camera" onClick={() => {
          if (saving) return;
          if (file && stage === "review" && !window.confirm("Discard this unsaved photo?")) return;
          onClose();
        }} disabled={saving}><X size={18}/></button>
      </div>

      {stage === "detail_offer" ? (
        <div className={styles.offer}>
          <CheckCircle2 color="#64856B" size={25}/>
          <strong>Photo saved on this device</strong>
          <p className={styles.message}>You can keep working. A close-up may help Threadflo recognize small motifs, but it is not required.</p>
          <button type="button" className={`${styles.button} ${styles.primary}`} onClick={startDetail}>Take a design close-up</button>
          <button type="button" className={styles.button} onClick={onFinish}>Done for now</button>
        </div>
      ) : (
        <>
          <div className={styles.viewport}>
            {stage === "camera" ? (
              <>
                <video ref={video} className={styles.video} playsInline muted autoPlay/>
                {!cameraReady && <p className={styles.placeholder}>{cameraMessage}</p>}
                {cameraReady && <div className={styles.hint} role="status">{liveHint?.message || (purpose === "detail" ? "Move closer to a motif, without digital zoom." : "Keep the product in view.")}</div>}
              </>
            ) : (
              <>
                {preview && <img className={styles.preview} src={preview} alt="Review your captured product photo"/>}
                <div className={styles.hint} role="status">{fileHint?.message || "Check that the product is clear enough to use."}</div>
              </>
            )}
          </div>
          {stage === "camera" ? (
            <div className={styles.actions}>
              <button type="button" className={styles.button} onClick={() => cameraInput.current?.click()}><Camera size={17}/> Device camera</button>
              <button type="button" className={styles.shutter} aria-label="Capture photo" onClick={take} disabled={!cameraReady}/>
              <button type="button" className={styles.button} onClick={() => galleryInput.current?.click()}><ImagePlus size={17}/> Choose photo</button>
            </div>
          ) : (
            <div className={styles.actions}>
              <button type="button" className={styles.button} disabled={saving} onClick={() => {setFile(null);setStage("camera");}}>Retake</button>
              <button type="button" className={`${styles.button} ${styles.primary}`} disabled={saving} onClick={() => void usePhoto()}>{saving ? "Saving on device…" : "Use photo anyway"}</button>
            </div>
          )}
          <p className={styles.message}>{purpose === "detail"
            ? "Include one motif and a little of the surrounding pattern. Avoid digital zoom."
            : "Photograph the visible product. Good lighting helps, but a photo is always optional."}</p>
        </>
      )}
      {error && <p className={styles.error} role="alert">{error}</p>}
      <input ref={cameraInput} className={styles.input} type="file" accept="image/jpeg,image/png,image/webp" capture="environment" aria-label="Open device camera" onChange={e => {void choose(e.target.files?.[0]); e.target.value = "";}}/>
      <input ref={galleryInput} className={styles.input} type="file" accept="image/jpeg,image/png,image/webp" aria-label="Choose existing photo" onChange={e => {void choose(e.target.files?.[0]); e.target.value = "";}}/>
    </div>
  );
}

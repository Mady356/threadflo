"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  analyzePixels,
  inspectPhoto,
  qualityHint,
  stableHint,
  PRODUCT_PHOTO_ACCEPT,
  type CapturePurpose,
  type PhotoIssue,
  type PhotoQuality,
} from "@/lib/smart-capture/photo-quality";
import "./guided-product-camera.css";

type Props = {
  purpose?: CapturePurpose;
  context?: string;
  offerDetail?: boolean;
  onClose: () => void;
  onDone: () => void;
  onSkip?: () => void;
  onRetain: (
    file: File,
    purpose: CapturePurpose,
    quality: PhotoQuality,
  ) => Promise<void>;
  reviewOptions?: ReactNode;
  purchase?: boolean;
  /** New retail receiving requires explicit Use photo / Retake before retention. */
  reviewBeforeRetain?: boolean;
  photoRail?: ReactNode;
  feedback?: string;
  specialist?: ReactNode;
};
type StillCapture = { takePhoto: () => Promise<Blob> };
export function GuidedProductCamera({
  purpose: initialPurpose = "overview",
  context,
  offerDetail = false,
  onClose,
  onDone,
  onSkip,
  onRetain,
  reviewOptions,
  purchase = false,
  reviewBeforeRetain = false,
  photoRail,
  feedback,
  specialist,
}: Props) {
  const [purpose, setPurpose] = useState(initialPurpose),
    [step, setStep] = useState<"camera" | "review" | "detail">("camera");
  const [file, setFile] = useState<File>(),
    [preview, setPreview] = useState(""),
    [quality, setQuality] = useState<PhotoQuality>();
  const [error, setError] = useState(""),
    [camera, setCamera] = useState(false),
    [busy, setBusy] = useState(false),
    [hint, setHint] = useState<PhotoIssue>(null),
    [message, setMessage] = useState("Opening camera…");
  const [torch, setTorch] = useState(false),
    [torchSupported, setTorchSupported] = useState(false);
  const video = useRef<HTMLVideoElement>(null),
    gallery = useRef<HTMLInputElement>(null),
    native = useRef<HTMLInputElement>(null),
    stream = useRef<MediaStream>(),
    alive = useRef(true),
    lock = useRef(false),
    generation = useRef(0),
    root = useRef<HTMLElement>(null);
  const callbacks = useRef({ onClose, onDone });
  callbacks.current = { onClose, onDone };
  useEffect(()=>{if(purchase)root.current?.querySelector('[aria-current="step"]')?.scrollIntoView({block:'nearest',inline:'center'});},[purchase,context]);
  useEffect(() => {
    alive.current = true;
    const prior = document.activeElement as HTMLElement | null;
    root.current?.focus();
    return () => {
      alive.current = false;
      generation.current++;
      stream.current?.getTracks().forEach((t) => t.stop());
      prior?.focus();
    };
  }, []);
  useEffect(() => {
    if (!file) {
      setPreview("");
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  useEffect(() => {
    if (step !== "camera") return;
    let disposed = false,
      request = 0,
      timer: ReturnType<typeof setInterval> | undefined;
    let stable = {
      candidate: null as PhotoIssue,
      count: 0,
      shown: null as PhotoIssue,
    };
    const canvas = document.createElement("canvas");
    canvas.width = 192;
    canvas.height = 144;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    function stop() {
      request++;
      clearInterval(timer);
      stream.current?.getTracks().forEach((t) => t.stop());
      stream.current = undefined;
      setCamera(false);
      setTorch(false);
      setTorchSupported(false);
    }
    async function start() {
      if (disposed || document.hidden) return;
      const token = ++request;
      setMessage("Opening camera…");
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw Error("unsupported");
        const s = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: { ideal: "environment" },
            width: { ideal: 3840 },
            height: { ideal: 2160 },
          },
        });
        if (disposed || token !== request || document.hidden) {
          s.getTracks().forEach((t) => t.stop());
          return;
        }
        stream.current = s;
        const track = s.getVideoTracks()[0];
        setTorchSupported(
          Boolean(
            (
              track.getCapabilities?.() as MediaTrackCapabilities & {
                torch?: boolean;
              }
            )?.torch,
          ),
        );
        track.addEventListener(
          "ended",
          () => {
            if (!disposed) {
              stop();
              setMessage("Camera stopped. Use the device camera or gallery.");
            }
          },
          { once: true },
        );
        if (video.current) {
          video.current.srcObject = s;
          await video.current.play().catch(() => undefined);
        }
        if (disposed || token !== request) return;
        setCamera(true);
        timer = setInterval(() => {
          const v = video.current;
          if (document.hidden || !v?.videoWidth || !ctx) return;
          const height = Math.max(
            1,
            Math.round((192 * v.videoHeight) / v.videoWidth),
          );
          if (canvas.height !== height) canvas.height = height;
          ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
          const q = analyzePixels(
            ctx.getImageData(0, 0, canvas.width, canvas.height).data,
            canvas.width,
            canvas.height,
            v.videoWidth,
            v.videoHeight,
            purpose,
          );
          stable = stableHint(
            stable,
            q.issue === "resolution" ? null : q.issue,
          );
          setHint(stable.shown);
        }, 800);
      } catch {
        if (!disposed && token === request) {
          setCamera(false);
          setMessage(
            "Camera unavailable or permission denied. Choose a photo or use the device camera.",
          );
        }
      }
    }
    const visibility = () => {
      if (document.hidden) stop();
      else void start();
    };
    document.addEventListener("visibilitychange", visibility);
    void start();
    return () => {
      disposed = true;
      stop();
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [step, purpose]);
  async function choose(f?: File) {
    if (!f || lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    const token = ++generation.current;
    try {
      const q = await inspectPhoto(f, purpose);
      if (alive.current && token === generation.current) {
        setQuality(q);
        setFile(f);
        setStep("review");
        if (purchase && !reviewBeforeRetain && !q.issue) {
          await onRetain(f, purpose, q);
          if (alive.current) callbacks.current.onDone();
        }
      }
    } catch (e) {
      if (alive.current)
        setError(e instanceof Error ? e.message : "Photo could not be opened.");
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  async function take() {
    if (lock.current) return;
    const track = stream.current?.getVideoTracks()[0],
      v = video.current;
    if (!track || !v?.videoWidth) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      let blob: Blob | undefined;
      const Capture = (
        window as unknown as {
          ImageCapture?: new (t: MediaStreamTrack) => StillCapture;
        }
      ).ImageCapture;
      if (Capture)
        try {
          blob = await new Capture(track).takePhoto();
        } catch {
          /* Real preview fallback, never the diagnostic canvas. */
        }
      if (!blob) {
        const c = document.createElement("canvas");
        c.width = v.videoWidth;
        c.height = v.videoHeight;
        c.getContext("2d")?.drawImage(v, 0, 0);
        blob = await new Promise<Blob>((resolve, reject) =>
          c.toBlob(
            (b) =>
              b
                ? resolve(b)
                : reject(Error("Capture interrupted. Try the device camera.")),
            "image/jpeg",
            0.96,
          ),
        );
      }
      lock.current = false;
      if (alive.current)
        await choose(
          new File([blob], `product-${purpose}.jpg`, {
            type: blob.type || "image/jpeg",
          }),
        );
    } catch (e) {
      if (alive.current)
        setError(e instanceof Error ? e.message : "Capture interrupted.");
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  async function save() {
    if (!file || !quality || lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await onRetain(file, purpose, quality);
      if (!alive.current) return;
      setFile(undefined);
      if (purpose === "overview" && offerDetail) setStep("detail");
      else callbacks.current.onDone();
    } catch (e) {
      if (alive.current)
        setError(
          e instanceof Error
            ? e.message
            : "Not saved on device. Keep this photo open and retry.",
        );
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  return (
    <section
      className={`gpc${purchase ? ' pe-product-camera' : ''}`}
      ref={root}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label="Capture product"
      onKeyDown={(e) => {
        if (e.key === "Escape" && !busy) {
          e.stopPropagation();
          step === "detail" ? onDone() : onClose();
        }
        if (e.key === "Tab") {
          const nodes = Array.from(
            root.current?.querySelectorAll<HTMLElement>(
              "button:not(:disabled),select,input:not([hidden])",
            ) || [],
          ).filter((n) => n.offsetParent !== null);
          const first = nodes[0],
            last = nodes.at(-1);
          if (e.shiftKey && document.activeElement === first) {
            e.preventDefault();
            last?.focus();
          } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault();
            first?.focus();
          }
        }
      }}
    >
      <header>
        <button
          type="button"
          disabled={busy}
          onClick={step === "detail" ? onDone : onClose}
        >
          Close
        </button>
        <div>
          <strong>
            {purchase ? 'Purchase · Item photos' : purpose === "design_detail" ? "Design detail" : "Capture product"}
          </strong>
          {context ? <small>{context}</small> : null}
        </div>
        {torchSupported && step === "camera" ? (
          <button
            type="button"
            aria-pressed={torch}
            onClick={() => {
              const t = stream.current?.getVideoTracks()[0];
              void t
                ?.applyConstraints({
                  advanced: [{ torch: !torch } as MediaTrackConstraintSet],
                })
                .then(() => setTorch(!torch))
                .catch(() => setError("Flashlight unavailable."));
            }}
          >
            Light
          </button>
        ) : (
          <span />
        )}
      </header>
      {purchase && specialist ? specialist : null}
      {step === "detail" ? (
        <div className="gpc-detail">
          <h2>Capture a design detail?</h2>
          <p>Saved on device. Cloud attachment may still be pending.</p>
          <p>
            A closer photo can help Threadflo recognize this design in other
            products.
          </p>
          <button
            type="button"
            className="gpc-primary"
            onClick={() => {
              setPurpose("design_detail");
              setHint(null);
              setStep("camera");
            }}
          >
            Take close-up
          </button>
          <button type="button" onClick={onDone}>
            Done for now
          </button>
        </div>
      ) : (
        <>
          <div className="gpc-view">
            {step === "review" ? (
              preview ? (
                <img src={preview} alt="Captured product preview" />
              ) : null
            ) : (
              <>
                <video ref={video} autoPlay playsInline muted />
                <div className="gpc-guide" aria-hidden="true" />
                {!camera ? <p>{message}</p> : null}
              </>
            )}
          </div>
          <div className="gpc-bottom">
            {feedback ? <p className="pe-photo-feedback" role="status">{feedback}</p> : null}
            {photoRail ? <fieldset disabled={busy} className="pe-photo-rail-wrap">{photoRail}</fieldset> : null}
            <p className="gpc-hint" role="status">
              {busy ? 'Saving photo on this device…' : step === "review"
                ? qualityHint(quality?.issue ?? null, true)
                : hint
                  ? qualityHint(hint)
                  : purpose === "design_detail"
                    ? "Get closer to a motif and include some of the surrounding pattern."
                    : purchase ? 'Keep the whole item in frame.' : qualityHint(null)}
            </p>
            {step === "review" ? (
              <>
                {!purchase ? <small>
                  {quality?.width} × {quality?.height} native pixels · no
                  completeness or motif guarantee
                </small> : null}
                {purpose === "overview" ? reviewOptions : null}
                <div className="gpc-actions">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setFile(undefined);
                      setError("");
                      setStep("camera");
                    }}
                  >
                    Retake
                  </button>
                  <button
                    type="button"
                    className="gpc-primary"
                    disabled={busy}
                    onClick={() => void save()}
                  >
                    {busy
                      ? "Saving on device…"
                      : quality?.issue
                        ? "Use anyway"
                        : "Use photo"}
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="gpc-actions">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => gallery.current?.click()}
                  >
                    {purchase ? 'Upload' : 'Choose photo'}
                  </button>
                  <button
                    type="button"
                    className="gpc-shutter"
                    aria-label="Take photo"
                    disabled={!camera || busy}
                    onClick={() => void take()}
                  />
                  {purchase ? (onSkip ? <button disabled={busy} onClick={onSkip}>Skip</button> : <span />) : <button
                    type="button"
                    disabled={busy}
                    onClick={() => native.current?.click()}
                  >
                    Device camera
                  </button>}
                </div>
                {!purchase ? <small>
                  Device camera may capture more detail than the live preview.
                </small> : null}
                {purchase&&!camera&&message.startsWith('Camera unavailable')?<button disabled={busy} onClick={()=>native.current?.click()}>Use device camera</button>:null}
                {onSkip && !purchase ? (
                  <button type="button" disabled={busy} onClick={onSkip}>
                    Skip item
                  </button>
                ) : null}
              </>
            )}
            {error ? <p role="alert">{error}</p> : null}
          </div>
        </>
      )}
      <input
        hidden
        ref={gallery}
        aria-label="Choose product photo"
        type="file"
        accept={PRODUCT_PHOTO_ACCEPT}
        onChange={(e) => {
          void choose(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      <input
        hidden
        ref={native}
        aria-label="Device camera photo"
        type="file"
        accept={PRODUCT_PHOTO_ACCEPT}
        capture="environment"
        onChange={(e) => {
          void choose(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
    </section>
  );
}

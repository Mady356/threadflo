"use client";
import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ImagePlus, LoaderCircle, MoreVertical } from "lucide-react";
import { inspectPhoto, qualityHint, type PhotoIssue } from '@/lib/smart-capture/photo-quality';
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
  const [checking,setChecking]=useState(false),[menu,setMenu]=useState(false);
  const [candidate,setCandidate]=useState<File|null>(null),[issue,setIssue]=useState<PhotoIssue>(null),[preview,setPreview]=useState('');
  const captureLock=useRef(false);
  const waiting=busy||checking;
  useEffect(()=>{if(!candidate){setPreview('');return;}const url=URL.createObjectURL(candidate);setPreview(url);return()=>URL.revokeObjectURL(url);},[candidate]);
  async function choose(files:File[]){
    if(captureLock.current||busy)return;
    captureLock.current=true;setChecking(true);
    try{
      if(files.length===1&&['image/jpeg','image/png','image/webp'].includes(files[0].type)){
        const quality=await inspectPhoto(files[0],'overview');
        // White paper is not evidence of glare. Do not apply the fabric heuristic to invoices.
        if(quality.issue&&quality.issue!=='glare'){setCandidate(files[0]);setIssue(quality.issue);return;}
      }
      onFiles(files);
    }catch(e){setMessage(e instanceof Error?e.message:'Could not open photo.');setCamera(false);}
    finally{captureLock.current=false;setChecking(false);}
  }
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
      })
      .catch(() =>
        setMessage("Camera access is blocked or unavailable. Allow camera access in your browser’s site settings, or upload an invoice."),
      );
    return () => {
      alive = false;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [initialUpload]);
  const take = () => {
    const v = video.current;
    if (!v?.videoWidth || waiting || captureLock.current) return;
    setChecking(true);captureLock.current=true;
    const c = document.createElement("canvas");
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    c.getContext("2d")?.drawImage(v, 0, 0);
    c.toBlob(
      (blob) => {
        captureLock.current=false;setChecking(false);
        if (blob)
          void choose([
            new File([blob], line ? "item.jpg" : "invoice.jpg", {
              type: "image/jpeg",
            }),
          ]);
        else setMessage('Capture interrupted. Try again or upload an invoice.');
      },
      "image/jpeg",
      0.95,
    );
  };
  return (
    <section className="pe-camera pe-design">
      <header className="pe-top">
        <button disabled={waiting} onClick={onClose}>
          <ChevronLeft size={18} />
            {retake ? "Cancel" : !onSkip && line && index > 0 ? `Item ${index}` : "Close"}
        </button>
        <div>
          <strong>
            {line
              ? retake
                ? "Retake"
                : `Item ${index + 1} of ${total}`
              : "Purchase · Scan invoice"}
          </strong>
        </div>
        {line&&onSkip?<button disabled={busy} onClick={onSkip}>Skip item</button>:null}
        {!line?<button disabled={waiting} aria-label="Capture options" aria-expanded={menu} onClick={()=>setMenu(value=>!value)}><MoreVertical size={20}/></button>:null}
      </header>
      {!line && menu ? (
        <div className="pe-entry-options pe-camera-options">
          <button disabled={waiting} onClick={onManual}>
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
        <video ref={video} autoPlay playsInline muted onLoadedData={()=>setCamera(true)} hidden={Boolean(candidate)}/>
        {preview?<img src={preview} alt="Invoice photo to check"/>:null}
        {waiting ? (
          <p role="status">
            <LoaderCircle className="pe-spin" />
            {checking?'Checking photo…':line ? "Saving on device…" : "Saving original…"}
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
      {candidate?<div className="pe-camera-quality"><p role="alert">{qualityHint(issue,true)}</p><div className="pe-actions"><button disabled={waiting} onClick={()=>{setCandidate(null);setIssue(null);}}>Retake</button><button disabled={waiting} onClick={()=>onFiles([candidate])}>Use anyway</button></div></div>:!initialUpload ? (
        <div className="pe-camera-controls">
          <button
            disabled={waiting}
            aria-label={line ? "Choose item photo" : "Choose invoice photo"}
            onClick={() => input.current?.click()}
          >
            <ImagePlus />
            Upload
          </button>
          <button
            disabled={waiting || !camera}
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
          if (e.target.files?.length) void choose(Array.from(e.target.files));
          e.target.value = "";
        }}
      />
    </section>
  );
}

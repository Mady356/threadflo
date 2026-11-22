"use client";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Camera,Check, ChevronLeft, ImagePlus, LoaderCircle, MoreVertical,Pencil } from "lucide-react";
import { inspectPhoto, qualityHint, type PhotoIssue } from '@/lib/smart-capture/photo-quality';
import type { VoucherLine } from "@/lib/threadflo/voucher-config";
import type { CaptureTarget } from "@/lib/server/smart-capture";
import { money } from "../ui";
import { INVOICE_ACCEPT } from "@/lib/smart-capture/invoice-files";
import { useDocumentScanner, type ScannedPage, type ScannerError } from "@/lib/smart-capture/use-document-scanner";
import { documentCaptureNote, documentGuidance, inspectDocumentFile } from "@/lib/smart-capture/document-quality";
import { purchasePhotos } from "@/lib/threadflo/purchase-photo-outbox";
import { moveScanPage, removeScanPage, retainScanPage, scanSessionFrom, setScanCorners, type ScanCapture, type ScanSession } from "@/lib/threadflo/purchase-invoice-scan";
import { ScanOutline } from "./ScanOutline";
import { ScanPages } from "./ScanPages";

const AUTO_KEY = "threadflo:invoice-scan-auto";
const cameraProblem: Record<Exclude<ScannerError, "" | "capture">, string> = {
  denied: "Camera access is blocked or unavailable. Allow camera access in your browser’s site settings, or upload an invoice.",
  busy: "Camera is in use or unavailable. Close other camera apps, then reopen, or upload an invoice.",
  unsupported: "Camera unavailable. Choose a photo from your phone.",
  stopped: "Camera stopped. Reopen the camera or upload an invoice.",
};
/** Invoice scan session: where retained pages live and what Done does with them. */
export type InvoiceScanContext = { scope: string; target: CaptureTarget; onDone: (sessionId: string) => Promise<void> };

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
  scan,
  specialist,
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
  scan?: InvoiceScanContext;
  specialist?: ReactNode;
}) {
  const video = useRef<HTMLVideoElement>(null),
    input = useRef<HTMLInputElement>(null);
  const [camera, setCamera] = useState(false),
    [message, setMessage] = useState("Opening camera…");
  const [checking,setChecking]=useState(false),[menu,setMenu]=useState(false);
  const [candidate,setCandidate]=useState<File|null>(null),[issue,setIssue]=useState<PhotoIssue>(null),[preview,setPreview]=useState('');
  const captureLock=useRef(false);
  // Document scanning is for the invoice camera only; item photos keep the plain camera.
  const scanning=Boolean(scan&&!line&&!initialUpload);
  const [session,setSession]=useState<ScanSession|null>(null),[saving,setSaving]=useState(false),[note,setNote]=useState(''),[hint,setHint]=useState('');
  const [unsaved,setUnsaved]=useState<ScanCapture|null>(null),[reviewing,setReviewing]=useState(false),[retakeRow,setRetakeRow]=useState<string|null>(null);
  const [auto,setAuto]=useState(()=>{try{return localStorage.getItem(AUTO_KEY)!=='manual';}catch{return true;}});
  const finishing=useRef(false),stats=useRef({retakes:0,cornerAdjustments:0,removedAfterAuto:0,retentionMs:[] as number[],pageAt:[] as number[]});
  const waiting=busy||checking||saving;
  const pages=session?.pages.length||0;
  useEffect(()=>{if(!candidate){setPreview('');return;}const url=URL.createObjectURL(candidate);setPreview(url);return()=>URL.revokeObjectURL(url);},[candidate]);
  useEffect(()=>{if(!note)return;const timer=setTimeout(()=>setNote(''),2600);return()=>clearTimeout(timer);},[note]);
  // Reopen retained pages for this exact purchase draft after a reload or return.
  useEffect(()=>{
    if(!scanning||!scan)return;let alive=true;
    void purchasePhotos(scan.scope).then(rows=>{if(!alive)return;const restored=scanSessionFrom(rows);setSession(restored);if(restored?.pages.length)setNote(`${restored.pages.length} saved page${restored.pages.length>1?'s':''} restored`);})
      .catch(()=>{if(alive)setHint('Saved pages could not be opened. Keep browser data and reopen the camera.');});
    return()=>{alive=false;};
  },[scanning,scan?.scope]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Retain before acknowledging. A page counts as captured only once it is on the device. */
  const retain=useCallback(async(capture:ScanCapture)=>{
    if(!scan)return;setSaving(true);const started=performance.now();
    const position=retakeRow?(session?.pages.findIndex(p=>p.rowId===retakeRow)??-1)+1:(session?.pages.length||0)+1;
    try{
      const next=await retainScanPage(scan.scope,scan.target,capture,retakeRow||undefined);
      stats.current.retentionMs.push(Math.round(performance.now()-started));stats.current.pageAt.push(Date.now());
      if(retakeRow)stats.current.retakes++;
      setSession(next);setRetakeRow(null);setUnsaved(null);setCandidate(null);setHint('');
      setNote(documentCaptureNote(capture,position||next.pages.length));
    }catch(e){
      // Keep the pixels on screen to retry; never show a saved count for this page.
      setUnsaved(capture);setCandidate(capture.file);setHint(e instanceof Error?e.message:'This page could not be saved on the device.');
    }finally{setSaving(false);}
  },[scan,retakeRow,session]);
  const scanner=useDocumentScanner({enabled:scanning,video,auto,blocked:waiting||Boolean(candidate)||reviewing||menu,onCapture:(page:ScannedPage)=>retain(page)});
  async function choose(files:File[]){
    if(captureLock.current||busy)return;
    captureLock.current=true;setChecking(true);
    try{
      if(scanning&&pages){
        // Pages are already being collected; uploaded images join this invoice as originals.
        if(files.some(f=>f.type==='application/pdf'))throw Error('A PDF must be the invoice’s only source. Tap Done for these pages, or remove them first.');
        for(const file of files)await retain({file,corners:null,method:'upload',width:null,height:null,automatic:false});
        return;
      }
      if(files.length===1&&['image/jpeg','image/png','image/webp'].includes(files[0].type)){
        if(!line){
          // White paper is not evidence of glare. Invoices get document checks, not the fabric heuristic.
          const found=await inspectDocumentFile(files[0]).catch(()=>null);
          if(found){setCandidate(files[0]);setIssue(null);setHint(found);return;}
        }else{
          const quality=await inspectPhoto(files[0],'overview');
          if(quality.issue&&quality.issue!=='glare'){setCandidate(files[0]);setIssue(quality.issue);return;}
        }
      }
      onFiles(files);
    }catch(e){setMessage(e instanceof Error?e.message:'Could not open photo.');if(scanning)setHint(e instanceof Error?e.message:'Could not open photo.');else setCamera(false);}
    finally{captureLock.current=false;setChecking(false);}
  }
  useEffect(() => {
    let alive = true,
      stream: MediaStream | undefined;
    if (initialUpload) {
      setMessage("Choose a PDF or images of the supplier’s invoice.");
      return;
    }
    // The document scanner owns the camera while scanning; never open a second stream.
    if (scanning) return;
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
  }, [initialUpload, scanning]);
  useEffect(()=>{if(!scanning)return;if(scanner.error&&scanner.error!=='capture')setMessage(cameraProblem[scanner.error]);else if(scanner.error==='capture')setHint('Capture could not finish. Use the shutter again or upload a file.');},[scanning,scanner.error]);
  const live=scanning?scanner.ready:camera;
  const take = () => {
    if(scanning){if(!waiting&&!captureLock.current)scanner.capture();return;}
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
  async function done(){
    if(!scan||!session||finishing.current||waiting)return;
    finishing.current=true;
    const s=stats.current,m=scanner.metrics,gaps=s.pageAt.slice(1).map((t,i)=>t-s.pageAt[i]);
    console.info('[invoice-scan]',{event:'done',session:session.id,pages:session.pages.length,firstPageMs:s.pageAt[0]?s.pageAt[0]-m.openedAt:null,medianGapMs:gaps.sort((a,b)=>a-b)[Math.floor(gaps.length/2)]??null,autoCaptures:m.autoCaptures,manualCaptures:m.manualCaptures,suppressedDuplicates:m.suppressed,manualAfterSuppressed:m.manualAfterSuppressed,cornerMisses:m.cornerMisses,captureFailures:m.failures,retakes:s.retakes,cornerAdjustments:s.cornerAdjustments,removedAfterAuto:s.removedAfterAuto,retentionMs:s.retentionMs});
    try{await scan.onDone(session.id);}finally{finishing.current=false;}
  }
  const mutate=(work:()=>Promise<ScanSession>)=>{setSaving(true);return work().then(setSession).catch(e=>setHint(e instanceof Error?e.message:'Could not change the saved pages.')).finally(()=>setSaving(false));};
  const frame=video.current?.videoWidth?{width:video.current.videoWidth,height:video.current.videoHeight}:null;
  const retakeNumber=retakeRow&&session?session.pages.findIndex(p=>p.rowId===retakeRow)+1:0;
  const caption=hint||(retakeNumber?`Retaking page ${retakeNumber} · ${documentGuidance(scanner.inspection,frame)}`:note||(scanner.duplicate?'Same page as before · tap the shutter to capture it again':documentGuidance(scanner.inspection,frame)));
  return (
    <section className="pe-camera pe-design">
      <header className="pe-top">
        <button aria-label="Save and leave" disabled={waiting} onClick={onClose}>
          <ChevronLeft size={18} />
        </button>
        <div>
          <strong>
            {line?'Item photograph':'Scan invoice'}
          </strong>
        </div>
        {line&&onSkip?<button disabled={busy} onClick={onSkip}>Skip</button>:null}
        {!line?<button disabled={waiting} aria-label="Capture options" aria-expanded={menu} onClick={()=>setMenu(value=>!value)}><MoreVertical size={20}/></button>:null}
      </header>
      {line && specialist ? specialist : null}
      {!line && menu ? (
        <div className="pe-entry-options pe-camera-options">
          {scanning&&pages?<button disabled={waiting} onClick={()=>{setMenu(false);setReviewing(true);}}>Review pages ({pages})</button>:null}
          {scanning?<button disabled={waiting} aria-pressed={auto} onClick={()=>{const next=!auto;setAuto(next);try{localStorage.setItem(AUTO_KEY,next?'auto':'manual');}catch{/* Preference is a convenience only. */}setMenu(false);}}>Auto capture: {auto?'On':'Off'}</button>:null}
          <button disabled={waiting} onClick={onManual}>
            Enter manually
          </button>
        </div>
      ) : null}
      {line ? (
        <>
          <div className="pe-photo-count">{index+1} of {total}</div>
          <div className="pe-camera-card">
            <strong>{line.name || String(line.supplierCode || "Item name not read")}</strong>
            <small>{String(line.supplierCode||'')} · {line.qty} {String(line.unit||'pcs')}</small>
          </div>
        </>
      ) : null}
      <div className="pe-viewfinder">
        <video ref={video} autoPlay playsInline muted onLoadedData={()=>setCamera(true)} hidden={Boolean(candidate)}/>
        {scanning&&live&&!candidate?<ScanOutline video={video} quad={scanner.quad}/>:null}
        {preview?<img src={preview} alt="Invoice photo to check"/>:null}
        {!preview?<div className="pe-camera-frame" aria-hidden="true"><Camera size={40}/><span>{line?'Photograph the item':'Place invoice inside the frame'}</span></div>:null}
        {waiting ? (
          <p role="status">
            <LoaderCircle className="pe-spin" />
            {checking?'Checking photo…':line ? "Saving on device…" : "Saving original…"}
          </p>
        ) : !live ? (
          <div
            style={{
              textAlign: "center",
              padding: 24,
              position: "relative",
              zIndex: 1,
            }}
          >
            <p className="pe-camera-state" role="status">{message}</p>
            {initialUpload ? (
              <button
                className="pe-primary"
                disabled={busy}
                onClick={() => input.current?.click()}
              >
                Choose document
              </button>
            ) : null}
            {scanning&&scanner.error&&scanner.error!=='denied'&&scanner.error!=='unsupported'?<button className="pe-primary" onClick={scanner.restart}>Reopen camera</button>:null}
          </div>
        ) : null}
      </div>
      <p className="pe-camera-guidance"
        role={scanning?"status":undefined}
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
            : scanning
              ? caption
              : "Fit the whole page in the frame"}
      </p>
      {error ? (
        <div role="alert" className="pe-notice">
          {error}
        </div>
      ) : null}
      {candidate?<div className="pe-camera-quality"><p role="alert">{unsaved||hint?hint:qualityHint(issue,true)}</p><div className="pe-actions">{unsaved?<><button disabled={waiting} onClick={()=>{setUnsaved(null);setCandidate(null);setHint('');}}>Discard</button><button disabled={waiting} onClick={()=>void retain(unsaved)}>Retry saving</button></>:<><button disabled={waiting} onClick={()=>{setCandidate(null);setIssue(null);setHint('');}}>Retake</button><button disabled={waiting} onClick={()=>{setHint('');onFiles([candidate]);}}>Use anyway</button></>}</div></div>:!initialUpload ? (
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
            disabled={waiting || !live}
            className="pe-shutter"
            aria-label={line?'Take item photograph':'Capture invoice page'}
            onClick={take}
          />
          {scanning&&pages?<button disabled={waiting} aria-label={`Done, read ${pages} saved page${pages>1?'s':''}`} onClick={()=>void done()}><Check />Done · {pages}</button>:line?<span style={{width:44}}/>:<button disabled={waiting} onClick={onManual}><Pencil size={19}/>Enter manually</button>}
        </div>
      ) : null}
      {!candidate&&!initialUpload?<p className="pe-camera-file-hint">{line?'One main design photo · Colour photos can be added later':'You can also upload a PDF or photo'}</p>:null}
      <input
        ref={input}
        className="pe-file"
        aria-label={line ? "Item photo file" : "Invoice document file"}
        type="file"
        accept={line ? "image/jpeg,image/png,image/webp" : scanning&&pages ? "image/jpeg,image/png,image/webp" : INVOICE_ACCEPT}
        multiple={!line}
        onChange={(e) => {
          if (e.target.files?.length) void choose(Array.from(e.target.files));
          e.target.value = "";
        }}
      />
      {scanning&&reviewing&&session&&scan?<ScanPages pages={session.pages} busy={waiting} onClose={()=>setReviewing(false)}
        onRetake={rowId=>{setReviewing(false);setRetakeRow(rowId);setNote('');scanner.rearm();}}
        onRemove={rowId=>{const page=session.pages.find(p=>p.rowId===rowId)?.page;if(page?.automatic&&Date.now()-page.capturedAt<30000)stats.current.removedAfterAuto++;return mutate(()=>removeScanPage(scan.scope,rowId));}}
        onMove={(rowId,delta)=>mutate(()=>moveScanPage(scan.scope,rowId,delta))}
        onCorners={async(rowId,corners)=>{const next=await setScanCorners(scan.scope,rowId,corners);stats.current.cornerAdjustments++;setSession(next);}}/>:null}
    </section>
  );
}

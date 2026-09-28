"use client";

import { useEffect, useRef, useState } from "react";
import { Camera, ChevronLeft, ImagePlus, Minus, Plus, Redo2, Undo2 } from "lucide-react";
import type { DecompositionJob, Region } from "@/lib/visual-decomposition/contracts";
import type { VoucherLine } from "@/lib/threadflo/voucher-config";
import { COLOURS, DECORATION, NECKLINES, PRODUCT_TYPES, suggestionsFromResult, visualCacheKey, type OwnerSuggestions } from "@/lib/threadflo/photo-review";
import { Button, Field, Photo, SearchInput, Sheet } from "./ui";

type Step = "camera" | "analyzing" | "review" | "refine";
type AttributeKey = "visualType" | "visualColorName" | "visualCollar" | "visualDecoration" | "visualFabric";
type Point = { x: number; y: number; label: number };

function plainPart(label: string) {
  if (/collar|neckline/i.test(label)) return "Neckline";
  if (/placket|opening/i.test(label)) return "Front opening";
  if (/sleeve/i.test(label)) return "Sleeve";
  if (/body/i.test(label)) return "Body";
  return "Selected area";
}

const FIELDS: { key: AttributeKey; label: string; options: string[] }[] = [
  { key: "visualType", label: "Product type", options: PRODUCT_TYPES },
  { key: "visualColorName", label: "Colour", options: COLOURS },
  { key: "visualCollar", label: "Neckline", options: NECKLINES },
  { key: "visualDecoration", label: "Decoration", options: DECORATION },
  { key: "visualFabric", label: "Fabric", options: ["Cotton", "Silk", "Chanderi", "Other"] },
];

export function PurchaseVisionWatcher({ lines, onPatch }: { lines: VoucherLine[]; onPatch: (index: number, patch: Partial<VoucherLine>) => void }) {
  const signature = lines.map(line => `${line.id}:${line.visualJobId || ""}:${line.visualStatus || ""}`).join("|");
  const patchRef = useRef(onPatch), linesRef = useRef(lines);
  patchRef.current = onPatch; linesRef.current = lines;
  useEffect(() => {
    const pending = lines.filter(line => line.visualJobId && line.visualStatus === "processing");
    if (!pending.length) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const revisions = new Map<string, string>();
    const tick = async () => {
      await Promise.all(pending.map(async original => {
        const response = await fetch(`/api/visual-decomposition/jobs/${original.visualJobId}`, {signal: controller.signal}).catch(() => null);
        if (controller.signal.aborted || !response) return;
        const job = response.ok ? await response.json().catch(() => null) as DecompositionJob | null : null;
        if (controller.signal.aborted) return;
        const index = linesRef.current.findIndex(line => line.id === original.id && line.visualJobId === original.visualJobId);
        const line = linesRef.current[index];
        if (!line || line.visualStatus !== "processing") return;
        if (response.status === 404) { patchRef.current(index, { visualStatus: "failed" }); return; }
        if (!response.ok) return;
        if (!job || controller.signal.aborted) return;
        if (job.status === "failed") { patchRef.current(index, { visualStatus: "failed" }); return; }
        const revision = `${job.status}:${job.updatedAt}`;
        if (!job.result || revisions.get(job.id) === revision) return;
        revisions.set(job.id, revision);
        const complete = job.status === "ready" || job.status === "needs_review";
        const suggestions = suggestionsFromResult(job.result, String(line.category || line.visualType || ""), String(line.visualFabricOriginal || ""));
        patchRef.current(index, { visualStatus: complete ? "ready" : "processing", visualPreview: true, ...applySuggestions(line, suggestions) });
        if (!complete) return;
        const productId = line.pid || `draft:${line.id}`;
        const originals = job.result.semantic?.originalProposals || [];
        if (job.result.semantic && (originals.length || job.result.semantic.proposals.length)) {
          void fetch("/api/intelligence/predictions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ productId, imageId: line.visualImageId || "", proposals: originals.length ? originals : job.result.semantic.proposals, modelOutput: job.result.semantic.modelOutput, modelId: job.result.semantic.modelId, modelVersion: job.result.semantic.modelVersion }) }).catch(() => undefined);
        }
        try { if (line.pid && line.photo) localStorage.setItem(visualCacheKey(String(line.pid), String(line.photo)), JSON.stringify({ ...suggestions, visualJobId: line.visualJobId })); } catch { /* Optional device cache. */ }
      }));
      if (!controller.signal.aborted) timer = setTimeout(() => void tick(), 1000);
    };
    void tick();
    return () => { controller.abort(); clearTimeout(timer); };
    // Job identity drives subscriptions; refs hold the latest edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);
  return null;
}

export function applySuggestions(line: VoucherLine, suggestions: OwnerSuggestions): Partial<VoucherLine> {
  const patch: Partial<VoucherLine> = {};
  (Object.keys(suggestions) as AttributeKey[]).forEach(key => {
    if (!line[key] || (line.visualReview !== "edited" && suggestions[key] !== "Not identified" && (String(line[key]) === "Not identified" || line[key] === line[`${key}Original`]))) {
      patch[`${key}Original`] = suggestions[key];
      patch[key] = suggestions[key];
    }
  });
  return patch;
}

export function rememberedVisual(productId: string, photo: string): Partial<VoucherLine> | null {
  try {
    const saved = localStorage.getItem(visualCacheKey(productId, photo));
    if (!saved) return null;
    const parsed = JSON.parse(saved) as OwnerSuggestions & { visualJobId?: string };
    return { ...parsed, visualStatus: "ready", visualOrigin: "master", visualReused: true };
  } catch { return null; }
}

async function remember(line: VoucherLine, field: string, previous: string, next: string, reviewer = "", businessId = "") {
  const payload = { regionId: String(line.visualRegion || line.id), originalValue: previous, correctedValue: next, source: "purchase", field, modelId: "threadflo.garment-layout-heuristics", modelVersion: "1.0.0", createdAt: new Date().toISOString(), verified: false, productId: line.pid || "", imageId: line.visualImageId || "", lineId: line.id, reviewer, businessId };
  localStorage.setItem(`threadflo:visual-correction:${line.id}:${field}`, JSON.stringify(payload));
  const response = await fetch("/api/visual-decomposition/corrections", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) }).catch(() => null);
  if (!response) return "The correction could not be saved. The original suggestion is still on this line.";
  const body = await response.json().catch(() => null) as { error?: string } | null;
  return body?.error || "";
}

export function GarmentCapture({ line, onClose, onAccept }: { line: VoucherLine; onClose: () => void; onAccept: (file: File) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const upload = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string>("");
  const [file, setFile] = useState<File | null>(null);
  const [camera, setCamera] = useState<"starting" | "live" | "unavailable">("starting");
  useEffect(() => {
    let stream: MediaStream | null = null;
    let active = true;
    navigator.mediaDevices?.getUserMedia({ video: { facingMode: "environment" }, audio: false }).then(next => {
      if (!active) { next.getTracks().forEach(track => track.stop()); return; }
      stream = next;
      if (video.current) video.current.srcObject = next;
      setCamera("live");
    }).catch(() => { if (active) setCamera("unavailable"); });
    return () => { active = false; stream?.getTracks().forEach(track => track.stop()); };
  }, []);
  const take = () => {
    const source = video.current;
    if (!source?.videoWidth) return;
    const canvas = document.createElement("canvas");
    canvas.width = source.videoWidth; canvas.height = source.videoHeight;
    canvas.getContext("2d")?.drawImage(source, 0, 0);
    canvas.toBlob(blob => { if (!blob) return; const next = new File([blob], "garment.jpg", { type: "image/jpeg" }); setFile(next); setPreview(URL.createObjectURL(blob)); }, "image/jpeg", 0.92);
  };
  const choose = (picked?: File) => { if (!picked) return; setFile(picked); setPreview(URL.createObjectURL(picked)); };
  return <section className="tf-capture">
    <header className="tf-top"><button type="button" className="tf-back" style={{ color: "#fff" }} aria-label="Back to items" onClick={onClose}><ChevronLeft/></button><div className="tf-grow"><div className="tf-name">{line.code}</div><div className="tf-sub" style={{ color: "#fff" }}>{line.name}</div></div></header>
    <div className="tf-capture-stage">{preview ? <img src={preview} alt="Photograph of the garment"/> : camera === "live" ? <video ref={video} autoPlay playsInline muted/> : <p className="tf-sub" style={{ color: "#fff" }}>{camera === "starting" ? "Opening the camera…" : "The camera is unavailable. Upload a photograph instead."}</p>}</div>
    <footer className="tf-capture-bar">
      <p>Take a clear photo of the full garment.</p>
      {preview ? <div className="tf-actions"><Button onClick={() => { setPreview(""); setFile(null); }}>Retake</Button><Button variant="primary" onClick={() => file && onAccept(file)}>Use this photo</Button></div> : <div className="tf-capture-controls"><button type="button" className="tf-icon-button" aria-label="Upload a photograph" onClick={() => upload.current?.click()}><ImagePlus/></button>{camera === "live" ? <button type="button" className="tf-shutter" aria-label="Take photo" onClick={take}/> : <span/>}<span/></div>}
    </footer>
    <input ref={upload} className="tf-file" type="file" accept="image/jpeg,image/png,image/webp" onChange={event => { choose(event.target.files?.[0]); event.target.value = ""; }}/>
  </section>;
}

export function AnalysisScreen({ line, onClose, onRetry }: { line: VoucherLine; onClose: () => void; onRetry: () => void }) {
  const uploadFailed = line.visualUploadStatus === "failed";
  const uploading = line.visualUploadStatus === "uploading";
  const failed = line.visualStatus === "failed";
  const title = uploadFailed ? "The photograph is still here." : uploading ? "Saving photograph." : failed ? "The photograph is saved." : "Analyzing photo.";
  const detail = uploadFailed ? "It has not been saved permanently yet. You can try again." : failed ? "You can try the reading again later." : "You can go back to the invoice. This usually takes less than a minute.";
  return <section className="tf-capture tf-light">
    <header className="tf-top"><button type="button" className="tf-back" aria-label="Back to items" onClick={onClose}><ChevronLeft/></button><div className="tf-grow"><div className="tf-name">{line.code}</div><div className="tf-sub">{line.name}</div></div></header>
    <div className="tf-body">
      <div className="tf-card tf-horizontal"><Photo src={line.photo}/><div><strong>{title}</strong><p className="tf-sub">{detail}</p></div></div>
      {line.photoPending ? <p className="tf-sub">Confirm which product this is before the photograph is linked.</p> : null}
      {uploadFailed || failed ? <Button onClick={onRetry}>Try again</Button> : <Button variant="primary" onClick={onClose}>Back to invoice</Button>}
    </div>
  </section>;
}

export function AttributeReview({ line, onClose, onChange, onLater, reviewer = "", businessId = "" }: { line: VoucherLine; onClose: () => void; onChange: (patch: Partial<VoucherLine>) => void; onLater: () => void; reviewer?: string; businessId?: string }) {
  const [regions, setRegions] = useState<Region[]>([]);
  const [editing, setEditing] = useState<AttributeKey | null>(null);
  const [query, setQuery] = useState("");
  const [menu, setMenu] = useState(false);
  const [refining, setRefining] = useState(false);
  const [rejections, setRejections] = useState<Array<{ attribute: string; originalValue: string; reason: string }>>([]);
  const [notice, setNotice] = useState("");
  const image = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const jobId = String(line.visualJobId || "");
    if (!jobId) return;
    fetch(`/api/visual-decomposition/jobs/${jobId}`).then(response => response.ok ? response.json() : null).then((job: DecompositionJob | null) => { if (job?.result) { setRegions(job.result.regions.filter(region => region.kind === "component" && !region.model.id.includes("sam2"))); setRejections(job.result.semantic?.rejections || []); } }).catch(() => setRegions([]));
  }, [line.visualJobId, line.visualReused, line.visualStatus]);
  const selected = regions.find(region => region.id === line.visualRegion);
  const pick = async (key: AttributeKey, value: string) => {
    const message = await remember(line, key, String(line[`${key}Original`] || line[key] || ""), value, reviewer, businessId);
    setNotice(message);
    onChange({ [key]: value, visualReview: "edited" });
    setEditing(null); setQuery("");
  };
  const tap = (event: React.MouseEvent<HTMLImageElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - bounds.left) / bounds.width, y = (event.clientY - bounds.top) / bounds.height;
    const hit = regions.filter(region => x >= region.bboxNormalized.x && x <= region.bboxNormalized.x + region.bboxNormalized.width && y >= region.bboxNormalized.y && y <= region.bboxNormalized.y + region.bboxNormalized.height).sort((a, b) => a.bboxNormalized.width * a.bboxNormalized.height - b.bboxNormalized.width * b.bboxNormalized.height)[0];
    if (hit) { onChange({ visualRegion: hit.id, visualRegionLabel: plainPart(hit.label || "") }); setMenu(true); }
    else { onChange({ visualRegion: "custom", visualRegionLabel: "" }); setMenu(true); }
  };
  const field = FIELDS.find(item => item.key === editing);
  return <section className="tf-capture tf-light">
    <header className="tf-top"><button type="button" className="tf-back" aria-label="Back to items" onClick={onClose}><ChevronLeft/></button><div className="tf-grow"><div className="tf-name">{line.code}</div><div className="tf-sub">{line.name}</div></div></header>
    <div className="tf-body">
      <div className="tf-review-photo"><img ref={image} src={String(line.photo || "")} alt="" onClick={tap}/>{selected ? <span style={{ left: `${selected.bboxNormalized.x * 100}%`, top: `${selected.bboxNormalized.y * 100}%`, width: `${selected.bboxNormalized.width * 100}%`, height: `${selected.bboxNormalized.height * 100}%` }}/> : null}{line.visualMask ? <MaskOverlay runs={String(line.visualMask)} width={Number(line.visualMaskWidth || 1)} height={Number(line.visualMaskHeight || 1)}/> : null}</div>
      {line.visualStatus === "processing" ? <p className="tf-cap" role="status">Preview ready. Deeper analysis is still running; you can review these details now.</p> : null}
      <p className="tf-sub">Suggested details from this photograph. Changing one does not confirm the others.</p>
      {notice ? <p className="tf-cap">{notice}</p> : null}
      {rejections.map(rejection => <p className="tf-cap" key={rejection.attribute}>{rejection.reason} Original model output: {rejection.originalValue}.</p>)}
      <div className="tf-fields">{FIELDS.map(item => <button type="button" className="tf-field" key={item.key} onClick={() => setEditing(item.key)}><span>{item.label}</span><span className="tf-value">{String(line[item.key] || "Not identified")}</span></button>)}</div>
      {menu ? <div className="tf-card"><p className="tf-name">{line.visualRegion === "custom" ? "Name this part" : String(line.visualRegionLabel || "Selected area")}</p>{line.visualRegion === "custom" ? <Field label="Part" value={line.visualRegionLabel} onChange={value => onChange({ visualRegionLabel: String(value), visualReview: "edited" })}/> : null}<div className="tf-actions"><Button onClick={() => setEditing("visualCollar")}>Change label</Button><Button onClick={() => setRefining(true)}>Refine selection</Button><Button onClick={() => { onChange({ visualRegion: "", visualRegionLabel: "", visualMask: "" }); setMenu(false); }}>Remove</Button></div></div> : null}
      <Button variant="primary" onClick={onClose}>Continue to purchase</Button>
      <button type="button" className="tf-link" onClick={onLater}>I&apos;ll review later</button>
    </div>
    {field ? <Sheet title={field.label} onClose={() => setEditing(null)}><SearchInput value={query} onChange={setQuery} placeholder="Search or type your own"/><div className="tf-list">{field.options.filter(option => option.toLowerCase().includes(query.toLowerCase())).map(option => <button type="button" className="tf-row" key={option} onClick={() => void pick(field.key, option)}><span className="tf-grow">{option}</span></button>)}{query && !field.options.some(option => option.toLowerCase() === query.toLowerCase()) ? <button type="button" className="tf-row" onClick={() => void pick(field.key, query)}><span className="tf-grow">Use “{query}”</span></button> : null}</div></Sheet> : null}
    {refining ? <RefineSelection line={line} region={selected} reviewer={reviewer} businessId={businessId} onClose={() => setRefining(false)} onSave={mask => { onChange({ ...mask, visualReview: "edited" }); setRefining(false); }}/> : null}
  </section>;
}

function MaskOverlay({ runs, width, height }: { runs: string; width: number; height: number }) {
  const parsed = JSON.parse(runs) as number[][];
  return <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none">{parsed.slice(0, 400).map(([y, x1, x2], index) => <line key={index} x1={x1} x2={x2} y1={y} y2={y} stroke="var(--tf-brand)" strokeWidth={Math.max(2, height / 180)}/>)}</svg>;
}

function RefineSelection({ line, region, onClose, onSave, reviewer = "", businessId = "" }: { line: VoucherLine; region?: Region; onClose: () => void; onSave: (patch: Partial<VoucherLine>) => void; reviewer?: string; businessId?: string }) {
  const [history, setHistory] = useState<Point[][]>([[]]);
  const [cursor, setCursor] = useState(0);
  const [mode, setMode] = useState<1 | 0>(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [mask, setMask] = useState<{ runs: number[][]; width: number; height: number } | null>(null);
  const points = history[cursor] || [];
  const update = async (nextPoints: Point[]) => {
    setBusy(true); setError("");
    const response = await fetch("/api/visual-decomposition/refine", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ imageUrl: line.photo, box: region?.bboxOriginal || null, points: nextPoints }) }).catch(() => null);
    setBusy(false);
    if (!response?.ok) { setError("The outline could not be updated. The photograph is still saved."); return; }
    const body = await response.json() as { runs: number[][]; bbox: { width: number; height: number } };
    const image = new window.Image();
    image.src = String(line.photo || "");
    setMask({ runs: body.runs, width: image.naturalWidth || body.bbox.width, height: image.naturalHeight || body.bbox.height });
  };
  const push = (point: Point) => {
    const next = [...points, point];
    const following = [...history.slice(0, cursor + 1), next];
    setHistory(following); setCursor(following.length - 1);
    void update(next);
  };
  return <section className="tf-capture tf-light">
    <header className="tf-top"><button type="button" className="tf-back" aria-label="Cancel" onClick={onClose}><ChevronLeft/></button><div className="tf-name">Refine selection</div></header>
    <div className="tf-review-photo" onClick={event => { const image = event.currentTarget.querySelector("img"); if (!image?.naturalWidth) return; const bounds = image.getBoundingClientRect(); const x = (event.clientX - bounds.left) / bounds.width * image.naturalWidth; const y = (event.clientY - bounds.top) / bounds.height * image.naturalHeight; if (x < 0 || y < 0 || x > image.naturalWidth || y > image.naturalHeight) return; push({ x, y, label: mode }); }}><img src={String(line.photo || "")} alt=""/>{mask ? <MaskOverlay runs={JSON.stringify(mask.runs)} width={mask.width} height={mask.height}/> : null}</div>
    <footer className="tf-capture-bar tf-light-bar">
      {error ? <p>{error}</p> : <p>{busy ? "Updating the outline." : mode ? "Tap to add to the selection." : "Tap to remove from the selection."}</p>}
      <div className="tf-actions"><Button aria-pressed={mode === 1} onClick={() => setMode(1)}><Plus/>Add</Button><Button aria-pressed={mode === 0} onClick={() => setMode(0)}><Minus/>Remove</Button><Button disabled={cursor === 0} onClick={() => { const next = Math.max(0, cursor - 1); setCursor(next); if (history[next]?.length) void update(history[next]); else setMask(null); }}><Undo2/>Undo</Button><Button disabled={cursor >= history.length - 1} onClick={() => { const next = Math.min(history.length - 1, cursor + 1); setCursor(next); if (history[next]?.length) void update(history[next]); }}><Redo2/>Redo</Button></div>
      <Button variant="primary" disabled={!mask} onClick={() => { if (!mask) return; void remember(line, "mask", "", "refined selection", reviewer, businessId); onSave({ visualMask: JSON.stringify(mask.runs), visualMaskWidth: mask.width, visualMaskHeight: mask.height }); }}>Save selection</Button>
      <button type="button" className="tf-link" onClick={onClose}>Cancel</button>
    </footer>
  </section>;
}

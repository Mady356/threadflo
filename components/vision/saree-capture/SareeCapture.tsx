"use client";
import { useEffect, useRef, useState } from "react";
import { captureJSON, saveAcquiredSource } from "@/lib/smart-capture/client";
import { layoutDeclarationComplete, type CoverageAssessment, type SessionAsset, type VisionView } from "@/lib/vision/capture-session";
import { SAREE_VIEWS, VIEW_GUIDANCE, type PurchaseContext } from "@/lib/vision/guided-flow";
import { pointerToNormalized, translateGeometry, type Point, type RegionGeometry, type RegionKind } from "@/lib/vision/region-geometry";
import "../guided-product-camera.css";
import "./saree-capture.css";

type Screen = "views" | "camera" | "annotate" | "coverage";
type Shot = SessionAsset & { url?: string; width?: number; height?: number };
type RegionRow = { id: string; region_type: RegionKind; geometry: RegionGeometry; review_status: string; revision: number; generation: number; asset_id: string; label: string | null; attributes_accepted: false };
type Status = {
  id: string; revision: number; workflow: string; missingViews: VisionView[]; wholeLayoutVerified: boolean;
  taskStatuses: Record<string, string>; processing: string; review: string; reviewRequired: boolean; assets: Shot[];
  reviewed?: CoverageAssessment[];
};

const SYNTHETIC = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1200"><rect width="800" height="1200" fill="#f4efe6"/><rect x="80" y="80" width="640" height="1040" fill="#efe2cf" stroke="#8b9ec4"/><text x="100" y="160" font-size="32" fill="#1a1a2e">Synthetic test saree</text><text x="100" y="210" font-size="20" fill="#6b6f84">Not a customer photograph</text></svg>')}`;

export function SareeCapture({
  draftId, lineId, entityId, label, onClose, preview = false, initialStep = "views",
}: PurchaseContext & { label: string; onClose: () => void; preview?: boolean; initialStep?: Screen }) {
  const purchase = { draftId, lineId, entityId };
  const [screen, setScreen] = useState<Screen>(initialStep);
  const [view, setView] = useState<VisionView>("overview");
  const [status, setStatus] = useState<Status | null>(preview ? previewStatus() : null);
  const [regions, setRegions] = useState<RegionRow[]>(preview ? [previewRegion()] : []);
  const [canReview, setCanReview] = useState(preview);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [foldAttempts, setFoldAttempts] = useState(0);
  const [foldMessage, setFoldMessage] = useState("");
  const held = useRef(purchase);
  held.current = purchase;

  useEffect(() => {
    if (preview) return;
    let alive = true;
    const key = sessionKey(draftId, lineId);
    setBusy(true);
    void captureJSON("/api/vision/sessions", { entity: entityId, mode: "product", targetType: "draft", targetId: draftId, lineId, idempotencyKey: key })
      .then(row => { if (alive) setStatus(row as unknown as Status); })
      .catch(cause => { if (alive) setError(cause instanceof Error ? cause.message : "The capture session could not be opened."); })
      .finally(() => { if (alive) setBusy(false); });
    void captureJSON("/api/vision/guided-capture").then(row => { if (alive) setCanReview(Boolean(row.canReview)); }).catch(() => {});
    return () => { alive = false; };
  }, [preview, draftId, lineId, entityId]);

  useEffect(() => {
    if (preview || !status) return;
    void captureJSON(`/api/vision/sessions/${status.id}/regions`).then(row => setRegions((row.regions as RegionRow[]) || [])).catch(() => {});
  }, [preview, status?.id]);

  const assets = status?.assets || [];
  const active = (role: VisionView) => assets.find(asset => asset.view === role && asset.active && asset.stored);
  const selected = active(view) || assets.find(asset => asset.view === view);

  async function storeFile(file: File) {
    if (!status) return;
    setBusy(true); setError(""); setPendingFile(file);
    try {
      const size = await readSize(file);
      const saved = await saveAcquiredSource(file, { entity: entityId, mode: "product", targetType: "draft", targetId: draftId, lineId }, { pageId: crypto.randomUUID(), version: 1, method: "upload" });
      const next = await captureJSON(`/api/vision/sessions/${status.id}/assets`, { revision: status.revision, assetId: saved.id, view }) as unknown as Status;
      const shot = next.assets.find(asset => asset.assetId === saved.id);
      if (shot) shot.url = URL.createObjectURL(file), shot.width = size.width, shot.height = size.height;
      setStatus(next); setPendingFile(null); setScreen("views");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Save failed. This photo is still here to retry.");
    } finally { setBusy(false); }
  }

  async function submit() {
    if (!status) return;
    setBusy(true); setError("");
    try { setStatus(await captureJSON(`/api/vision/sessions/${status.id}/submit`, { revision: status.revision }) as unknown as Status); setScreen("coverage"); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Submission did not finish. The photographs stay saved."); }
    finally { setBusy(false); }
  }

  async function fold() {
    if (!status) return;
    if (foldAttempts >= 1) { setFoldMessage("Coverage stays unverified. You can submit for review."); return; }
    setBusy(true);
    try {
      const next = await captureJSON(`/api/vision/sessions/${status.id}/corrections`, { revision: status.revision, code: "potential_fold" }) as Status & { correction?: { message: string; attempts: number } };
      setStatus(next); setFoldAttempts(next.correction?.attempts || foldAttempts + 1); setFoldMessage(next.correction?.message || "One more view can show cloth hidden by a fold.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "The fold note could not be saved."); }
    finally { setBusy(false); }
  }

  async function removeRegion(region: RegionRow) {
    if (preview) { setRegions(list => list.map(item => item.id === region.id ? { ...item, review_status: "removed" } : item)); return; }
    if (!status) return;
    setBusy(true); setError("");
    try {
      await captureJSON(`/api/vision/sessions/${status.id}/regions`, { action: "remove", regionId: region.id, revision: region.revision });
      const listed = await captureJSON(`/api/vision/sessions/${status.id}/regions`);
      setRegions((listed.regions as RegionRow[]) || []);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "The region could not be removed."); }
    finally { setBusy(false); }
  }

  async function saveRegion(geometry: RegionGeometry, kind: RegionKind, current?: RegionRow, label?: string) {
    if (!selected?.assetId || !selected.width || !selected.height) { setError("Open the current photograph before saving a region."); return; }
    if (preview) {
      const row: RegionRow = { id: current ? current.id : crypto.randomUUID(), region_type: kind, geometry, review_status: "saved", revision: (current?.revision || 0) + 1, generation: selected.generation, asset_id: selected.assetId, label: label || null, attributes_accepted: false };
      setRegions(list => current ? list.map(item => item.id === current.id ? { ...item, review_status: "superseded" } : item).concat({ ...row, id: crypto.randomUUID() }) : list.concat(row));
      return;
    }
    if (!status) return;
    setBusy(true); setError("");
    try {
      await captureJSON(`/api/vision/sessions/${status.id}/regions`, {
        assetId: selected.assetId, generation: selected.generation, version: selected.version, sha256: selected.originalSha256,
        regionType: kind, geometry, width: selected.width, height: selected.height, orientation: 1, label: label || null,
        supersedesId: current?.id || null, baseRevision: current?.revision || null, idempotencyKey: `region-${crypto.randomUUID().slice(0, 18)}`,
      });
      const listed = await captureJSON(`/api/vision/sessions/${status.id}/regions`);
      setRegions((listed.regions as RegionRow[]) || []);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "The region could not be saved."); }
    finally { setBusy(false); }
  }

  return (
    <section className="gpc" aria-label="Specialist saree capture">
      <header>
        <button type="button" onClick={onClose}>Return to purchase</button>
        <div>
          <strong>Purchase · Saree photographs</strong>
          <small>{label} · {held.current.draftId}</small>
        </div>
        <span />
      </header>
      <p className="gpc-note">Line {held.current.lineId}. Leaving this screen keeps the purchase draft.</p>
      {busy ? <p role="status">Saving…</p> : null}
      {error ? <p role="alert">{error}{pendingFile ? <button type="button" onClick={() => void storeFile(pendingFile)}>Retry save</button> : null}</p> : null}
      {screen === "views" ? (
        <>
          <ol className="gpc-region-list">
            {SAREE_VIEWS.map(role => {
              const shot = active(role);
              const required = role !== "motif_detail";
              return <li key={role}><button type="button" onClick={() => { setView(role); setScreen("camera"); }}>{role.replace("_", " ")}{required ? "" : " · optional"}<small>{shot ? `Saved · generation ${shot.generation}` : "Missing"}</small></button></li>;
            })}
          </ol>
          <p className="gpc-note">{VIEW_GUIDANCE[view]} Four stored photographs do not mean the saree is unfolded.</p>
          {foldMessage ? <p role="status">{foldMessage}</p> : null}
          <div className="gpc-actions">
            <button type="button" disabled={busy} onClick={() => void fold()}>Fold may be hiding cloth</button>
            <button type="button" className="gpc-primary" disabled={busy || !status || status.missingViews.length > 0} onClick={() => void submit()}>Submit for review</button>
            <button type="button" disabled={!selected?.url} onClick={() => setScreen("annotate")}>Mark regions</button>
            <button type="button" onClick={() => setScreen("coverage")}>Coverage</button>
          </div>
        </>
      ) : null}
      {screen === "camera" ? <CameraStep view={view} busy={busy} onCancel={() => setScreen("views")} onFile={file => void storeFile(file)} /> : null}
      {screen === "annotate" && selected?.url ? (
        <Annotator
          url={selected.url}
          regions={regions.filter(region => region.asset_id === selected.assetId && region.review_status === "saved")}
          historical={regions.filter(region => region.asset_id === selected.assetId && region.review_status !== "saved").length}
          onBack={() => setScreen("views")}
          onSave={saveRegion}
          onRemove={region => void removeRegion(region)}
        />
      ) : null}
      {screen === "coverage" && status ? <Coverage status={status} canReview={canReview} preview={preview} onBack={() => setScreen("views")} onReviewed={setStatus} /> : null}
    </section>
  );
}

function CameraStep({ view, busy, onCancel, onFile }: { view: VisionView; busy: boolean; onCancel: () => void; onFile: (file: File) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [message, setMessage] = useState("Opening camera…");
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let stream: MediaStream | undefined;
    let alive = true;
    if (!navigator.mediaDevices?.getUserMedia) { setMessage("Camera unavailable. Choose a photo from this phone."); return; }
    void navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false }).then(next => {
      if (!alive) { next.getTracks().forEach(track => track.stop()); return; }
      stream = next;
      if (video.current) video.current.srcObject = next;
      setReady(true);
    }).catch(() => setMessage("Camera access is blocked. Allow it in the browser settings, or upload a photograph."));
    return () => { alive = false; stream?.getTracks().forEach(track => track.stop()); };
  }, []);
  return (
    <>
      <p>{VIEW_GUIDANCE[view]}</p>
      <div className="gpc-view">{ready ? <video ref={video} autoPlay playsInline muted /> : <p>{message}</p>}</div>
      <div className="gpc-actions">
        <button type="button" onClick={onCancel}>Cancel</button>
        <button type="button" onClick={() => document.getElementById(`saree-file-${view}`)?.click()}>Upload</button>
        <input id={`saree-file-${view}`} hidden type="file" accept="image/jpeg,image/png,image/webp" aria-label="Upload photograph" onChange={event => { const file = event.target.files?.[0]; if (file) onFile(file); }} />
        <button type="button" className="gpc-shutter" aria-label="Take photo" disabled={!ready || busy} onClick={() => {
          const node = video.current;
          if (!node?.videoWidth) return;
          const canvas = document.createElement("canvas");
          canvas.width = node.videoWidth; canvas.height = node.videoHeight;
          canvas.getContext("2d")?.drawImage(node, 0, 0);
          canvas.toBlob(blob => { if (blob) onFile(new File([blob], `${view}.jpg`, { type: "image/jpeg" })); }, "image/jpeg", 0.95);
        }} />
      </div>
    </>
  );
}

function Annotator({ url, regions, historical, onBack, onSave, onRemove }: {
  url: string; regions: RegionRow[]; historical: number; onBack: () => void;
  onSave: (geometry: RegionGeometry, kind: RegionKind, current?: RegionRow, label?: string) => Promise<void> | void;
  onRemove: (region: RegionRow) => void;
}) {
  const image = useRef<HTMLImageElement>(null);
  const [kind, setKind] = useState<RegionKind>("body");
  const [name, setName] = useState("");
  const [tool, setTool] = useState<"rectangle" | "polygon" | "adjust" | "pan">("rectangle");
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<Point>({ x: 0, y: 0 });
  const [draftRect, setDraftRect] = useState<RegionGeometry | null>(null);
  const [polygon, setPolygon] = useState<Point[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [adjusted, setAdjusted] = useState<RegionGeometry | null>(null);
  const origin = useRef<Point | null>(null);
  function at(event: React.PointerEvent) {
    const box = image.current?.getBoundingClientRect();
    return box ? pointerToNormalized({ x: event.clientX, y: event.clientY }, box) : null;
  }
  const current = regions.find(region => region.id === selected) || null;
  const shown = current && adjusted ? { ...current, geometry: adjusted } : null;
  const painted = shown ? regions.map(region => region.id === shown.id ? shown : region) : regions;
  return (
    <>
      <div className="gpc-view" style={{ overflow: "auto" }}>
        <div className="gpc-stage" style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}>
          <img ref={image} src={url} alt="Saree photograph being annotated" draggable={false} />
          <svg className="gpc-regions" viewBox="0 0 1 1" preserveAspectRatio="none" onPointerDown={event => {
            const point = at(event);
            if (!point) return;
            if (tool === "pan") { origin.current = { x: event.clientX - pan.x, y: event.clientY - pan.y }; return; }
            if (tool === "polygon") { setPolygon(points => [...points, point]); return; }
            if (tool === "adjust" && current) { origin.current = point; setAdjusted(current.geometry); return; }
            origin.current = point; setDraftRect({ kind: "rectangle", x: point.x, y: point.y, width: 0.001, height: 0.001 });
          }} onPointerMove={event => {
            const point = at(event);
            if (!origin.current || !point) return;
            if (tool === "pan") { setPan({ x: event.clientX - origin.current.x, y: event.clientY - origin.current.y }); return; }
            if (tool === "adjust" && current) { setAdjusted(translateGeometry(current.geometry, point.x - origin.current.x, point.y - origin.current.y) || current.geometry); return; }
            if (tool !== "rectangle") return;
            setDraftRect({ kind: "rectangle", x: Math.min(origin.current.x, point.x), y: Math.min(origin.current.y, point.y), width: Math.abs(point.x - origin.current.x), height: Math.abs(point.y - origin.current.y) });
          }} onPointerUp={() => { origin.current = null; }}>
            {painted.map(region => region.geometry.kind === "rectangle"
              ? <rect key={region.id} x={region.geometry.x} y={region.geometry.y} width={region.geometry.width} height={region.geometry.height} fill={region.id === selected ? "#8b9ec455" : "#8b9ec422"} stroke="#1a1a2e" strokeWidth={0.004} onPointerDown={event => { event.stopPropagation(); setSelected(region.id); setKind(region.region_type); setName(region.label || ""); }} />
              : <polygon key={region.id} points={region.geometry.points.map(point => `${point.x},${point.y}`).join(" ")} fill="#c4a57433" stroke="#1a1a2e" strokeWidth={0.004} onPointerDown={event => { event.stopPropagation(); setSelected(region.id); setKind(region.region_type); }} />)}
            {draftRect?.kind === "rectangle" ? <rect x={draftRect.x} y={draftRect.y} width={draftRect.width} height={draftRect.height} fill="transparent" stroke="#1a1a2e" strokeWidth={0.004} /> : null}
          </svg>
        </div>
      </div>
      <p className="gpc-note">{historical ? `${historical} earlier region${historical > 1 ? "s" : ""} on this photograph stay historical.` : "A region outline does not identify the motif or accept a product attribute."}</p>
      <label>Region<select value={kind} onChange={event => setKind(event.target.value as RegionKind)}>{(["body", "border", "pallu", "motif"] as RegionKind[]).map(item => <option key={item}>{item}</option>)}</select></label>
      <label>Name<input value={name} maxLength={80} onChange={event => setName(event.target.value)} placeholder="Optional label" /></label>
      <div className="gpc-actions">
        {(["rectangle", "polygon", "adjust", "pan"] as const).map(item => <button type="button" key={item} aria-pressed={tool === item} onClick={() => setTool(item)}>{item}</button>)}
        <button type="button" onClick={() => setZoom(value => value === 1 ? 1.5 : value === 1.5 ? 2 : 1)}>Zoom {zoom}×</button>
        <button type="button" disabled={!draftRect || draftRect.kind !== "rectangle" || draftRect.width < 0.01} onClick={() => { if (draftRect) void onSave(draftRect, kind, undefined, name); setDraftRect(null); }}>Save rectangle</button>
        <button type="button" disabled={polygon.length < 3} onClick={() => { void onSave({ kind: "polygon", points: polygon }, kind, undefined, name); setPolygon([]); }}>Save polygon</button>
        <button type="button" disabled={!current || !adjusted} onClick={() => { if (current && adjusted) void onSave(adjusted, kind, current, name); setAdjusted(null); }}>Save adjustment</button>
        <button type="button" disabled={!current} onClick={() => current && void onSave(current.geometry, kind, current, name)}>Reclassify</button>
        <button type="button" disabled={!current} onClick={() => current && onRemove(current)}>Remove</button>
        <button type="button" onClick={onBack}>Done</button>
      </div>
    </>
  );
}

function Coverage({ status, canReview, preview, onBack, onReviewed }: { status: Status; canReview: boolean; preview: boolean; onBack: () => void; onReviewed: (status: Status) => void }) {
  const [declaration, setDeclaration] = useState({ body: false, border: false, pallu: false, spatial: false });
  const [state, setState] = useState<CoverageAssessment["state"]>("uncertain");
  const [note, setNote] = useState("");
  const rows: [string, string][] = [
    ["Workflow", status.workflow],
    ["Required views", status.missingViews.length ? status.missingViews.join(", ") : "satisfied"],
    ["Whole layout", status.wholeLayoutVerified ? "verified" : "unverified"],
    ["Body palette", status.taskStatuses.body_palette],
    ["Border geometry", status.taskStatuses.border_geometry],
    ["Motif similarity", status.taskStatuses.motif_similarity],
    ["Processing", status.processing],
    ["Attribute review", "not accepted"],
  ];
  return (
    <>
      <div className="gpc-status">{rows.map(([name, value]) => <div key={name}><span>{name}</span><strong>{value}</strong></div>)}</div>
      <p className="gpc-note">Whole-layout verification is separate from motif evidence and from accepted product attributes.</p>
      {canReview ? (
        <form onSubmit={event => {
          event.preventDefault();
          const overview = status.assets.find(asset => asset.view === "overview" && asset.active && asset.stored);
          const layout = { visibleRegions: { body: declaration.body, border: declaration.border, pallu: declaration.pallu }, spatialRelationships: declaration.spatial };
          if (state === "sufficient" && (!overview || !layoutDeclarationComplete(layout))) { setNote("Sufficient needs the current overview and all four visibility declarations."); return; }
          setNote("");
          const entry: CoverageAssessment = {
            task: "whole_layout", state, layout, attributesAccepted: false, assessedBy: "human", reviewed: true,
            sources: overview ? [{ assetId: overview.assetId, generation: overview.generation, version: overview.version, sha256: overview.originalSha256 }] : [],
            reason: null,
          };
          if (preview) { onReviewed({ ...status, wholeLayoutVerified: state === "sufficient", reviewRequired: state !== "sufficient", reviewed: [entry] }); return; }
          void captureJSON(`/api/vision/sessions/${status.id}/review`, { revision: status.revision, review: "reviewed", reviewed: [entry] }).then(row => onReviewed(row as unknown as Status));
        }}>
          <p>Visible enough to relate the regions?</p>
          {(["body", "border", "pallu", "spatial"] as const).map(item => <label key={item}><input type="checkbox" checked={declaration[item]} onChange={event => setDeclaration(current => ({ ...current, [item]: event.target.checked }))} /> {item === "spatial" ? "Spatial relationships" : item}</label>)}
          <select value={state} onChange={event => setState(event.target.value as CoverageAssessment["state"])}>
            <option value="uncertain">Uncertain</option>
            <option value="known_limited">Known limited</option>
            <option value="sufficient">Sufficient</option>
            <option value="unassessed">Unassessed</option>
          </select>
          <button type="submit" className="gpc-primary">Save coverage review</button>
          {note ? <p role="status">{note}</p> : null}
        </form>
      ) : <p className="gpc-note">Coverage review needs an owner, admin, or manager.</p>}
      <button type="button" onClick={onBack}>Back to photographs</button>
    </>
  );
}

function sessionKey(draftId: string, lineId: string) {
  const name = `threadflo:saree:${draftId}:${lineId}`;
  const existing = sessionStorage.getItem(name);
  if (existing) return existing;
  const key = `saree-${crypto.randomUUID().slice(0, 18)}`;
  sessionStorage.setItem(name, key);
  return key;
}

function readSize(file: File) {
  return new Promise<{ width: number; height: number }>((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => { resolve({ width: image.naturalWidth, height: image.naturalHeight }); URL.revokeObjectURL(url); };
    image.onerror = () => { URL.revokeObjectURL(url); reject(Error("This photograph could not be read.")); };
    image.src = url;
  });
}

function previewStatus(): Status {
  const asset = (view: VisionView, id: string): Shot => ({ assetId: id, view, stored: true, active: true, originalSha256: `sha-${view}`, generation: view === "overview" ? 2 : 1, version: 1, url: SYNTHETIC, width: 800, height: 1200 });
  return {
    id: "preview-session", revision: 2, workflow: "capturing", missingViews: [], wholeLayoutVerified: false,
    taskStatuses: { body_palette: "not_assessed", border_geometry: "not_assessed", motif_similarity: "not_assessed", whole_layout: "not_assessed" },
    processing: "pending", review: "unreviewed", reviewRequired: true,
    assets: [asset("overview", "overview"), asset("body_detail", "body"), asset("border_detail", "border"), asset("pallu_detail", "pallu"), asset("motif_detail", "motif")],
  };
}

function previewRegion(): RegionRow {
  return { id: "preview-region", region_type: "body", geometry: { kind: "rectangle", x: 0.2, y: 0.15, width: 0.5, height: 0.6 }, review_status: "saved", revision: 1, generation: 2, asset_id: "overview", label: null, attributes_accepted: false };
}

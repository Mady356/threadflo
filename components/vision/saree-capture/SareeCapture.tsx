"use client";
import { useEffect, useRef, useState } from "react";
import { captureJSON, saveAcquiredSource } from "@/lib/smart-capture/client";
import { GuidedProductCamera } from "@/components/vision/GuidedProductCamera";
import { layoutDeclarationComplete, type CoverageAssessment, type SessionAsset, type VisionView } from "@/lib/vision/capture-session";
import { SAREE_VIEWS, VIEW_GUIDANCE, sareeSessionRequest, sourcePhotoUrl, type PurchaseContext } from "@/lib/vision/guided-flow";
import { aspectAgrees, moveVertex, nearestVertex, pointerToNormalized, rectangleHandle, resizeRectangle, translateGeometry, uprightSize, type Point, type RegionGeometry, type RegionKind } from "@/lib/vision/region-geometry";
import "../guided-product-camera.css";
import "./saree-capture.css";

type Screen = "views" | "camera" | "annotate" | "coverage";
type Shot = SessionAsset & { url?: string; width?: number; height?: number };
type RegionRow = { id: string; region_type: RegionKind; geometry: RegionGeometry; review_status: string; revision: number; generation: number; asset_id: string; label: string | null; attributes_accepted: false };
type Status = {
  id: string; revision: number; workflow: string; missingViews: VisionView[]; wholeLayoutVerified: boolean;
  taskStatuses: Record<string, string>; processing: string; review: string; reviewRequired: boolean; assets: Shot[];
  reviewed?: CoverageAssessment[]; corrections?: { code: string; attempts: number }[];
};
type PhotoView = { assetId: string; url: string; width: number; height: number; orientation: number; error?: string };

const SYNTHETIC = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1200"><rect width="800" height="1200" fill="#f4efe6"/><rect x="80" y="80" width="640" height="1040" fill="#efe2cf" stroke="#8b9ec4"/><text x="100" y="160" font-size="32" fill="#1a1a2e">Synthetic test saree</text><text x="100" y="210" font-size="20" fill="#6b6f84">Not a customer photograph</text></svg>')}`;

export function SareeCapture({
  draftId, lineId, entityId, label, onClose = () => {}, preview = false, initialStep = "views", primaryAssetId = null, onOverviewReady, targetType = "draft",
}: PurchaseContext & { label: string; targetType?: "draft" | "product"; onClose?: () => void; preview?: boolean; initialStep?: Screen; primaryAssetId?: string | null; onOverviewReady?: (assetId: string) => void }) {
  const purchase = { draftId, lineId, entityId };
  const [screen, setScreen] = useState<Screen>(initialStep);
  const [view, setView] = useState<VisionView>("overview");
  const [status, setStatus] = useState<Status | null>(preview ? previewStatus() : null);
  const [regions, setRegions] = useState<RegionRow[]>(preview ? [previewRegion()] : []);
  const [canReview, setCanReview] = useState(preview);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [photos, setPhotos] = useState<Record<string, PhotoView>>(() => preview ? previewPhotos() : {});
  const [foldMessage, setFoldMessage] = useState("");
  const held = useRef(purchase);
  held.current = purchase;

  useEffect(() => {
    if (preview) return;
    let alive = true;
    setBusy(true);
    const unsaved = readUnsaved(draftId, lineId);
    void captureJSON("/api/vision/sessions", sareeSessionRequest({ draftId, lineId, entityId }, targetType))
      .then(row => { if (alive) { setStatus(row as unknown as Status); if (unsaved) setError(`The unsaved ${unsaved.replaceAll("_", " ")} photograph is no longer on this device. Capture it again.`); } })
      .catch(cause => { if (alive) setError(cause instanceof Error ? cause.message : "The capture session could not be opened."); })
      .finally(() => { if (alive) setBusy(false); });
    void captureJSON("/api/vision/guided-capture").then(row => { if (alive) setCanReview(Boolean(row.canReview)); }).catch(() => {});
    return () => { alive = false; };
  }, [preview, draftId, lineId, entityId, targetType]);

  useEffect(() => {
    if (preview || !status) return;
    void captureJSON(`/api/vision/sessions/${status.id}/regions`).then(row => setRegions((row.regions as RegionRow[]) || [])).catch(() => {});
  }, [preview, status]);

  useEffect(() => {
    if (!status) return;
    let alive = true;
    for (const asset of status.assets) {
      if (preview) {
        if (asset.url && asset.width && asset.height) setPhotos(current => ({ ...current, [asset.assetId]: { assetId: asset.assetId, url: asset.url || "", width: asset.width || 0, height: asset.height || 0, orientation: 1 } }));
        continue;
      }
      if (!asset.stored) continue;
      void captureJSON(`/api/capture/assets/${asset.assetId}?metadata=1`).then(meta => {
        if (!alive) return;
        const original = (meta.metadata as { original?: { width_px?: number; height_px?: number } } | null)?.original;
        const orientation = Number(meta.orientation) || 1;
        const size = uprightSize(original?.width_px || 0, original?.height_px || 0, orientation);
        setPhotos(current => ({ ...current, [asset.assetId]: size
          ? { assetId: asset.assetId, url: sourcePhotoUrl(asset.assetId), width: size.width, height: size.height, orientation }
          : { assetId: asset.assetId, url: "", width: 0, height: 0, orientation, error: "The stored photograph has no verified dimensions." } }));
      }).catch(cause => {
        if (!alive) return;
        setPhotos(current => ({ ...current, [asset.assetId]: { assetId: asset.assetId, url: "", width: 0, height: 0, orientation: 1, error: cause instanceof Error ? cause.message : "The stored photograph could not be opened." } }));
      });
    }
    return () => { alive = false; };
  }, [preview, status]);

  const assets = status?.assets || [];
  const editable = !status || status.workflow === "draft" || status.workflow === "capturing";
  const foldAttempts = status?.corrections?.find(item => item.code === "potential_fold")?.attempts || 0;
  const active = (role: VisionView) => assets.find(asset => asset.view === role && asset.active && asset.stored);
  const selected = active(view) || assets.find(asset => asset.view === view);
  const selectedPhoto = selected ? photos[selected.assetId] : undefined;

  async function storeFile(file: File) {
    if (!status || !editable) throw Error("This session is closed.");
    setBusy(true); setError(""); setPendingFile(file);
    try {
      const saved = await saveAcquiredSource(file, { entity: entityId, mode: "product", targetType, targetId: draftId, lineId }, { pageId: crypto.randomUUID(), version: 1, method: "upload" });
      const next = await captureJSON(`/api/vision/sessions/${status.id}/assets`, { revision: status.revision, assetId: saved.id, view }) as unknown as Status;
      setStatus(next); setPendingFile(null); clearUnsaved(draftId, lineId);
      if (view === "overview" && !primaryAssetId) onOverviewReady?.(saved.id);
      setScreen("views");
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Save failed. This photo is still here to retry.";
      rememberUnsaved(draftId, lineId, view);
      setError(message);
      throw cause instanceof Error ? cause : Error(message);
    } finally { setBusy(false); }
  }

  async function reusePurchasePhoto() {
    if (!status || !primaryAssetId || active("overview")) return;
    setBusy(true); setError("");
    try { setStatus(await captureJSON(`/api/vision/sessions/${status.id}/assets`, { revision: status.revision, assetId: primaryAssetId, view: "overview" }) as unknown as Status); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "The purchase photograph could not be used."); }
    finally { setBusy(false); }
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
      const next = await captureJSON(`/api/vision/sessions/${status.id}/corrections`, { revision: status.revision, code: "potential_fold" }) as Status & { correction?: { message: string } };
      setStatus(next); setFoldMessage(next.correction?.message || "Open one end so the pallu and border show, then take one more photo.");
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
    if (!selected?.assetId || !selectedPhoto?.width || !selectedPhoto.height || selectedPhoto.error) { setError(selectedPhoto?.error || "Open the current photograph before saving a region."); return; }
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
        regionType: kind, geometry, width: selectedPhoto.width, height: selectedPhoto.height, orientation: selectedPhoto.orientation, label: label || null,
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
        <button type="button" onClick={onClose}>{targetType === "product" ? "Return to Passport" : "Return to purchase"}</button>
        <div>
          <strong>{targetType === "product" ? "Passport" : "Purchase"} · Saree photographs</strong>
          <small>{label} · {held.current.draftId}</small>
        </div>
        <span />
      </header>
      <p className="gpc-note">{targetType === "product" ? "Photographs attach to this product. Nothing on the Passport changes until a reviewer approves it." : `Line ${held.current.lineId}. Leaving this screen keeps the purchase draft.`}</p>
      {busy ? <p role="status">Saving…</p> : null}
      {error ? <p role="alert">{error}{pendingFile ? <button type="button" onClick={() => { void storeFile(pendingFile).catch(() => undefined); }}>Retry save</button> : null}</p> : null}
      {screen === "views" ? (
        <>
          <ol className="gpc-region-list">
            {SAREE_VIEWS.map(role => {
              const shot = active(role);
              const required = role !== "motif_detail";
              return <li key={role}><button type="button" onClick={() => { setView(role); if (editable) setScreen("camera"); }}>{role.replaceAll("_", " ")}{required ? "" : " · optional"}<small>{shot ? `Saved · generation ${shot.generation}` : "Missing"}</small></button></li>;
            })}
          </ol>
          <p className="gpc-note">{VIEW_GUIDANCE[view]} Four stored photographs do not mean the saree is unfolded.</p>
          {foldMessage ? <p role="status">{foldMessage}</p> : null}
          <div className="gpc-actions">
            {primaryAssetId && !active("overview") ? <button type="button" disabled={busy || !editable} onClick={() => void reusePurchasePhoto()}>Use purchase photo as overview</button> : null}
            <button type="button" disabled={busy || !editable} onClick={() => void fold()}>Fold may be hiding cloth</button>
            <button type="button" className="gpc-primary" disabled={busy || !editable || !status || status.missingViews.length > 0} onClick={() => void submit()}>Submit for review</button>
            <button type="button" disabled={!selectedPhoto?.url || Boolean(selectedPhoto.error)} onClick={() => setScreen("annotate")}>Mark regions</button>
            <button type="button" onClick={() => setScreen("coverage")}>Coverage</button>
          </div>
        </>
      ) : null}
      {screen === "camera" && editable ? <GuidedProductCamera purchase reviewBeforeRetain purpose={view === "overview" ? "overview" : "design_detail"} context={VIEW_GUIDANCE[view]} onClose={() => setScreen("views")} onDone={() => setScreen("views")} onRetain={async file => { await storeFile(file); }} /> : null}
      {screen === "annotate" && selected && selectedPhoto?.url ? (
        <Annotator
          url={selectedPhoto.url}
          width={selectedPhoto.width}
          height={selectedPhoto.height}
          regions={regions.filter(region => region.asset_id === selected.assetId)}
          onBack={() => setScreen("views")}
          onSave={saveRegion}
          onRemove={region => void removeRegion(region)}
        />
      ) : null}
      {screen === "coverage" && status ? <Coverage status={status} canReview={canReview} preview={preview} onBack={() => setScreen("views")} onReviewed={setStatus} /> : null}
    </section>
  );
}

function Annotator({ url, width, height, regions, onBack, onSave, onRemove }: {
  url: string; width: number; height: number; regions: RegionRow[]; onBack: () => void;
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
  const [undo, setUndo] = useState<RegionGeometry | null>(null);
  const [aligned, setAligned] = useState(true);
  const drag = useRef<null | { mode: "pan" | "draw" | "resize" | "vertex" | "move"; handle?: "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w"; index?: number; origin: Point; base: RegionGeometry }>(null);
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
          <img ref={image} src={url} alt="Saree photograph being annotated" draggable={false} onLoad={event => setAligned(aspectAgrees(event.currentTarget.clientWidth, event.currentTarget.clientHeight, width, height) || aspectAgrees(event.currentTarget.naturalWidth, event.currentTarget.naturalHeight, width, height))} />
          <svg className="gpc-regions" viewBox="0 0 1 1" preserveAspectRatio="none" onPointerDown={event => {
            const point = at(event);
            if (!point) return;
            if (tool === "pan") { drag.current = { mode: "pan", origin: { x: event.clientX - pan.x, y: event.clientY - pan.y }, base: current?.geometry || { kind: "rectangle", x: 0, y: 0, width: 1, height: 1 } }; return; }
            if (tool === "polygon") { setPolygon(points => [...points, point]); return; }
            if (tool === "adjust" && current) {
              setUndo(current.geometry);
              if (current.geometry.kind === "rectangle") {
                const handle = rectangleHandle(current.geometry, point);
                if (handle === "move") drag.current = { mode: "move", origin: point, base: current.geometry };
                else if (handle) drag.current = { mode: "resize", handle, origin: point, base: current.geometry };
              } else {
                const index = nearestVertex(current.geometry.points, point);
                drag.current = index >= 0 ? { mode: "vertex", index, origin: point, base: current.geometry } : { mode: "move", origin: point, base: current.geometry };
              }
              return;
            }
            drag.current = { mode: "draw", origin: point, base: { kind: "rectangle", x: point.x, y: point.y, width: 0.001, height: 0.001 } };
            setDraftRect({ kind: "rectangle", x: point.x, y: point.y, width: 0.001, height: 0.001 });
          }} onPointerMove={event => {
            const point = at(event);
            const action = drag.current;
            if (!action || !point) return;
            if (action.mode === "pan") { setPan({ x: event.clientX - action.origin.x, y: event.clientY - action.origin.y }); return; }
            if (action.mode === "resize" && action.handle && action.base.kind === "rectangle") { setAdjusted(resizeRectangle(action.base, action.handle, point) || action.base); return; }
            if (action.mode === "vertex" && action.base.kind === "polygon" && action.index !== undefined) { setAdjusted(moveVertex(action.base, action.index, point) || action.base); return; }
            if (action.mode === "move") { setAdjusted(translateGeometry(action.base, point.x - action.origin.x, point.y - action.origin.y) || action.base); return; }
            setDraftRect({ kind: "rectangle", x: Math.min(action.origin.x, point.x), y: Math.min(action.origin.y, point.y), width: Math.abs(point.x - action.origin.x), height: Math.abs(point.y - action.origin.y) });
          }} onPointerUp={() => { drag.current = null; }}>
            {painted.filter(region => region.review_status === "saved").map(region => region.geometry.kind === "rectangle"
              ? <rect key={region.id} x={region.geometry.x} y={region.geometry.y} width={region.geometry.width} height={region.geometry.height} fill={region.id === selected ? "#8b9ec455" : "#8b9ec422"} stroke="#1a1a2e" strokeWidth={0.004} onPointerDown={event => { event.stopPropagation(); setSelected(region.id); setKind(region.region_type); setName(region.label || ""); }} />
              : <polygon key={region.id} points={region.geometry.points.map(point => `${point.x},${point.y}`).join(" ")} fill="#c4a57433" stroke="#1a1a2e" strokeWidth={0.004} onPointerDown={event => { event.stopPropagation(); setSelected(region.id); setKind(region.region_type); }} />)}
            {tool === "adjust" && (adjusted || (current?.review_status === "saved" ? current.geometry : null)) ? marks((adjusted || current?.geometry) as RegionGeometry).map((point, index) => <circle key={index} cx={point.x} cy={point.y} r={0.012} fill="#1a1a2e" />) : null}
            {draftRect?.kind === "rectangle" ? <rect x={draftRect.x} y={draftRect.y} width={draftRect.width} height={draftRect.height} fill="transparent" stroke="#1a1a2e" strokeWidth={0.004} /> : null}
          </svg>
        </div>
      </div>
      <p className="gpc-note">{adjusted ? "Unsaved change. Saved history stays until you save this correction." : "A region outline does not identify the motif or accept a product attribute."}{aligned ? "" : " The photograph’s displayed shape does not match its stored orientation, so new regions stay disabled."}</p>
      <ul className="gpc-region-list">{regions.map(region => <li key={region.id}><button type="button" onClick={() => { setSelected(region.id); setKind(region.region_type); }}>{region.region_type} · {region.review_status}</button></li>)}</ul>
      <label>Region<select value={kind} onChange={event => setKind(event.target.value as RegionKind)}>{(["body", "border", "pallu", "motif"] as RegionKind[]).map(item => <option key={item}>{item}</option>)}</select></label>
      <label>Name<input value={name} maxLength={80} onChange={event => setName(event.target.value)} placeholder="Optional label" /></label>
      <div className="gpc-actions">
        {(["rectangle", "polygon", "adjust", "pan"] as const).map(item => <button type="button" key={item} aria-pressed={tool === item} onClick={() => setTool(item)}>{item}</button>)}
        <button type="button" onClick={() => setZoom(value => value === 1 ? 1.5 : value === 1.5 ? 2 : 1)}>Zoom {zoom}×</button>
        <button type="button" disabled={!aligned || !draftRect || draftRect.kind !== "rectangle" || draftRect.width < 0.01} onClick={() => { if (draftRect) void onSave(draftRect, kind, undefined, name); setDraftRect(null); }}>Save rectangle</button>
        <button type="button" disabled={!aligned || polygon.length < 3} onClick={() => { void onSave({ kind: "polygon", points: polygon }, kind, undefined, name); setPolygon([]); }}>Save polygon</button>
        <button type="button" disabled={!aligned || !current || !adjusted || current.review_status !== "saved"} onClick={() => { if (current && adjusted) void onSave(adjusted, kind, current, name); setAdjusted(null); setUndo(null); }}>Save adjustment</button>
        <button type="button" disabled={!undo} onClick={() => { setAdjusted(null); setUndo(null); }}>Undo</button>
        <button type="button" disabled={!current || current.review_status !== "saved"} onClick={() => current && void onSave(current.geometry, kind, current, name)}>Reclassify</button>
        <button type="button" disabled={!current || current.review_status !== "saved"} onClick={() => current && onRemove(current)}>Remove</button>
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
      <div className="gpc-actions">{status.assets.filter(asset => asset.active && asset.stored).map(asset => <img key={asset.assetId} src={asset.url || sourcePhotoUrl(asset.assetId)} alt={asset.view.replaceAll("_", " ")} />)}</div>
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
          void captureJSON(`/api/vision/sessions/${status.id}/review`, { revision: status.revision, review: "reviewed", reviewed: [entry] }).then(row => onReviewed(row as unknown as Status)).catch(cause => setNote(cause instanceof Error ? cause.message : "The coverage review was not saved."));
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

function marks(geometry: RegionGeometry): Point[] {
  if (geometry.kind === "polygon") return geometry.points;
  const { x, y, width, height } = geometry;
  return [{ x, y }, { x: x + width / 2, y }, { x: x + width, y }, { x: x + width, y: y + height / 2 }, { x: x + width, y: y + height }, { x: x + width / 2, y: y + height }, { x, y: y + height }, { x, y: y + height / 2 }];
}

function unsavedKey(draftId: string, lineId: string) {
  return `threadflo-saree-unsaved:${draftId}:${lineId}`;
}

function readUnsaved(draftId: string, lineId: string) {
  try { return sessionStorage.getItem(unsavedKey(draftId, lineId)); } catch { return null; }
}

function rememberUnsaved(draftId: string, lineId: string, view: string) {
  try { sessionStorage.setItem(unsavedKey(draftId, lineId), view); } catch { /* The failed save remains on this screen. */ }
}

function clearUnsaved(draftId: string, lineId: string) {
  try { sessionStorage.removeItem(unsavedKey(draftId, lineId)); } catch { /* The saved photograph is already on the session. */ }
}

function previewPhotos(): Record<string, PhotoView> {
  return Object.fromEntries(previewStatus().assets.filter(asset => asset.url && asset.width && asset.height).map(asset => [asset.assetId, { assetId: asset.assetId, url: asset.url || "", width: asset.width || 0, height: asset.height || 0, orientation: 1 }]));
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

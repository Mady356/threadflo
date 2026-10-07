"use client";

import Image from "next/image";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, Check, ChevronDown, Layers3, ScanSearch, Upload } from "lucide-react";
import type { CapabilityState, Decomposition, DecompositionJob, Observation, Region } from "@/lib/visual-decomposition/contracts";
import "./visual-lab.css";
import {SurfaceInspector} from "./SurfaceInspector";
import {useAuth} from '@/lib/auth';

const FIXTURES = [
  { id: "kurta_front", label: "Green embroidered kurta", json: "/visual-decomposition/kurta_front.json", image: "/visual-decomposition/kurta_front.png" },
  { id: "garment_patchwork", label: "Patchwork garment", json: "/visual-decomposition/garment_patchwork.json", image: "/visual-decomposition/garment_patchwork.jpg" },
] as const;
const COLORS: Record<Region["kind"], string> = { surface: "#0891b2", surface_patch: "#ca8a04", garment: "#5C6F95", component: "#D97706", decorative_region: "#DB2777", border_band: "#059669", motif: "#9333EA" };
const LABELS: Record<CapabilityState, string> = { implemented: "Measured", experimental: "Review", unavailable: "Unavailable", insufficient_input: "Needs input", pending: "Pending" };
const format = (value: unknown) => typeof value === "number" ? (Number.isInteger(value) ? value.toString() : value.toFixed(3)) : typeof value === "string" ? value : JSON.stringify(value);

function ColorDistribution({ observation }: { observation: Observation }) {
  const value = observation.value as { mean?: number[]; displayHexRange?: string[]; count?: number };
  if (!value?.displayHexRange) return null;
  return <div className="vl-color"><div className="vl-swatches">{value.displayHexRange.map((hex, index) => <span key={`${hex}-${index}`} style={{ background: hex }} title={hex}/>)}</div><div><strong>{value.displayHexRange[1]}</strong><span>{value.count?.toLocaleString()} measured pixels · Lab {value.mean?.map(v => v.toFixed(1)).join(", ")}</span></div></div>;
}

function RegionTree({ result, selectedId, showRaw, onSelect }: { result: Decomposition; selectedId: string | null; showRaw: boolean; onSelect: (id: string) => void }) {
  const render = (region: Region, depth = 0): React.ReactNode => {
    const children = result.regions.filter(candidate => candidate.parentId === region.id && (showRaw || (candidate.model.parameters.representative !== false && !candidate.model.parameters.suppressed) || candidate.kind !== "motif"));
    const limit = showRaw ? children.length : region.kind === "garment" ? 24 : 12;
    return <div key={region.id}><button className="vl-tree-row" data-region={region.id} aria-current={selectedId === region.id ? "true" : undefined} style={{ paddingLeft: 12 + depth * 16 }} onClick={() => onSelect(region.id)}><span className="vl-dot" style={{ background: COLORS[region.kind] }}/><span>{region.label || `Unclassified ${region.kind}`}</span><small>{region.confidence == null ? "—" : `${Math.round(region.confidence * 100)}%`}</small></button>{children.slice(0, limit).map(child => render(child, depth + 1))}{children.length > limit ? <p className="vl-tree-more" style={{ paddingLeft: 28 + depth * 16 }}>+ {children.length - limit} more raw candidates</p> : null}</div>;
  };
  return <div className="vl-tree">{result.regions.filter(region => !region.parentId).map(root => render(root))}</div>;
}

const familyOf = (region: Region) => region.model.id.includes("sam2") ? "sam2" : "classical";
type ViewMode = "photo" | "classical" | "sam" | "compare";
function Overlay({ result, selectedId, visible, view, onSelect }: { result: Decomposition; selectedId: string | null; visible: Set<Region["kind"]>; view: ViewMode; onSelect: (id: string) => void }) {
  if (view === "photo" && !selectedId) return null;
  const shown = result.regions.filter(region => {
    if (region.id === selectedId) return true;
    if (view === "photo") return false;
    if (!visible.has(region.kind)) return false;
    const family = familyOf(region);
    if (view === "classical") return family === "classical";
    if (view === "sam") return family === "sam2";
    return true;
  });
  return <svg className="vl-overlay" viewBox={`0 0 ${result.image.width} ${result.image.height}`} role="img" aria-label="Measured region overlay">
    {shown.map(region => {
      const color = COLORS[region.kind], selected = region.id === selectedId, box = region.bboxOriginal;
      return <g key={region.id}>{region.mask?<path d={region.mask.runs.map(([y,x1,x2])=>`M${x1} ${y}H${x2+1}`).join("")} fill="none" stroke={color} strokeWidth={1} opacity={view==="compare"?.22:selected?.68:.28} pointerEvents="none"/>:null}<rect x={box.x} y={box.y} width={box.width} height={box.height} fill={color} fillOpacity={selected ? .24 : view === "compare" ? .04 : .08} stroke={color} strokeWidth={selected ? 4 : 2} onClick={() => onSelect(region.id)}><title>{region.label || region.kind}</title></rect></g>;
    })}
    {view !== "photo" ? result.landmarks.map(landmark => <circle key={landmark.id} cx={landmark.pointOriginal.x} cy={landmark.pointOriginal.y} r="4" fill="#DC2626"><title>{landmark.label}</title></circle>) : null}
  </svg>;
}

function RelationshipGraph({ result, selected }: { result: Decomposition; selected: Region | null }) {
  const focus = selected || result.regions.find(region => (region.kind === "surface" || region.kind === "garment")) || null;
  if (!focus) return <p className="vl-empty">No graph nodes are available.</p>;
  const edges = result.relationships.filter(edge => edge.sourceRegionId === focus.id || edge.targetRegionId === focus.id).slice(0, 8);
  const nodes = Array.from(new Map(edges.map(edge => result.regions.find(region => region.id === (edge.sourceRegionId === focus.id ? edge.targetRegionId : edge.sourceRegionId))).filter((region): region is Region => Boolean(region)).map(region => [region.id, region])).values());
  return <div className="vl-graph"><svg viewBox="0 0 420 210" role="img" aria-label={`Relationships for ${focus.label || focus.kind}`}><line x1="210" y1="105" x2="210" y2="105"/>{nodes.map((node, index) => { const angle = index / Math.max(1, nodes.length) * Math.PI * 2, x = 210 + Math.cos(angle) * 145, y = 105 + Math.sin(angle) * 70; return <g key={node.id}><line x1="210" y1="105" x2={x} y2={y}/><circle cx={x} cy={y} r="16" fill={COLORS[node.kind]}/><text x={x} y={y + 28}>{(node.label || node.kind).slice(0, 22)}</text></g>; })}<circle cx="210" cy="105" r="25" fill={COLORS[focus.kind]}/><text x="210" y="145" className="vl-graph-focus">{(focus.label || focus.kind).slice(0, 28)}</text></svg><div>{edges.map(edge => <p key={edge.id}><strong>{edge.type.replaceAll("_", " ")}</strong><span>{Math.round(edge.confidence * 100)}%</span></p>)}</div></div>;
}

export function VisualDecompositionLab() {
  const auth=useAuth();
  const [mapping,setMapping]=useState<unknown>(null),[reviewed,setReviewed]=useState<unknown>(null);
  const [savedProduct,setSavedProduct]=useState(''),[savedIdentity,setSavedIdentity]=useState('');
  const [result, setResult] = useState<Decomposition | null>(null), [imageUrl, setImageUrl] = useState<string>(FIXTURES[0].image), [fixture, setFixture] = useState<string>(FIXTURES[0].id), [selectedId, setSelectedId] = useState<string | null>(null), [loading, setLoading] = useState(true), [error, setError] = useState(""), [labelDraft, setLabelDraft] = useState(""), [correction, setCorrection] = useState(""), [similaritySpace, setSimilaritySpace] = useState<"explicit" | "dino">("dino"), [similarity, setSimilarity] = useState<{ modelId: string; modelVersion: string; dimension: number; note?: string; matches: { name: string; sourceUrl?: string; score: number | null }[] } | null>(null), [visible, setVisible] = useState<Set<Region["kind"]>>(new Set<Region["kind"]>(["surface", "garment", "component", "decorative_region", "border_band"])), [view, setView] = useState<ViewMode>("compare"), [showRaw, setShowRaw] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const loadFixture = useCallback(async (id: string) => {
    const target = FIXTURES.find(item => item.id === id) || FIXTURES[0]; setLoading(true); setError(""); setFixture(target.id); setImageUrl(target.image);
    try { const response = await fetch(target.json); if (!response.ok) throw new Error("Fixture unavailable"); const data = await response.json() as Decomposition; setResult(data); setSelectedId(data.summary.garmentRegionId); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not load decomposition"); }
    finally { setLoading(false); }
  }, []);
  const loadSaved=useCallback(async(q:URLSearchParams)=>{
    setLoading(true);setError('');setResult(null);setFixture('canonical');
    try{q.set('view','saved');const r=await fetch(`/api/internal/product-analysis?${q}`,{cache:'no-store'});const data=await r.json();if(!r.ok)throw Error(data.error||'Saved analysis unavailable');
      setMapping(data.mappings);setReviewed(data.reviewedValues);setResult(data.result);setImageUrl(data.imageUrl);setSelectedId(data.result.summary.garmentRegionId);setSavedIdentity(`${data.runId} · source ${data.assetId} · ${data.status}`);
    }catch(e){setError(e instanceof Error?e.message:'Saved analysis unavailable');}finally{setLoading(false);}
  },[]);
  useEffect(() => {const q=new URLSearchParams(window.location.search);if(q.get('product')){setSavedProduct(q.get('product')!);void loadSaved(q);}else void loadFixture(FIXTURES[0].id);}, [loadFixture,loadSaved]);
  const selected = useMemo(() => result?.regions.find(region => region.id === selectedId) || null, [result, selectedId]);
  const observations = useMemo(() => result?.observations.filter(observation => observation.subjectId === (selected?.id || result.image.id)) || [], [result, selected]);
  useEffect(() => { setLabelDraft(selected?.label || ""); setCorrection(""); }, [selected]);
  useEffect(() => { if (!selectedId) return; document.querySelector(`[data-region="${CSS.escape(selectedId)}"]`)?.scrollIntoView({ block: "nearest" }); }, [selectedId, showRaw, result]);
  useEffect(() => {
    if(fixture==='canonical'||!result){setSimilarity(null);return;}
    const controller=new AbortController();let active=true;
    const receive=(value:typeof similarity)=>{if(active)setSimilarity(value&&Array.isArray(value.matches)?value:null);};
    const space = similaritySpace === "dino" ? "dino" : "explicit";
    if (fixture === "upload") {
      const vector = result?.embeddings.find(item => item.level === "whole" && item.modelId === (space === "dino" ? "threadflo.dinov2-vits14-384" : "threadflo.explicit-visual-64"));
      if (!vector) { setSimilarity(null); return; }
      fetch("/api/visual-decomposition/similarity", { signal:controller.signal,method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ modelId: vector.modelId, modelVersion: vector.modelVersion, vector: vector.vector }) }).then(response => response.ok ? response.json() : null).then(receive).catch(() => receive(null));
      return ()=>{active=false;controller.abort();};
    }
    fetch(`/api/visual-decomposition/similarity?fixture=${fixture}&space=${space}`,{signal:controller.signal}).then(response => response.ok ? response.json() : null).then(receive).catch(() => receive(null));
    return ()=>{active=false;controller.abort();};
  }, [fixture, result, similaritySpace]);

  const upload = async (file?: File) => {
    if (!file || loading) return; setResult(null); setLoading(true); setError(""); const localUrl = URL.createObjectURL(file); setImageUrl(localUrl);
    try {
      const form = new FormData(); form.set("image", file); const created = await fetch("/api/visual-decomposition/jobs", { method: "POST", body: form }); const body = await created.json() as { id?: string; error?: string };
      if (!created.ok || !body.id) throw new Error(body.error || "Could not start processing");
      for (let attempt = 0; attempt < 115; attempt++) {
        await new Promise(resolve => setTimeout(resolve, attempt < 10 ? 500 : 2000)); const response = await fetch(`/api/visual-decomposition/jobs/${body.id}`); const job = await response.json() as DecompositionJob;
        if (job.status === "failed") throw new Error(job.error || "Processing failed");
        if (job.result) { setResult({ ...job.result, image: { ...job.result.image, sourceUrl: localUrl } }); setSelectedId(job.result.summary.garmentRegionId); setFixture("upload"); if (job.status === "ready" || job.status === "needs_review") return; }
      }
      throw new Error("Processing is taking longer than expected");
    } catch (cause) { URL.revokeObjectURL(localUrl); setError(cause instanceof Error ? cause.message : "Could not process image"); }
    finally { setLoading(false); }
  };
  const toggle = (kind: Region["kind"]) => setVisible(current => { const next = new Set(current); next.has(kind) ? next.delete(kind) : next.add(kind); return next; });
  const saveCorrection = async () => {
    if(fixture==='canonical')return;
    if (!result || !selected || !labelDraft.trim()) return;
    const me = await fetch("/api/auth/me").then(item => item.ok ? item.json() : null).catch(() => null);
    const payload = { businessId: me?.user?.businessId || "", regionId: selected.id, originalValue: selected.label, correctedValue: labelDraft.trim(), source: "vision-lab", field: "label", modelId: selected.model.id, modelVersion: selected.model.version, imageSha256: result.image.sha256, createdAt: new Date().toISOString() };
    localStorage.setItem(`threadflo:visual-correction:${result.image.sha256}:${selected.id}`, JSON.stringify(payload));
    const response = await fetch("/api/visual-decomposition/corrections", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) }).then(item => item.json()).catch(() => ({ durable: false }));
    setCorrection(response.hosted ? "Correction stored separately from the model prediction." : response.durable ? "Saved on this server, separate from the model prediction. Supabase is not configured, so it is not in the hosted database." : "Saved in this browser only. It is not in the database.");
  };

  if(!['owner','admin'].includes(auth.user?.role||''))return <main className="vl-page"><h1>Visual decomposition</h1><p>Owner or administrator access required.</p></main>;
  return <main className="vl-page">
    <form className="vl-panel" onSubmit={e=>{e.preventDefault();void loadSaved(new URLSearchParams({product:savedProduct}));}}><label>Open saved product analysis<input className="min-h-11 rounded border p-2" value={savedProduct} onChange={e=>setSavedProduct(e.target.value)} placeholder="Exact product ID or code"/></label><button className="vl-save" disabled={!savedProduct||loading}>Open saved analysis · no model rerun</button>{fixture==='canonical'?<p>Canonical stored result: {savedIdentity}. Partial stage failures remain visible. Review product values in Product Detail.</p>:null}</form>
    <header className="vl-header"><div><a href="/more" className="vl-back">← More</a><h1>Visual decomposition</h1><p>Inspect pixel-derived structure, color, texture, motifs and provenance.</p></div><button className="vl-upload" disabled={loading} onClick={() => fileRef.current?.click()}><Upload size={17}/>Process image</button><input ref={fileRef} hidden type="file" accept="image/jpeg,image/png,image/webp" onChange={event => void upload(event.target.files?.[0])}/></header>
    <div className="vl-fixtures"><label>Reference input <ChevronDown size={14}/><select disabled={loading} value={fixture} onChange={event => void loadFixture(event.target.value)}>{fixture==='canonical'?<option value="canonical">Saved product analysis</option>:null}<option value="kurta_front">Green embroidered kurta</option><option value="garment_patchwork">Patchwork garment</option>{fixture === "upload" ? <option value="upload">Uploaded image</option> : null}</select></label><span className="vl-run">Pipeline {result?.pipelineRun.version || "—"}</span></div>
    {error ? <div className="vl-error"><AlertCircle/>{error}</div> : null}
    {loading ? <div className="vl-loading"><ScanSearch/>Preparing a preview; deeper image analysis continues in the background…</div> : null}
    {result ? <>
      <SurfaceInspector result={result} onSelect={setSelectedId} mappings={fixture==='canonical'?mapping:undefined} reviewedValues={fixture==='canonical'?reviewed:undefined}/>
      {fixture==='canonical'?<section className="vl-panel"><h2>Saved model stages and semantic proposals</h2><pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words text-xs">{JSON.stringify({stages:result.pipelineRun.stages,semantic:result.semantic},null,2)}</pre></section>:null}
      <section className="vl-workspace"><div className="vl-stage"><div className="vl-canvas" style={{ aspectRatio: `${result.image.width}/${result.image.height}` }}><Image src={imageUrl} alt="Product input" fill sizes="(max-width: 900px) 100vw, 58vw" unoptimized priority/><Overlay result={result} selectedId={selectedId} visible={visible} view={view} onSelect={setSelectedId}/></div><div className="vl-layerbar"><Layers3 size={16}/>{([["photo", "Photograph"], ["classical", "Classical"], ["sam", "SAM2"], ["compare", "Compare"]] as const).map(([mode, label]) => <button key={mode} aria-pressed={view === mode} onClick={() => setView(mode)}>{label}</button>)}{(["surface", "surface_patch", "garment", "component", "decorative_region", "border_band", "motif"] as Region["kind"][]).map(kind => <button key={kind} aria-pressed={visible.has(kind)} onClick={() => toggle(kind)}><span style={{ background: COLORS[kind] }}/>{kind.replace("_", " ")}</button>)}</div></div><aside className="vl-inspector"><div className="vl-inspector-head"><p>{selected?.kind || "Image"}</p><h2>{selected?.label || result.image.name}</h2>{selected ? <span>{selected.semanticStatus} · {selected.confidence == null ? "unknown confidence" : `${Math.round(selected.confidence * 100)}% confidence`}{selected.model.parameters.promptCheck === "extends_outside_garment" ? " · mask leaves the prompted area" : ""}</span> : null}</div><button className="vl-save" style={{ margin: "0 12px 8px", background: "transparent", color: "#53688f", border: "1px solid #deded7" }} onClick={() => setShowRaw(value => !value)}>{showRaw ? "Show grouped motifs" : "Expand full hierarchy"}</button><RegionTree result={result} selectedId={selectedId} showRaw={showRaw} onSelect={setSelectedId}/></aside></section>
      <section className="vl-panel"><h2>Motif groups</h2><div className="vl-crops">{result.regions.filter(region => region.kind === "motif" && region.model.parameters.representative === true && !region.model.parameters.suppressed).map(region => { const box = region.bboxOriginal, scale = 72 / Math.max(box.width, box.height); return <button key={region.id} className="vl-crop" aria-current={selectedId === region.id ? "true" : undefined} title={region.label || "Motif group"} onClick={() => { setSelectedId(region.id); setView("classical"); setVisible(current => new Set(current).add("motif")); }} style={{ backgroundImage: `url(${imageUrl})`, backgroundSize: `${result.image.width * scale}px ${result.image.height * scale}px`, backgroundPosition: `-${box.x * scale}px -${box.y * scale}px` }}/>; })}</div><p className="vl-note">Each tile is one representative of a repeated group. Raw overlapping fragments stay in the hierarchy and are not deleted.</p></section>
      <section className="vl-data-grid" style={{ alignItems: "start" }}>
        <article className="vl-panel"><h2>Measured observations</h2>{(["observed", "estimated"] as const).map(kind => { const group = observations.filter(observation => (kind === "estimated" ? observation.observability === "estimated" : observation.observability !== "estimated")); return group.length ? <div key={kind}><h3>{kind === "observed" ? "Seen in the photograph" : "Estimated, not physically verified"}</h3>{group.map(observation => <div className="vl-observation" key={observation.id}><div><strong>{result.attributeDefinitions.find(def => def.id === observation.attributeId)?.name || observation.attributeId}</strong><span>{observation.method} · {observation.observability} · {observation.verification}</span></div>{observation.valueType === "distribution" && (observation.value as { displayHexRange?: string[] })?.displayHexRange ? <ColorDistribution observation={observation}/> : <code>{format(observation.value)}</code>}</div>)}</div> : null; })}{observations.length ? null : <p className="vl-empty">Select a measured region to inspect its observations.</p>}</article>
        <article className="vl-panel"><h2>Capability status</h2>{result.capabilities.map(capability => <div className="vl-capability" key={capability.id}><span className={`vl-status vl-${capability.state}`}>{LABELS[capability.state]}</span><div><strong>{capability.label}</strong><p>{capability.detail}</p></div></div>)}</article>
        <article className="vl-panel"><h2>Model runtime</h2>{(["sam2", "dinov2"] as const).map(key => { const runtime = result.runtime?.[key]; return <div className="vl-observation" key={key}><div><strong>{key === "sam2" ? "SAM 2.1 Hiera Tiny" : "DINOv2 ViT-S/14"}</strong><span>{runtime ? `${runtime.device || "not run"}${runtime.requestedDevice && runtime.device && runtime.requestedDevice !== runtime.device ? ` (requested ${runtime.requestedDevice})` : ""} · init ${runtime.initMs ?? "—"} ms · infer ${runtime.inferMs ?? "—"} ms` : "Not attached to this saved result"}</span></div>{runtime?.fallbackReason ? <p className="vl-note">{runtime.fallbackReason}</p> : null}{runtime?.error ? <p className="vl-note">{runtime.error.slice(0, 280)}</p> : null}</div>; })}</article>
        <article className="vl-panel"><h2>Provenance</h2><dl className="vl-definition"><div><dt>Input SHA-256</dt><dd>{result.image.sha256}</dd></div><div><dt>Run</dt><dd>{result.pipelineRun.id}</dd></div><div><dt>Original size</dt><dd>{result.image.width} × {result.image.height}</dd></div><div><dt>Blur variance</dt><dd>{result.quality.blurLaplacianVariance} · {result.quality.blurAssessment}</dd></div><div><dt>Explicit 64D</dt><dd>{result.embeddings.filter(item => item.dimension === 64).length}</dd></div><div><dt>DINO 384D</dt><dd>{result.embeddings.filter(item => item.modelId === "threadflo.dinov2-vits14-384").length}</dd></div><div><dt>Graph edges</dt><dd>{result.relationships.length}</dd></div></dl></article>
        <article className="vl-panel"><h2>Region embeddings</h2>{(selected ? result.embeddings.filter(item => item.subjectId === selected.id) : result.embeddings.filter(item => item.level === "whole")).map(item => <div className="vl-observation" key={item.id}><div><strong>{item.modelId}</strong><span>{item.modelVersion} · {item.dimension}D · {item.level} · {item.normalization}</span></div><code>{item.vector.slice(0, 8).map(value => value.toFixed(4)).join(", ")}…</code></div>)}{selected && !result.embeddings.some(item => item.subjectId === selected.id) ? <p className="vl-empty">This region has no stored embedding.</p> : null}</article>
        <article className="vl-panel"><h2>Human correction</h2>{selected ? <><label className="vl-field">Component label<input value={labelDraft} onChange={event => setLabelDraft(event.target.value)}/></label><button className="vl-save" disabled={fixture==='canonical'} onClick={saveCorrection}><Check size={16}/>Save correction</button>{correction ? <p className="vl-success">{correction}</p> : null}<p className="vl-note">{fixture==='canonical'?'Read-only saved evidence. Review catalogue values in Product Detail.':'The model prediction remains in provenance. This correction does not overwrite it.'}</p></> : <p className="vl-empty">Select a region to correct its label.</p>}</article>
        <article className="vl-panel"><h2>Relationship graph</h2><RelationshipGraph result={result} selected={selected}/></article>
        <article className="vl-panel"><h2>Compatible-space similarity</h2><div className="vl-layerbar">{(["explicit", "dino"] as const).map(space => <button key={space} aria-pressed={similaritySpace === space} onClick={() => setSimilaritySpace(space)}>{space === "dino" ? "DINO 384D" : "Explicit 64D"}</button>)}</div>{similarity?.matches.length ? <>{similarity.matches.map(match => <div className="vl-match" key={match.name}>{match.sourceUrl ? <Image src={match.sourceUrl} width={64} height={64} unoptimized alt=""/> : null}<div><strong>{match.name}</strong><span>{match.score == null ? "No vector in this space" : `cosine ${match.score.toFixed(3)}`}</span></div></div>)}<p className="vl-note">{similarity.modelId}@{similarity.modelVersion} · {similarity.dimension} dimensions. These spaces are not comparable to each other.</p></> : <p className="vl-empty">{similarity?.note || "No comparable vector is stored in this embedding space."}</p>}{fixture !== "upload" && fixture !== "canonical" ? <a className="vl-export" href={`/api/visual-decomposition/fixtures/${fixture}/annotations`}>Export annotations</a> : null}<p className="vl-note">Cosine is alignment in one embedding space. It is not a percentage of the same design. Corrections are stored apart from the model prediction.</p></article>
      </section>
      <section className="vl-review"><h2>Human review required</h2>{result.summary.reviewRequired.map(item => <p key={item}><AlertCircle size={16}/>{item}</p>)}</section>
    </> : null}
  </main>;
}

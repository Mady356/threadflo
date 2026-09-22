"use client";
import { useEffect, useRef, useState } from "react";
import { Camera, Upload, Trash2, ArrowUp, ArrowDown } from "lucide-react";
import NextImage from "next/image";
import { MAX_FILES, MAX_FILE_BYTES, MAX_TOTAL_BYTES } from "@/lib/vision/contracts";

export const visionButton = "min-h-11 rounded-xl border border-[#d8cdbc] bg-white px-3 py-2 text-sm font-semibold text-sageDark disabled:opacity-50";
export const visionInput = "min-h-11 w-full rounded-xl border border-[#d8cdbc] bg-white px-3 py-2 text-sm text-ink";
export function DocumentCapture({ onContinue, busy, initialCamera = false, imagesOnly = false }: { onContinue: (files: File[]) => void; busy: boolean; initialCamera?: boolean; imagesOnly?: boolean }) {
  const [pages, setPages] = useState<Array<{ file: File; url: string }>>([]);
  const [camera, setCamera] = useState(false);
  const [error, setError] = useState("");
  const [retake, setRetake] = useState<number | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const urls = useRef(new Set<string>());
  const mounted = useRef(true);
  const stop = () => { stream.current?.getTracks().forEach(track => track.stop()); stream.current = null; };
  useEffect(() => { mounted.current = true; const allocated = urls.current; return () => { mounted.current = false; stop(); allocated.forEach(url => URL.revokeObjectURL(url)); }; }, []);
  useEffect(() => {
    if (!camera) return;
    let cancelled = false;
    async function open() {
      try {
        if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) throw new Error("unavailable");
        const media = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1440 } }, audio: false });
        if (cancelled) { media.getTracks().forEach(track => track.stop()); return; }
        stream.current = media;
        if (video.current) { video.current.srcObject = media; await video.current.play(); }
      } catch { if (!cancelled) { stop(); setCamera(false); setError("Camera unavailable. Choose a photo or PDF below, or enter manually."); } }
    }
    void open();
    return () => { cancelled = true; stop(); };
  }, [camera]);
  useEffect(() => { if (initialCamera) setCamera(true); }, [initialCamera]);
  async function add(files: File[], replace = retake) {
    setError("");
    const existing = replace === null ? pages : pages.filter((_, i) => i !== replace);
    if (!files.length) return;
    if (existing.length + files.length > (imagesOnly ? 1 : MAX_FILES) || files.some(f => f.size > MAX_FILE_BYTES || !["image/jpeg", "image/png", "image/webp", ...(imagesOnly ? [] : ["application/pdf"])].includes(f.type))) { setError("Choose supported images/PDF, up to 10 MB each and 8 pages."); return; }
    if ([...existing.map(p => p.file), ...files].reduce((n, f) => n + f.size, 0) > MAX_TOTAL_BYTES) { setError("Keep the complete upload below 24 MB."); return; }
    if ([...existing.map(p => p.file), ...files].some(f => f.type === "application/pdf") && existing.length + files.length > 1) { setError("Use one PDF or separate page images, not both."); return; }
    const added: typeof pages = [];
    for (const file of files) {
      const url = URL.createObjectURL(file); urls.current.add(url);
      if (file.type.startsWith("image/")) {
        const img = new Image(); img.src = url;
        try { await img.decode(); } catch { URL.revokeObjectURL(url); setError("This photo cannot be opened. Try JPEG or PNG."); return; }
        if (Math.min(img.naturalWidth, img.naturalHeight) < 480) { URL.revokeObjectURL(url); setError("Use a clearer photo with at least 480 pixels on each side."); return; }
      }
      added.push({ file, url });
    }
    if (!mounted.current) return;
    setPages(current => {
      if (replace === null) return [...current, ...added];
      if (current[replace]) { URL.revokeObjectURL(current[replace].url); urls.current.delete(current[replace].url); }
      const next = [...current]; next.splice(replace, 1, ...added); return next;
    });
    setRetake(null); setCamera(false);
  }
  function capture() {
    const frame = video.current;
    if (!frame?.videoWidth) { setError("The camera is still starting."); return; }
    const canvas = document.createElement("canvas"); canvas.width = frame.videoWidth; canvas.height = frame.videoHeight;
    canvas.getContext("2d")?.drawImage(frame, 0, 0);
    canvas.toBlob(blob => { if (blob) void add([new File([blob], `page-${Date.now()}.jpg`, { type: "image/jpeg" })]); }, "image/jpeg", .94);
  }
  function move(index: number, delta: number) { setPages(current => { const next = [...current]; [next[index], next[index + delta]] = [next[index + delta], next[index]]; return next; }); }
  return <section className="grid gap-3" aria-label={imagesOnly ? "Product photo capture" : "Invoice capture"}>
    {error && <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm">{error}</p>}
    {camera && <div className="grid gap-2"><div className="relative overflow-hidden rounded-2xl bg-black"><video ref={video} muted autoPlay playsInline className="aspect-[3/4] w-full object-cover" /><div className="pointer-events-none absolute inset-6 rounded-xl border-2 border-white/80" /></div><p className="text-center text-sm text-muted">Fit {imagesOnly ? "the product" : "the whole document"} inside the frame.</p><button type="button" className={visionButton} onClick={capture} disabled={busy}>Capture {retake === null ? "" : "replacement page"}</button><button type="button" className={visionButton} onClick={() => { setCamera(false); setRetake(null); }}>Close camera</button></div>}
    <div className="flex flex-wrap gap-2"><button type="button" className={visionButton} disabled={busy} onClick={() => { setError(""); setCamera(true); }}><Camera size={16} className="mr-2 inline" />Take photo</button><label className={`${visionButton} cursor-pointer`}><Upload size={16} className="mr-2 inline" />{imagesOnly ? "Choose photo" : "Upload photo / PDF"}<input aria-label="Choose invoice files" type="file" accept={imagesOnly ? "image/jpeg,image/png,image/webp" : "image/jpeg,image/png,image/webp,application/pdf"} multiple={!imagesOnly} className="sr-only" disabled={busy} onChange={event => { void add(Array.from(event.target.files || [])); event.target.value = ""; }} /></label></div>
    {retake !== null && <p className="text-sm">Replacing page {retake + 1}. Capture or choose a replacement.</p>}
    {pages.map((page, index) => <div key={page.url} className="rounded-xl border border-[#d8cdbc] bg-white p-3"><div className="flex items-center gap-3">{page.file.type.startsWith("image/") && <NextImage unoptimized width={64} height={80} src={page.url} alt={`Captured page ${index + 1}`} className="h-20 w-16 rounded object-cover" />}<div className="min-w-0"><p className="text-sm font-semibold">{page.file.type === "application/pdf" ? "PDF document" : `Page ${index + 1}`}</p><p className="truncate text-xs text-muted">{page.file.name}</p></div></div><div className="mt-2 flex flex-wrap gap-1"><button aria-label={`Move page ${index + 1} up`} className={visionButton} disabled={busy || index === 0} onClick={() => move(index, -1)}><ArrowUp size={16} /></button><button aria-label={`Move page ${index + 1} down`} className={visionButton} disabled={busy || index === pages.length - 1} onClick={() => move(index, 1)}><ArrowDown size={16} /></button><button className={visionButton} disabled={busy} onClick={() => { setRetake(index); setCamera(true); }}>Retake</button><button aria-label={`Delete page ${index + 1}`} className={visionButton} disabled={busy} onClick={() => { URL.revokeObjectURL(page.url); urls.current.delete(page.url); setPages(p => p.filter((_, i) => i !== index)); setRetake(null); }}><Trash2 size={16} /></button></div></div>)}
    <button className={`${visionButton} !bg-sage !text-white`} disabled={busy || !pages.length || camera || retake !== null} onClick={() => onContinue(pages.map(p => p.file))}>{busy ? "Uploading…" : imagesOnly ? "Save product photo" : "Read Invoice"}</button>
  </section>;
}

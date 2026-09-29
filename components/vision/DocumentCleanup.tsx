/* eslint-disable @next/next/no-img-element */
"use client";
import { useEffect, useRef, useState } from "react";
import { RotateCcw, RotateCw } from "lucide-react";
import { visionButton, visionInput } from "./DocumentCapture";

export type CropRect = { x: number; y: number; width: number; height: number };
export type PageTransform = { page_index: number; rotate_deg?: number; deskew_deg?: number; crop?: CropRect };

export function DocumentCleanup({
  pages,
  onApply,
  onSkip,
  busy,
}: {
  pages: Array<{ index: number; url: string; name: string; mime: string }>;
  onApply: (transforms: PageTransform[]) => void;
  onSkip: () => void;
  busy?: boolean;
}) {
  const [edits, setEdits] = useState<Array<PageTransform | null>>(() => pages.map(p => ({ page_index: p.index, rotate_deg: 0, deskew_deg: 0 })));
  const canvasRefs = useRef<Array<HTMLCanvasElement | null>>([]);

  useEffect(() => {
    // Draw processed previews
    pages.forEach((page, i) => {
      const canvas = canvasRefs.current[i];
      if (!canvas) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        const e = edits[i] || { page_index: page.index, rotate_deg: 0, deskew_deg: 0 };
        const angle = ((e.rotate_deg || 0) + (e.deskew_deg || 0)) * Math.PI / 180;
        const maxW = 360;
        const scale = Math.min(1, maxW / img.width);
        const w = Math.round(img.width * scale);
        const h = Math.round(img.height * scale);
        canvas.width = w;
        canvas.height = h;
        ctx.save();
        ctx.clearRect(0, 0, w, h);
        ctx.translate(w / 2, h / 2);
        ctx.rotate(angle);
        ctx.drawImage(img, -w / 2, -h / 2, w, h);
        ctx.restore();
        // Simple crop rectangle overlay if defined (rough visual)
        if (e.crop) {
          ctx.strokeStyle = "rgba(255,0,0,0.8)";
          ctx.lineWidth = 2;
          const cx = (e.crop.x || 0) * scale;
          const cy = (e.crop.y || 0) * scale;
          const cw = (e.crop.width || 0) * scale;
          const ch = (e.crop.height || 0) * scale;
          ctx.strokeRect(cx, cy, cw, ch);
        }
      };
      img.src = page.url;
    });
  }, [pages, edits]);

  return (
    <section className="grid gap-3 rounded-xl border border-[#d8cdbc] bg-white p-3">
      <h3 className="text-base font-semibold">Clean up document pages</h3>
      <p className="text-xs text-muted">Optional: rotate, fine deskew, and crop each page. Originals are preserved; processed pages are saved separately.</p>
      <div className="grid gap-3">
        {pages.map((page, i) => {
          const e = edits[i] || { page_index: page.index, rotate_deg: 0, deskew_deg: 0 };
          return (
            <div key={page.index} className="rounded-lg border border-border p-3">
              <div className="flex items-center justify-between">
                <div className="text-sm font-semibold">Page {page.index + 1} — {page.name}</div>
              </div>
              <div className="mt-2 grid grid-cols-[380px_1fr] gap-3">
                <canvas ref={el => { canvasRefs.current[i] = el; }} className="max-w-full rounded border border-border bg-white" />
                <div className="grid gap-2">
                  <div className="flex gap-2">
                    <button className={visionButton} onClick={() => setEdits(curr => {
                      const next = [...curr]; const v = { ...(next[i] || { page_index: page.index, rotate_deg: 0, deskew_deg: 0 }) };
                      v.rotate_deg = Math.round(((v.rotate_deg || 0) - 90 + 360) % 360); next[i] = v; return next;
                    })}><RotateCcw size={14} className="mr-1" />Rotate 90° CCW</button>
                    <button className={visionButton} onClick={() => setEdits(curr => {
                      const next = [...curr]; const v = { ...(next[i] || { page_index: page.index, rotate_deg: 0, deskew_deg: 0 }) };
                      v.rotate_deg = Math.round(((v.rotate_deg || 0) + 90) % 360); next[i] = v; return next;
                    })}><RotateCw size={14} className="mr-1" />Rotate 90° CW</button>
                  </div>
                  <label className="text-xs">Fine deskew ({e.deskew_deg || 0}°)
                    <input type="range" min={-5} max={5} step={0.1} className="w-full" value={e.deskew_deg || 0} onChange={ev => setEdits(curr => {
                      const next = [...curr]; const v = { ...(next[i] || { page_index: page.index, rotate_deg: 0, deskew_deg: 0 }) };
                      v.deskew_deg = Number(ev.target.value); next[i] = v; return next;
                    })} />
                  </label>
                  <div className="grid grid-cols-4 gap-2 text-xs">
                    <label>Crop X<input className={visionInput} type="number" value={e.crop?.x ?? 0} onChange={ev => setEdits(curr => { const next = [...curr]; const v = { ...(next[i] || { page_index: page.index, rotate_deg: 0, deskew_deg: 0 }) }; v.crop = { x: Number(ev.target.value), y: v.crop?.y || 0, width: v.crop?.width || 0, height: v.crop?.height || 0 }; next[i] = v; return next; })} /></label>
                    <label>Crop Y<input className={visionInput} type="number" value={e.crop?.y ?? 0} onChange={ev => setEdits(curr => { const next = [...curr]; const v = { ...(next[i] || { page_index: page.index, rotate_deg: 0, deskew_deg: 0 }) }; v.crop = { x: v.crop?.x || 0, y: Number(ev.target.value), width: v.crop?.width || 0, height: v.crop?.height || 0 }; next[i] = v; return next; })} /></label>
                    <label>Width<input className={visionInput} type="number" value={e.crop?.width ?? 0} onChange={ev => setEdits(curr => { const next = [...curr]; const v = { ...(next[i] || { page_index: page.index, rotate_deg: 0, deskew_deg: 0 }) }; v.crop = { x: v.crop?.x || 0, y: v.crop?.y || 0, width: Number(ev.target.value), height: v.crop?.height || 0 }; next[i] = v; return next; })} /></label>
                    <label>Height<input className={visionInput} type="number" value={e.crop?.height ?? 0} onChange={ev => setEdits(curr => { const next = [...curr]; const v = { ...(next[i] || { page_index: page.index, rotate_deg: 0, deskew_deg: 0 }) }; v.crop = { x: v.crop?.x || 0, y: v.crop?.y || 0, width: v.crop?.width || 0, height: Number(ev.target.value) }; next[i] = v; return next; })} /></label>
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
      <div className="flex gap-2">
        <button className={visionButton} disabled={busy} onClick={() => onApply((edits.filter(Boolean) as PageTransform[]).filter(e => (e.rotate_deg || 0) !== 0 || (e.deskew_deg || 0) !== 0 || (e.crop && (e.crop.width || e.crop.height))) )}>Apply cleanup</button>
        <button className={visionButton} disabled={busy} onClick={onSkip}>Skip</button>
      </div>
    </section>
  );
}

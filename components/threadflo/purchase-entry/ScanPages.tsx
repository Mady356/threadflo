"use client";
import { useEffect, useState } from "react";
import { Camera, Crop, Trash2 } from "lucide-react";
import { PageCorners } from "@/components/vision/PageCorners";
import type { Quad } from "@/lib/smart-capture/scanner";
import type { ScanPageRow } from "@/lib/threadflo/purchase-invoice-scan";
import { Sheet } from "../ui";

/** Review pages that are still on this device, using the Supplier invoice viewer's controls. */
export function ScanPages({ pages, busy, onClose, onRetake, onRemove, onMove, onCorners }: {
  pages: ScanPageRow[];
  busy: boolean;
  onClose: () => void;
  onRetake: (rowId: string) => void;
  onRemove: (rowId: string) => Promise<void>;
  onMove: (rowId: string, delta: -1 | 1) => Promise<void>;
  onCorners: (rowId: string, corners: Quad) => Promise<void>;
}) {
  const [index, setIndex] = useState(0), [editing, setEditing] = useState(false), [url, setUrl] = useState("");
  const current = pages[Math.min(index, pages.length - 1)];
  useEffect(() => {
    if (!current) return;
    const objectUrl = URL.createObjectURL(current.file);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [current]);
  useEffect(() => { if (!pages.length) onClose(); }, [pages.length, onClose]);
  if (!current) return null;
  const at = pages.indexOf(current);
  return (
    <Sheet title="Scanned pages" onClose={onClose}>
      {editing && url ? (
        <PageCorners key={current.rowId} local={{ src: url, corners: current.page.corners, save: (q) => onCorners(current.rowId, q) }} onSaved={() => setEditing(false)} onClose={() => setEditing(false)} />
      ) : (
        <div className="pe-source">
          <div className="pe-source-frame">{url ? <img src={url} alt={`Scanned page ${at + 1}`} /> : null}</div>
          <div className="pe-source-tools">
            <button disabled={busy} onClick={() => onRetake(current.rowId)}><Camera size={16} /> Retake</button>
            <button disabled={busy || !url} onClick={() => setEditing(true)}><Crop size={16} /> Adjust corners</button>
            <button disabled={busy} onClick={() => void onRemove(current.rowId)}><Trash2 size={16} /> Remove</button>
          </div>
          {pages.length > 1 ? (
            <div className="pe-page-controls">
              <button disabled={!at} onClick={() => setIndex(at - 1)}>Previous</button>
              <span>{at + 1} / {pages.length}</span>
              <button disabled={at === pages.length - 1} onClick={() => setIndex(at + 1)}>Next</button>
            </div>
          ) : null}
          {pages.length > 1 ? (
            <div className="pe-page-controls">
              <button disabled={busy || !at} onClick={() => void onMove(current.rowId, -1).then(() => setIndex(at - 1))}>Move earlier</button>
              <button disabled={busy || at === pages.length - 1} onClick={() => void onMove(current.rowId, 1).then(() => setIndex(at + 1))}>Move later</button>
            </div>
          ) : null}
          <small>
            Saved on this device{current.page.version > 1 ? ` · retake ${current.page.version - 1}` : ""}. {current.page.corners ? "Page edges found; a straightened copy is made after upload and the original is kept." : "Page edges not confirmed; the full original will be read unless you adjust corners."}
          </small>
        </div>
      )}
    </Sheet>
  );
}

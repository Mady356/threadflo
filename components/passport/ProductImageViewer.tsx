"use client";
import { useEffect, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  RotateCw,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
type Photo = { id: string; url: string; original: string; role: string };
export function ProductImageViewer({
  photos,
  selected,
  onSelect,
  onClose,
  onMain,
  onReplace,
  main,
  busy,
}: {
  photos: Photo[];
  selected: string;
  onSelect: (id: string) => void;
  onClose: () => void;
  onMain?: () => void;
  onReplace?: () => void;
  main?: string;
  busy: boolean;
}) {
  const [scale, setScale] = useState(1),
    [rotation, setRotation] = useState(0),
    [pan, setPan] = useState({ x: 0, y: 0 });
  const root = useRef<HTMLDivElement>(null),
    pointers = useRef(new Map<number, { x: number; y: number }>()),
    gesture = useRef({ x: 0, y: 0, distance: 0, scale: 1, px: 0, py: 0 });
  const index = Math.max(
      0,
      photos.findIndex((p) => p.id === selected),
    ),
    photo = photos[index];
  const move = (direction: number) => {
    const next = photos[(index + direction + photos.length) % photos.length];
    if (next) onSelect(next.id);
  };
  const handlers = useRef({ onClose, move });
  handlers.current = { onClose, move };
  useEffect(() => {
    setScale(1);
    setPan({ x: 0, y: 0 });
    setRotation(0);
  }, [selected]);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    root.current?.querySelector("button")?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        handlers.current.onClose();
      }
      if (e.key === "ArrowLeft") handlers.current.move(-1);
      if (e.key === "ArrowRight") handlers.current.move(1);
      if (e.key === "Tab") {
        const controls = Array.from(
            root.current?.querySelectorAll<HTMLElement>(
              "button:not(:disabled),a[href]",
            ) || [],
          ),
          first = controls[0],
          last = controls.at(-1);
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
      }
    };
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("keydown", key, true);
      previous?.focus();
    };
  }, []);
  if (!photo) return null;
  return (
    <div
      className="pp-viewer"
      role="dialog"
      aria-modal="true"
      aria-label="Product photos"
      ref={root}
    >
      <header>
        <span>
          {index + 1} / {photos.length} · {photo.role}
        </span>
        <button aria-label="Close image viewer" onClick={onClose}>
          <X />
        </button>
      </header>
      <div
        className="pp-viewer-stage"
        onDoubleClick={() => {
          setScale(scale === 1 ? 2 : 1);
          setPan({ x: 0, y: 0 });
        }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
          const pts = Array.from(pointers.current.values());
          gesture.current = {
            x: e.clientX,
            y: e.clientY,
            distance:
              pts.length === 2
                ? Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y)
                : 0,
            scale,
            px: pan.x,
            py: pan.y,
          };
        }}
        onPointerMove={(e) => {
          if (!pointers.current.has(e.pointerId)) return;
          pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
          const pts = Array.from(pointers.current.values()),
            g = gesture.current;
          if (pts.length === 2 && g.distance)
            setScale(
              Math.max(
                1,
                Math.min(
                  4,
                  (g.scale *
                    Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y)) /
                    g.distance,
                ),
              ),
            );
          else if (scale > 1)
            setPan({ x: g.px + e.clientX - g.x, y: g.py + e.clientY - g.y });
        }}
        onPointerUp={(e) => {
          if (
            pointers.current.size === 1 &&
            scale === 1 &&
            Math.abs(e.clientX - gesture.current.x) > 60
          )
            move(e.clientX < gesture.current.x ? 1 : -1);
          pointers.current.delete(e.pointerId);
        }}
        onPointerCancel={() => pointers.current.clear()}
      >
        <img
          src={scale > 1 ? photo.original : photo.url}
          alt={photo.role}
          draggable={false}
          style={{
            transform: `translate(${pan.x}px,${pan.y}px) scale(${scale}) rotate(${rotation}deg)`,
          }}
        />
      </div>
      <nav aria-label="Photo controls">
        <button
          aria-label="Previous photo"
          onClick={() => move(-1)}
          disabled={photos.length < 2}
        >
          <ChevronLeft />
        </button>
        <button
          aria-label="Zoom out"
          onClick={() => {
            setScale(Math.max(1, scale - 0.5));
            setPan({ x: 0, y: 0 });
          }}
        >
          <ZoomOut />
        </button>
        <button
          aria-label="Zoom in"
          onClick={() => setScale(Math.min(4, scale + 0.5))}
        >
          <ZoomIn />
        </button>
        <button
          aria-label="Next photo"
          onClick={() => move(1)}
          disabled={photos.length < 2}
        >
          <ChevronRight />
        </button>
      </nav>
      <footer>
        {onMain ? (
          <button onClick={onMain} disabled={busy || main === photo.id}>
            {main === photo.id ? "Main photo" : "Use as main"}
          </button>
        ) : null}
        <button onClick={() => setRotation((r) => (r + 90) % 360)}>
          <RotateCw size={16} /> Rotate view
        </button>
        <a href={photo.original} download target="_blank" rel="noreferrer">
          Download
        </a>
        {onReplace ? (
          <button onClick={onReplace} disabled={busy}>
            Replace
          </button>
        ) : null}
      </footer>
    </div>
  );
}

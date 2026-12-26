"use client";
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { COLOUR_LINE, placeOnLine } from "@/lib/threadflo/photo-colour";

const STEP = 64, SLID = 8;

/** Slide sideways and let go, or tap a colour. It always stops on a named colour. Opening it chooses nothing. */
export function ColourLine({ start, value, onChoose }: { start: string; value: string; onChoose: (colour: string) => void }) {
  const [middle, setMiddle] = useState(() => Math.max(0, placeOnLine(placeOnLine(value) >= 0 ? value : start)));
  const track = useRef<HTMLDivElement>(null), opened = useRef(middle), moved = useRef(false), held = useRef(false), from = useRef(0), rest = useRef<ReturnType<typeof setTimeout>>(undefined), mouse = useRef<{ x: number; from: number; far: boolean } | null>(null), choose = useRef(onChoose);
  choose.current = onChoose;
  const at = () => Math.min(COLOUR_LINE.length - 1, Math.max(0, Math.round((track.current?.scrollLeft ?? 0) / STEP)));
  const pick = (index: number) => { setMiddle(index); choose.current(COLOUR_LINE[index].value); };
  // Phones differ in whether they say a slide has ended, so wait until the line has been still for a moment and no finger is on it.
  const settle = () => { clearTimeout(rest.current); rest.current = setTimeout(() => { if (!moved.current || held.current) return; moved.current = false; pick(at()); }, 160); };
  const go = (index: number) => { const next = Math.min(COLOUR_LINE.length - 1, Math.max(0, index)); moved.current = false; clearTimeout(rest.current); track.current?.scrollTo({ left: next * STEP, behavior: "smooth" }); pick(next); };
  useEffect(() => { if (track.current) track.current.scrollLeft = opened.current * STEP; return () => clearTimeout(rest.current); }, []);

  const down = (event: PointerEvent) => { if (event.pointerType === "mouse" && event.button === 0 && track.current) mouse.current = { x: event.clientX, from: track.current.scrollLeft, far: false }; };
  const drag = (event: PointerEvent) => {
    const hold = mouse.current, line = track.current; if (!hold || !line) return;
    if (!hold.far && Math.abs(event.clientX - hold.x) > 4) { hold.far = true; held.current = moved.current = true; line.setPointerCapture(event.pointerId); line.classList.add("is-dragging"); }
    if (hold.far) line.scrollLeft = hold.from - (event.clientX - hold.x);
  };
  const up = () => { const hold = mouse.current; mouse.current = null; if (!hold?.far) return; held.current = false; track.current?.classList.remove("is-dragging"); go(at()); };
  const key = (event: KeyboardEvent) => {
    const next = ({ ArrowLeft: middle - 1, ArrowRight: middle + 1, Home: 0, End: COLOUR_LINE.length - 1 } as Record<string, number>)[event.key];
    if (next !== undefined) { event.preventDefault(); go(next); } else if (event.key === "Enter" || event.key === " ") { event.preventDefault(); go(middle); }
  };

  return <div className="colour-line" role="slider" tabIndex={0} aria-label="Colour line" aria-valuemin={1} aria-valuemax={COLOUR_LINE.length} aria-valuenow={middle + 1} aria-valuetext={COLOUR_LINE[middle].value} onKeyDown={key}>
    <div className="colour-line-track" ref={track} onPointerDown={down} onPointerMove={drag} onPointerUp={up} onPointerCancel={up}
      onTouchStart={() => { held.current = true; from.current = track.current?.scrollLeft ?? 0; }} onTouchEnd={() => { held.current = false; settle(); }} onTouchCancel={() => { held.current = false; settle(); }} onWheel={(event) => { if (Math.abs(event.deltaX) > Math.abs(event.deltaY) || event.shiftKey) moved.current = true; }}
      onScroll={() => {
        // A finger scrolling the page can rest on the line. Only a real sideways slide counts.
        if (held.current && Math.abs((track.current?.scrollLeft ?? 0) - from.current) > SLID) moved.current = true;
        if (moved.current) { setMiddle(at()); settle(); }
      }}>
      {COLOUR_LINE.map((colour, index) => <span key={colour.value} className={index === middle ? "is-middle" : undefined} title={colour.value} onClick={() => go(index)}><i style={{ background: colour.swatch }} />{colour.label ?? colour.value}</span>)}
    </div>
    <b className="colour-line-marker" aria-hidden="true" />
  </div>;
}

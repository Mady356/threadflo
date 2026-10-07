"use client";

import { memo, useMemo, type PointerEvent as ReactPointerEvent } from "react";
import { ean13Modules, elementText, type LabelElement } from "@/lib/bridge/labels";
import { getCode128Bars, getQrMatrix, qrPath, qrSvgSize } from "@/lib/scannable-codes";

/**
 * Renders a label template as SVG in millimetre units. This is a faithful
 * preview of layout; the agent produces the printer's own commands (ZPL/TSPL)
 * from the same template, so fonts differ slightly on paper.
 */

const CAP = 0.72; // cap height as a fraction of the em box
const BARCODE_TEXT_MM = 2.2;

function Barcode({ el, value }: { el: Extract<LabelElement, { type: "barcode" }>; value: string }) {
  const barH = el.showText ? Math.max(2, el.h - BARCODE_TEXT_MM - 0.4) : el.h;
  const bars = useMemo(() => {
    if (!value) return null;
    if (el.symbology === "ean13") {
      const bits = ean13Modules(value);
      if (bits) {
        const unit = el.w / bits.length;
        const out: { x: number; w: number }[] = [];
        for (let i = 0; i < bits.length; i++) if (bits[i] === "1") out.push({ x: i * unit, w: unit });
        return out;
      }
    }
    try {
      const { bars: b, width } = getCode128Bars(value);
      const unit = el.w / Math.max(1, width);
      return b.map((bar) => ({ x: bar.x * unit, w: bar.width * unit }));
    } catch {
      return null;
    }
  }, [el.symbology, el.w, value]);
  return (
    <g>
      {bars
        ? bars.map((b, i) => <rect key={i} x={el.x + b.x} y={el.y} width={b.w} height={barH} fill="#111" />)
        : <rect x={el.x} y={el.y} width={el.w} height={barH} fill="#F1F4F9" stroke="#C7D0E0" strokeWidth={0.2} strokeDasharray="0.8 0.6" />}
      {el.showText ? (
        <text x={el.x + el.w / 2} y={el.y + el.h - 0.3} fontSize={BARCODE_TEXT_MM / CAP * 0.9} textAnchor="middle" fill="#111" fontFamily="ui-monospace, Menlo, Consolas, monospace">{value || "Barcode"}</text>
      ) : null}
    </g>
  );
}

function Qr({ el, value }: { el: Extract<LabelElement, { type: "qr" }>; value: string }) {
  const path = useMemo(() => {
    try {
      return value ? qrPath(getQrMatrix(value.slice(0, 100))) : null;
    } catch {
      return null;
    }
  }, [value]);
  return (
    <svg x={el.x} y={el.y} width={el.size} height={el.size} viewBox={`0 0 ${qrSvgSize} ${qrSvgSize}`}>
      {path ? <path d={path} fill="#111" /> : <rect width={qrSvgSize} height={qrSvgSize} fill="#F1F4F9" />}
    </svg>
  );
}

function Text({ el, fields }: { el: Extract<LabelElement, { type: "text" }>; fields: Record<string, string> }) {
  const value = elementText(el, fields);
  const size = el.fontSize / CAP;
  const anchor = el.align === "center" ? "middle" : el.align === "right" ? "end" : "start";
  const x = el.align === "center" ? el.w / 2 : el.align === "right" ? el.w : 0;
  const h = el.fontSize * 1.45;
  return (
    <svg x={el.x} y={el.y} width={el.w} height={h} overflow="hidden">
      <text x={x} y={el.fontSize} fontSize={size} textAnchor={anchor} fontWeight={el.bold ? 700 : 500} fill={value ? "#111" : "#A3A6B4"} fontFamily="Inter, Arial, sans-serif">{value || `[${el.field.replace("_", " ")}]`}</text>
    </svg>
  );
}

function bounds(el: LabelElement) {
  if (el.type === "qr") return { x: el.x, y: el.y, w: el.size, h: el.size };
  if (el.type === "text") return { x: el.x, y: el.y, w: el.w, h: el.fontSize * 1.45 };
  return { x: el.x, y: el.y, w: el.w, h: el.h };
}

export const LabelPreview = memo(function LabelPreview({ widthMm, heightMm, elements, fields, maxWidth = 320, maxHeight = 260, selectedId, onPointerDownElement, svgRef }: {
  widthMm: number;
  heightMm: number;
  elements: LabelElement[];
  fields: Record<string, string>;
  maxWidth?: number;
  maxHeight?: number;
  selectedId?: string | null;
  onPointerDownElement?: (id: string, e: ReactPointerEvent<SVGGElement>) => void;
  svgRef?: React.Ref<SVGSVGElement>;
}) {
  const scale = Math.min(maxWidth / widthMm, maxHeight / heightMm);
  return (
    <svg
      ref={svgRef}
      className="br-label-svg"
      width={Math.round(widthMm * scale)}
      height={Math.round(heightMm * scale)}
      viewBox={`0 0 ${widthMm} ${heightMm}`}
      role="img"
      aria-label={`Label preview, ${widthMm} by ${heightMm} millimetres`}
    >
      <rect width={widthMm} height={heightMm} fill="#fff" />
      {elements.map((el) => {
        const b = bounds(el);
        return (
          <g key={el.id} className={`el ${selectedId === el.id ? "selected" : ""}`} onPointerDown={onPointerDownElement ? (e) => onPointerDownElement(el.id, e) : undefined} style={onPointerDownElement ? undefined : { cursor: "default" }}>
            {el.type === "barcode" ? <Barcode el={el} value={elementText(el, fields)} />
              : el.type === "qr" ? <Qr el={el} value={elementText(el, fields)} />
              : el.type === "text" ? <Text el={el} fields={fields} />
              : <rect x={el.x} y={el.y} width={el.w} height={el.h} fill="#111" />}
            {onPointerDownElement ? <rect className="outline" x={b.x - 0.4} y={b.y - 0.4} width={b.w + 0.8} height={b.h + 0.8} rx={0.4} /> : null}
          </g>
        );
      })}
    </svg>
  );
});

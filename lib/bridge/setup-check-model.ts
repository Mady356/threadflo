import { sanitizeLayout, type LabelLayout } from "./labels";

/** How far, in mm, a printer's labels are moved to sit inside the paper. Positive x is right, positive y is down. */
export type LabelNudge = { x: number; y: number };
export type CutOffSide = "left" | "right" | "top" | "bottom";

export const NUDGE_STEP_MM = 1;
export const NUDGE_LIMIT_MM = 5;
const CHECK_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const round1 = (n: number) => Math.round(n * 10) / 10;

export function cleanNudge(input: unknown): LabelNudge {
  const raw = (input ?? {}) as Record<string, unknown>;
  const axis = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? clamp(Math.round(n), -NUDGE_LIMIT_MM, NUDGE_LIMIT_MM) : 0; };
  return { x: axis(raw.x), y: axis(raw.y) };
}

/** A border cut off on one side means the print sits too far that way, so move it the other way. */
export function nudgeAwayFrom(current: LabelNudge, side: CutOffSide): LabelNudge {
  const step = { left: { x: NUDGE_STEP_MM, y: 0 }, right: { x: -NUDGE_STEP_MM, y: 0 }, top: { x: 0, y: NUDGE_STEP_MM }, bottom: { x: 0, y: -NUDGE_STEP_MM } }[side];
  return cleanNudge({ x: current.x + step.x, y: current.y + step.y });
}

/**
 * Moves every element by the printer's nudge. Elements are kept on the paper,
 * and their sizes are never changed, so barcodes stay scannable.
 */
export function nudgeLayout<T extends LabelLayout>(layout: T, nudge: LabelNudge | null | undefined): T {
  if (!nudge || (nudge.x === 0 && nudge.y === 0)) return layout;
  return {
    ...layout,
    elements: layout.elements.map((el) => {
      const width = el.type === "qr" ? el.size : el.w;
      const height = el.type === "qr" ? el.size : el.type === "text" ? 0 : el.h;
      return {
        ...el,
        x: round1(clamp(el.x + nudge.x, 0, Math.max(0, layout.widthMm - width))),
        y: round1(clamp(el.y + nudge.y, 0, Math.max(0, layout.heightMm - height))),
      };
    }),
  };
}

/** Six characters with no look-alikes (no 0/O, 1/I/L), so it can be typed from a small label. */
export function newCheckCode(random: (max: number) => number): string {
  let code = "";
  for (let i = 0; i < 6; i++) code += CHECK_ALPHABET[random(CHECK_ALPHABET.length)];
  return code;
}

export function sameCheckCode(typed: unknown, expected: string) {
  if (typeof typed !== "string") return false;
  const clean = (v: string) => v.toUpperCase().replace(/[^0-9A-Z]/g, "").replace(/^TFCHECK/, "");
  return clean(typed).length === 6 && clean(typed) === clean(expected);
}

export const checkBarcode = (code: string) => `TFCHECK-${code}`;

/**
 * The setup-check label: a border 1 mm inside the paper edge on every side,
 * so a misaligned printer visibly cuts one side off, and a barcode to read back.
 */
export function setupCheckLayout(widthMm = 50, heightMm = 30): LabelLayout {
  const inset = 1, line = 0.3, pad = 3;
  return sanitizeLayout({
    widthMm, heightMm, gapMm: 3,
    elements: [
      { id: "top", type: "line", x: inset, y: inset, w: widthMm - inset * 2, h: line },
      { id: "bottom", type: "line", x: inset, y: heightMm - inset - line, w: widthMm - inset * 2, h: line },
      { id: "left", type: "line", x: inset, y: inset, w: line, h: heightMm - inset * 2 },
      { id: "right", type: "line", x: widthMm - inset - line, y: inset, w: line, h: heightMm - inset * 2 },
      { id: "name", type: "text", x: pad, y: 2.6, w: widthMm - pad * 2, fontSize: 2.4, bold: true, align: "left", field: "business_name", text: "" },
      { id: "note", type: "text", x: pad, y: 6, w: widthMm - pad * 2, fontSize: 1.9, bold: false, align: "left", field: "text", text: "Setup check: is the border complete?" },
      { id: "code", type: "barcode", x: pad, y: 9.6, w: widthMm - pad * 2, h: Math.max(6, heightMm - 17.5), field: "barcode", symbology: "code128", showText: true },
    ],
  });
}

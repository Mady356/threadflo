/**
 * Label template model shared by the Bridge web editor (SVG preview) and the
 * local agent (which turns the same JSON into ZPL / TSPL).
 *
 * All positions and sizes are millimetres from the top-left of the label.
 * Templates decide layout only. The values printed (SKU, barcode, MRP …) always
 * come from Threadflo with the print job; Bridge never invents or stores them.
 */

export type LabelFieldKey =
  | "barcode"
  | "sku"
  | "item_name"
  | "size"
  | "colour"
  | "mrp"
  | "supplier"
  | "product_id"
  | "business_name"
  | "carton_no"
  | "quantity"
  | "text";

export type BarcodeElement = {
  id: string;
  type: "barcode";
  x: number;
  y: number;
  w: number;
  h: number;
  field: LabelFieldKey;
  symbology: "code128" | "ean13";
  showText: boolean;
};

export type QrElement = { id: string; type: "qr"; x: number; y: number; size: number; field: LabelFieldKey };

export type TextElement = {
  id: string;
  type: "text";
  x: number;
  y: number;
  w: number;
  /** Character height in millimetres. */
  fontSize: number;
  bold: boolean;
  align: "left" | "center" | "right";
  field: LabelFieldKey;
  /** For field "text": the words to print. For other fields: optional prefix such as "MRP ". */
  text: string;
};

export type LineElement = { id: string; type: "line"; x: number; y: number; w: number; h: number };

export type LabelElement = BarcodeElement | QrElement | TextElement | LineElement;

export type LabelLayout = { widthMm: number; heightMm: number; gapMm: number; elements: LabelElement[] };
/** Match the existing agent's Code128-B encoding. Never queue a barcode that
 * must be clipped even at one printer dot per module; reserve quiet zones too.
 * Passing this fit check is not a physical print/scan quality certification. */
export function labelIdentityFits(layout:LabelLayout,barcode:string,dpi:number){
 return layout.elements.every(element=>{
  if(element.type==='qr'&&element.field==='barcode')return Math.floor(element.size*dpi/25.4/qrModules(barcode.length))>=MIN_QR_DOTS;
  return element.type!=='barcode'||element.field!=='barcode'||element.symbology!=='code128'||Math.floor(element.w*dpi/25.4)>=11*(barcode.length+2)+13+20;
 });
}
/** Squares per side the agent sizes a QR for; the same table as qr_modules in bridge-agent engine/label.rs. */
const qrModules=(length:number)=>length<=14?21:length<=26?25:length<=42?29:length<=62?33:length<=84?37:41;
/** 3 dots is 0.375 mm on a 203 dpi printer. Smaller squares are hard for a phone camera. */
const MIN_QR_DOTS=3;

export const LABEL_FIELDS: { key: LabelFieldKey; label: string; sample: string }[] = [
  { key: "barcode", label: "Barcode number", sample: "8901234567890" },
  { key: "sku", label: "SKU", sample: "KUR-BLU-M" },
  { key: "item_name", label: "Item name", sample: "Cotton Kurta" },
  { key: "size", label: "Size", sample: "M" },
  { key: "colour", label: "Colour", sample: "Indigo" },
  { key: "mrp", label: "Price / MRP", sample: "₹1,499" },
  { key: "supplier", label: "Supplier", sample: "Jaipur Prints" },
  { key: "product_id", label: "Threadflo product ID", sample: "TF-00412" },
  { key: "business_name", label: "Business name", sample: "Business name" },
  { key: "carton_no", label: "Carton number", sample: "CTN-0042" },
  { key: "quantity", label: "Quantity", sample: "24" },
  { key: "text", label: "Your own text", sample: "" },
];

export const FIELD_LABEL: Record<LabelFieldKey, string> = Object.fromEntries(
  LABEL_FIELDS.map((f) => [f.key, f.label]),
) as Record<LabelFieldKey, string>;

export function sampleFields(businessName?: string): Record<string, string> {
  const fields = Object.fromEntries(LABEL_FIELDS.map((f) => [f.key, f.sample]));
  if (businessName) fields.business_name = businessName;
  return fields;
}

export const LABEL_SIZE_PRESETS = [
  { label: "50 × 30 mm", widthMm: 50, heightMm: 30 },
  { label: "40 × 25 mm", widthMm: 40, heightMm: 25 },
  { label: "38 × 25 mm", widthMm: 38, heightMm: 25 },
  { label: "75 × 50 mm", widthMm: 75, heightMm: 50 },
  { label: "80 × 40 mm", widthMm: 80, heightMm: 40 },
  { label: "100 × 50 mm", widthMm: 100, heightMm: 50 },
  { label: "100 × 150 mm", widthMm: 100, heightMm: 150 },
];

let counter = 0;
export function elementId() {
  counter += 1;
  return `el_${Date.now().toString(36)}${counter.toString(36)}`;
}

/** Text for one element given resolved job fields. */
export function elementText(el: TextElement | BarcodeElement | QrElement, fields: Record<string, string>): string {
  if (el.type === "text") {
    if (el.field === "text") return el.text;
    const value = fields[el.field] ?? "";
    return value ? `${el.text}${value}` : "";
  }
  return fields[el.field] ?? "";
}

/** Fields a template reads. Threadflo must supply these when it creates a job. */
export function templateFields(elements: LabelElement[]): LabelFieldKey[] {
  const keys = new Set<LabelFieldKey>();
  for (const el of elements) if (el.type !== "line" && el.field !== "text") keys.add(el.field);
  return Array.from(keys);
}

export function describeTemplate(elements: LabelElement[]): string {
  const parts: string[] = [];
  const has = (pred: (e: LabelElement) => boolean) => elements.some(pred);
  if (has((e) => e.type === "barcode")) parts.push("Barcode");
  if (has((e) => e.type === "qr")) parts.push("QR");
  for (const key of ["mrp", "sku", "item_name", "carton_no", "size"] as const) {
    if (has((e) => e.type === "text" && e.field === key)) parts.push(key === "mrp" ? "MRP" : key === "sku" ? "SKU" : FIELD_LABEL[key].toLowerCase());
  }
  if (!parts.length) return "Custom fields";
  const [first, ...rest] = parts.slice(0, 3);
  return [first, ...rest].join(" + ");
}

const round1 = (n: number) => Math.round(n * 10) / 10;
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const FIELD_KEYS = new Set(LABEL_FIELDS.map((f) => f.key));

/**
 * Validates untrusted template input from the editor or API and returns a
 * clean copy. Elements are clamped inside the label so nothing prints off-edge.
 */
export function sanitizeLayout(input: unknown): LabelLayout {
  const raw = (input ?? {}) as Record<string, unknown>;
  const widthMm = clamp(Number(raw.widthMm) || 50, 10, 220);
  const heightMm = clamp(Number(raw.heightMm) || 30, 10, 300);
  const gapMm = clamp(Number(raw.gapMm ?? 3) || 0, 0, 20);
  const list = Array.isArray(raw.elements) ? raw.elements.slice(0, 40) : [];
  const elements: LabelElement[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    const e = (item ?? {}) as Record<string, unknown>;
    let id = typeof e.id === "string" && /^[\w-]{1,40}$/.test(e.id) ? e.id : elementId();
    if (seen.has(id)) id = elementId();
    seen.add(id);
    const x = round1(clamp(Number(e.x) || 0, 0, widthMm - 1));
    const y = round1(clamp(Number(e.y) || 0, 0, heightMm - 1));
    const field = (typeof e.field === "string" && FIELD_KEYS.has(e.field as LabelFieldKey) ? e.field : "text") as LabelFieldKey;
    if (e.type === "barcode") {
      elements.push({
        id, type: "barcode", x, y,
        w: round1(clamp(Number(e.w) || 30, 8, widthMm - x)),
        h: round1(clamp(Number(e.h) || 10, 4, heightMm - y)),
        field: field === "text" ? "barcode" : field,
        symbology: e.symbology === "ean13" ? "ean13" : "code128",
        showText: e.showText !== false,
      });
    } else if (e.type === "qr") {
      const size = round1(clamp(Number(e.size) || 12, 6, Math.min(widthMm - x, heightMm - y)));
      elements.push({ id, type: "qr", x, y, size, field: field === "text" ? "product_id" : field });
    } else if (e.type === "text") {
      elements.push({
        id, type: "text", x, y,
        w: round1(clamp(Number(e.w) || widthMm - x, 4, widthMm - x)),
        fontSize: round1(clamp(Number(e.fontSize) || 2.5, 1.2, 20)),
        bold: e.bold === true,
        align: e.align === "center" || e.align === "right" ? e.align : "left",
        field,
        text: typeof e.text === "string" ? e.text.replace(/[\u0000-\u001f]/g, "").slice(0, 80) : "",
      });
    } else if (e.type === "line") {
      elements.push({
        id, type: "line", x, y,
        w: round1(clamp(Number(e.w) || 10, 0.2, widthMm - x)),
        h: round1(clamp(Number(e.h) || 0.3, 0.2, heightMm - y)),
      });
    }
  }
  return { widthMm, heightMm, gapMm, elements };
}

// ---------------------------------------------------------------------------
// Starter templates created for every organisation on first use.
// ---------------------------------------------------------------------------

type Starter = { name: string; kind: "product" | "carton" | "price" | "custom"; layout: LabelLayout };

const t = (id: string, x: number, y: number, w: number, fontSize: number, field: LabelFieldKey, extra: Partial<TextElement> = {}): TextElement =>
  ({ id, type: "text", x, y, w, fontSize, bold: false, align: "left", field, text: "", ...extra });

export const STARTER_TEMPLATES: Starter[] = [
  {
    name: "Product Label",
    kind: "product",
    layout: {
      widthMm: 50, heightMm: 30, gapMm: 3,
      elements: [
        t("name", 2.5, 1.6, 45, 2.4, "item_name", { bold: true }),
        t("variant", 2.5, 5.4, 26, 2, "size", { text: "Size " }),
        t("mrp", 28.5, 5.4, 19, 2, "mrp", { text: "MRP ", align: "right", bold: true }),
        { id: "code", type: "barcode", x: 2.5, y: 9.2, w: 45, h: 13, field: "barcode", symbology: "code128", showText: true },
        t("sku", 2.5, 24.6, 45, 1.9, "sku", { align: "center" }),
      ],
    },
  },
  {
    name: "Carton Label",
    kind: "carton",
    layout: {
      widthMm: 100, heightMm: 50, gapMm: 3,
      elements: [
        t("biz", 4, 3, 60, 3.2, "business_name", { bold: true }),
        t("ctn", 64, 3, 32, 3.2, "carton_no", { align: "right", bold: true }),
        { id: "rule", type: "line", x: 4, y: 8, w: 92, h: 0.3 },
        t("name", 4, 10.5, 60, 2.8, "item_name"),
        t("sku", 4, 15, 60, 2.3, "sku", { text: "SKU " }),
        t("qty", 4, 19.5, 60, 2.3, "quantity", { text: "Qty " }),
        { id: "code", type: "barcode", x: 4, y: 26, w: 62, h: 15, field: "barcode", symbology: "code128", showText: true },
        { id: "qr", type: "qr", x: 74, y: 22, size: 22, field: "product_id" },
      ],
    },
  },
  {
    name: "Price Tag",
    kind: "price",
    layout: {
      widthMm: 40, heightMm: 25, gapMm: 3,
      elements: [
        t("mrp", 2, 2, 36, 4.2, "mrp", { bold: true, align: "center" }),
        t("size", 2, 7.4, 36, 1.9, "size", { text: "Size ", align: "center" }),
        { id: "code", type: "barcode", x: 3, y: 10.5, w: 34, h: 11, field: "barcode", symbology: "code128", showText: true },
      ],
    },
  },
  {
    name: "Custom Template",
    kind: "custom",
    layout: {
      widthMm: 80, heightMm: 40, gapMm: 3,
      elements: [
        t("biz", 3, 3, 50, 2.8, "business_name", { bold: true }),
        t("name", 3, 8, 50, 2.4, "item_name"),
        t("note", 3, 12.5, 50, 2, "text", { text: "Dry clean only" }),
        { id: "code", type: "barcode", x: 3, y: 18, w: 50, h: 14, field: "barcode", symbology: "code128", showText: true },
        { id: "qr", type: "qr", x: 58, y: 14, size: 19, field: "product_id" },
      ],
    },
  },
];

export const PRODUCT_LABEL_PAPERS = ["38x25", "50x25", "50x30", "100x50"] as const;
export type ProductLabelPaper = (typeof PRODUCT_LABEL_PAPERS)[number];

/** Standard product label. A piece code is 39 characters, too long for bars on small paper, so it prints as a QR code:
 * the same code, on every size. Choosing paper does not create another identity or mutate a saved job/template; jobs
 * queued with the earlier barcode design keep it. Explicit advanced layouts remain separate. */
export function productLabelV1(paper: ProductLabelPaper): LabelLayout {
  const [widthMm, heightMm] = paper.split("x").map(Number);
  // Paper: QR size and position, then the name above it and the rest beside it. White space of 4 squares is kept around the QR.
  const p = {
    "38x25": { qr: 14.6, x: 2.5, y: 7, name: 2.1, small: 1.5, step: 4 },
    "50x25": { qr: 18.2, x: 2.8, y: 5.4, name: 2, small: 2, step: 4.8 },
    "50x30": { qr: 18.2, x: 3, y: 8, name: 2.4, small: 2.1, step: 5 },
    "100x50": { qr: 33, x: 5.5, y: 13, name: 4, small: 3.4, step: 8 },
  }[paper];
  const quiet = (p.qr / 29) * 4, left = p.x + p.qr + quiet, wide = widthMm - left - 1.5;
  return sanitizeLayout({ widthMm, heightMm, gapMm: 3, elements: [
    t("name", p.x - 0.5, p.y > 7.5 ? 1.8 : 1.2, widthMm - 2 * (p.x - 0.5), p.name, "item_name", { bold: true }),
    { id: "code", type: "qr", x: p.x, y: p.y, size: p.qr, field: "barcode" },
    t("size", left, p.y + 0.5, wide, p.small * 1.4, "size", { bold: true }),
    t("colour", left, p.y + 0.5 + p.step * 1.3, wide, p.small, "colour"),
    t("sku", left, p.y + 0.5 + p.step * 2.3, wide, p.small, "sku"),
  ] });
}

/** Printers print a too-long line over itself or off the edge, so words are cut to the width they have. Codes are never cut. */
export function fitLabelText(layout: LabelLayout, fields: Record<string, string>): Record<string, string> {
  const coded = new Set(layout.elements.flatMap((e) => (e.type === "barcode" || e.type === "qr" ? [e.field] : [])));
  const out = { ...fields };
  for (const e of layout.elements) {
    if (e.type !== "text" || e.field === "text" || coded.has(e.field) || !out[e.field]) continue;
    const room = Math.max(3, Math.floor(e.w / (e.fontSize * (/[a-z]/.test(out[e.field]) ? 0.78 : 0.95))) - e.text.length);
    if (out[e.field].length > room) out[e.field] = `${out[e.field].slice(0, room - 2).trimEnd()}..`;
  }
  return out;
}
// ---------------------------------------------------------------------------
// EAN-13 (Code 128 and QR reuse lib/scannable-codes.ts)
// ---------------------------------------------------------------------------

const EAN_L = ["0001101", "0011001", "0010011", "0111101", "0100011", "0110001", "0101111", "0111011", "0110111", "0001011"];
const EAN_G = ["0100111", "0110011", "0011011", "0100001", "0011101", "0111001", "0000101", "0010001", "0001001", "0010111"];
const EAN_R = ["1110010", "1100110", "1101100", "1000010", "1011100", "1001110", "1010000", "1000100", "1001000", "1110100"];
const EAN_PARITY = ["LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG", "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL"];

export function ean13CheckDigit(first12: string): number {
  const sum = first12.split("").reduce((acc, ch, i) => acc + Number(ch) * (i % 2 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10;
}

/** Returns the 95-module bit string for a valid EAN-13, or null. */
export function ean13Modules(value: string): string | null {
  const digits = value.replace(/\s/g, "");
  if (!/^\d{12,13}$/.test(digits)) return null;
  const first12 = digits.slice(0, 12);
  const check = ean13CheckDigit(first12);
  if (digits.length === 13 && Number(digits[12]) !== check) return null;
  const full = first12 + check;
  const parity = EAN_PARITY[Number(full[0])];
  let bits = "101";
  for (let i = 1; i <= 6; i++) bits += (parity[i - 1] === "L" ? EAN_L : EAN_G)[Number(full[i])];
  bits += "01010";
  for (let i = 7; i <= 12; i++) bits += EAN_R[Number(full[i])];
  bits += "101";
  return bits;
}

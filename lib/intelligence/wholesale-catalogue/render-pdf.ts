/**
 * Renders a CataloguePlan to PDF bytes with pdf-lib (the library the invoice, receipt and job-slip
 * PDFs already use, see lib/server/share/sales-invoice.ts). No I/O: font and photo bytes are passed in.
 *
 * The renderer only draws fields that are already in the plan, so tier, cost and customer safety is
 * decided by the planner. Photos without supplied bytes are drawn as a labelled placeholder box.
 */
import fontkit from "@pdf-lib/fontkit";
import {
  PDFDocument,
  StandardFonts,
  rgb,
  type PDFFont,
  type PDFImage,
  type PDFPage,
} from "pdf-lib";
import type { CatalogueItem, CataloguePlan } from "./types";

export type CatalogueImage = { bytes: Uint8Array; format: "png" | "jpg" };
export type RenderOptions = {
  /** A TrueType font (e.g. public/fonts/threadflo/Inter-VariableFont.ttf). Without it Helvetica is used and "₹" prints as "Rs.". */
  font?: Uint8Array;
  /** A Devanagari font for text written in that script, which the main font does not hold. */
  indic?: Uint8Array;
  /** Photo bytes keyed by photo ref (hero photos and logo). Missing refs render as placeholders. */
  images?: Record<string, CatalogueImage | undefined>;
};

const W = 595,
  H = 842,
  M = 36;
const ink = rgb(0.1, 0.1, 0.18),
  muted = rgb(0.32, 0.34, 0.4),
  rule = rgb(0.86, 0.85, 0.82),
  accent = rgb(0.45, 0.2, 0.25);

const DEVANAGARI = /[\u0900-\u097f]/;
const hasDevanagari = (plan: CataloguePlan) =>
  DEVANAGARI.test(JSON.stringify(plan.pages));

export async function renderCataloguePdf(
  plan: CataloguePlan,
  options: RenderOptions = {},
): Promise<Uint8Array> {
  if (plan.status !== "planned")
    throw new Error("Only a planned catalogue can be rendered.");
  const pdf = await PDFDocument.create();
  let font: PDFFont;
  let standard = false;
  if (options.font) {
    pdf.registerFontkit(fontkit);
    // Variable fonts must be embedded in full; subsetting drops glyphs (same choice as the sales invoice).
    font = await pdf.embedFont(options.font);
  } else {
    font = await pdf.embedFont(StandardFonts.Helvetica);
    standard = true;
  }
  let indic: PDFFont | null = null;
  if (options.indic && hasDevanagari(plan)) {
    // fontkit's Indic shaper needs this global (same as the purchase PDF).
    await import("regenerator-runtime");
    indic = await pdf.embedFont(options.indic, { subset: true });
  }
  const fontFor = (s: string) => (indic && DEVANAGARI.test(s) ? indic : font);
  const charset = standard ? new Set(font.getCharacterSet()) : null;
  const safe = (s: string) => {
    if (!charset) return s;
    const t = s.replace(/₹/g, "Rs. ").replace(/−/g, "-");
    return [...t]
      .filter((c) => charset.has(c.codePointAt(0) as number))
      .join("");
  };
  const fit = (s: string, size: number, width: number) => {
    let t = safe(s);
    const font = fontFor(t);
    if (font.widthOfTextAtSize(t, size) <= width) return t;
    while (t.length > 1 && font.widthOfTextAtSize(`${t}…`, size) > width)
      t = t.slice(0, -1);
    return charset && !charset.has(0x2026) ? `${t}...` : `${t}…`;
  };
  const embedded = new Map<string, PDFImage | null>();
  const image = async (ref: string | null) => {
    if (!ref) return null;
    if (!embedded.has(ref)) {
      const src = options.images?.[ref];
      let img: PDFImage | null = null;
      if (src) {
        try {
          img =
            src.format === "png"
              ? await pdf.embedPng(src.bytes)
              : await pdf.embedJpg(src.bytes);
        } catch {
          img = null; // Unreadable photo bytes fall back to the placeholder.
        }
      }
      embedded.set(ref, img);
    }
    return embedded.get(ref) ?? null;
  };
  const text = (
    page: PDFPage,
    s: string,
    x: number,
    y: number,
    size: number,
    width: number,
    color = ink,
  ) => page.drawText(fit(s, size, width), { x, y, size, font: fontFor(s), color });
  const photo = async (
    page: PDFPage,
    ref: string | null,
    x: number,
    y: number,
    w: number,
    h: number,
  ) => {
    const img = await image(ref);
    if (img) {
      const scale = Math.min(w / img.width, h / img.height);
      page.drawImage(img, {
        x: x + (w - img.width * scale) / 2,
        y: y + (h - img.height * scale) / 2,
        width: img.width * scale,
        height: img.height * scale,
      });
    } else {
      page.drawRectangle({
        x,
        y,
        width: w,
        height: h,
        borderColor: rule,
        borderWidth: 1,
      });
      if (ref) text(page, `Photo ${ref}`, x + 4, y + h / 2, 7, w - 8, muted);
    }
  };

  const total = plan.pages.length;
  const cover = plan.pages.find((p) => p.kind === "cover");
  const footerName = cover && cover.kind === "cover" ? cover.businessName : "";
  pdf.setTitle(
    cover && cover.kind === "cover"
      ? `${cover.businessName} · ${cover.title}`
      : "Catalogue",
  );
  pdf.setProducer("Threadflo wholesale catalogue (draft for review)");

  for (const p of plan.pages) {
    const page = pdf.addPage([W, H]);
    text(
      page,
      `${footerName} · page ${p.number} of ${total}`,
      M,
      M / 2,
      8,
      W - M * 2,
      muted,
    );
    if (p.kind === "cover") {
      if (p.logoRef) await photo(page, p.logoRef, M, H - M - 90, 90, 90);
      text(page, p.businessName, M, H / 2 + 60, 28, W - M * 2, accent);
      text(page, p.title, M, H / 2 + 20, 20, W - M * 2);
      text(page, p.subtitle, M, H / 2 - 6, 12, W - M * 2, muted);
      if (p.gstin)
        text(page, `GSTIN ${p.gstin}`, M, H / 2 - 26, 10, W - M * 2, muted);
      continue;
    }
    if (p.kind === "contact") {
      text(page, "To order", M, H - M - 30, 22, W - M * 2, accent);
      text(page, p.businessName, M, H - M - 64, 14, W - M * 2);
      text(page, p.contactLine, M, H - M - 86, 11, W - M * 2);
      if (p.gstin)
        text(page, `GSTIN ${p.gstin}`, M, H - M - 106, 10, W - M * 2, muted);
      text(page, p.note, M, H - M - 132, 9, W - M * 2, muted);
      continue;
    }
    text(page, p.section, M, H - M - 18, 16, W - M * 2, accent);
    page.drawLine({
      start: { x: M, y: H - M - 26 },
      end: { x: W - M, y: H - M - 26 },
      color: rule,
      thickness: 1,
    });
    const top = H - M - 34,
      bottom = M + 14;
    // A steady 2 x 2 (or taller) grid so a page with one product does not blow its photo up.
    const cols = 2;
    const rows = Math.max(2, Math.ceil(p.items.length / cols));
    const cw = (W - M * 2) / cols,
      ch = (top - bottom) / rows;
    for (let i = 0; i < p.items.length; i++) {
      const x = M + (i % cols) * cw,
        y = top - Math.floor(i / cols) * ch - ch;
      await drawItem(page, p.items[i], x, y, cw - 10, ch - 10);
    }
  }

  async function drawItem(
    page: PDFPage,
    item: CatalogueItem,
    x: number,
    y: number,
    w: number,
    h: number,
  ) {
    const ph = Math.min(h * 0.55, w * 0.9);
    await photo(page, item.heroPhotoRef, x, y + h - ph, w, ph);
    let cy = y + h - ph - 13;
    const line = (s: string, size: number, color = ink) => {
      if (cy < y) return;
      text(page, s, x, cy, size, w, color);
      cy -= size + 3;
    };
    line(item.title, 10);
    line(`${item.code} · ${item.price}`, 9, accent);
    line([item.moq, item.pack].filter(Boolean).join(" · "), 8, muted);
    for (const d of item.details) line(d, 7.5);
    for (const v of item.variants)
      line(
        [`${v.design} / ${v.colourway}`, v.sizes.join(", "), v.stock]
          .filter(Boolean)
          .join(" · "),
        7,
        muted,
      );
  }

  return pdf.save();
}

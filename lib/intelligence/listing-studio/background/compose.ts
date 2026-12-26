/**
 * Places the photographed product on a new backdrop. The product's own pixels are copied, never generated:
 * every fully opaque product pixel in the result is byte-identical to the (resized) photo, and this is checked
 * on the raw image before encoding. Semi-transparent edge pixels blend the photo with the backdrop.
 */
import sharp from "sharp";
import type { Mask } from "./mask-qa";

export type Backdrop =
  | { kind: "studio_white" }
  | { kind: "solid"; rgb: [number, number, number] }
  | { kind: "image"; bytes: Buffer };

export type ComposeOptions = {
  /** Oriented RGB photo (sharp().rotate() already applied) the mask was made from. */
  photo: Buffer;
  mask: Mask;
  outputSize: [number, number];
  backdrop: Backdrop;
  /** Space kept around the product, as a share of each side. */
  margin?: number;
  /** Never enlarge the product past its photographed size (no invented detail). */
  allowUpscale?: false;
  /** Soft contact shadow under a product fully inside the frame, drawn on the backdrop only. */
  shadow?: boolean;
  format?: "jpeg" | "png";
};

export type ProductPixelCheck = {
  opaquePixels: number;
  mismatches: number;
  scale: number;
  resampled: boolean;
  /** Where the product sits in the output, for scene briefs and review overlays. */
  placed: { left: number; top: number; width: number; height: number };
  /** Share of the canvas height the product fills; small when the photo is low-resolution (never upscaled). */
  fill: number;
  encoding: string;
};

const LIMIT = { limitInputPixels: 40_000_000, failOn: "error" as const };

/** Alpha below this is model noise over the old background, not product; it is treated as fully transparent. */
export const ALPHA_NOISE_FLOOR = 24;

export function maskBox(mask: Mask, floor = ALPHA_NOISE_FLOOR) {
  let x0 = mask.width;
  let y0 = mask.height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < mask.height; y++)
    for (let x = 0; x < mask.width; x++)
      if (mask.alpha[y * mask.width + x] >= floor) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  return x1 < 0
    ? null
    : { left: x0, top: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
}

async function backdropPixels(b: Backdrop, W: number, H: number) {
  if (b.kind === "image")
    return sharp(b.bytes, LIMIT)
      .rotate()
      .resize(W, H, { fit: "cover" })
      .removeAlpha()
      .raw()
      .toBuffer();
  const rgb = b.kind === "studio_white" ? [255, 255, 255] : b.rgb;
  const out = Buffer.alloc(W * H * 3);
  for (let i = 0; i < W * H; i++) out.set(rgb, i * 3);
  return out;
}

export async function composeOnBackdrop(o: ComposeOptions) {
  const [W, H] = o.outputSize;
  const margin = o.margin ?? 0.06;
  const src = sharp(o.photo, LIMIT).removeAlpha();
  const meta = await src.metadata();
  if (meta.width !== o.mask.width || meta.height !== o.mask.height)
    throw new Error("mask_size_mismatch");
  const box = maskBox(o.mask);
  if (!box) throw new Error("subject_not_found");
  // A product the photo cuts off (an on-model shot cropped at the hem, a saree spread past the frame) is kept
  // flush with the same canvas edge, so the cut edge reads as the frame rather than floating mid-air.
  const touches = {
    top: box.top === 0,
    bottom: box.top + box.height === o.mask.height,
    left: box.left === 0,
    right: box.left + box.width === o.mask.width,
  };
  const anchor = {
    y:
      touches.bottom && !touches.top
        ? "bottom"
        : touches.top && !touches.bottom
          ? "top"
          : touches.top
            ? "fill"
            : "centre",
    x:
      touches.left && !touches.right
        ? "left"
        : touches.right && !touches.left
          ? "right"
          : touches.left
            ? "fill"
            : "centre",
  } as const;

  // RGBA cut-out of the product's bounding box.
  const rgb = await src.raw().toBuffer();
  const cut = Buffer.alloc(box.width * box.height * 4);
  for (let y = 0; y < box.height; y++)
    for (let x = 0; x < box.width; x++) {
      const s = (box.top + y) * o.mask.width + box.left + x;
      const d = (y * box.width + x) * 4;
      cut[d] = rgb[s * 3];
      cut[d + 1] = rgb[s * 3 + 1];
      cut[d + 2] = rgb[s * 3 + 2];
      const a = o.mask.alpha[s];
      cut[d + 3] = a < ALPHA_NOISE_FLOOR ? 0 : a;
    }
  const scale = Math.min(
    1,
    (W *
      (1 -
        (anchor.x === "centre" ? 2 : anchor.x === "fill" ? 0 : 1) * margin)) /
      box.width,
    (H *
      (1 -
        (anchor.y === "centre" ? 2 : anchor.y === "fill" ? 0 : 1) * margin)) /
      box.height,
  );
  const pw = Math.max(1, Math.round(box.width * scale));
  const ph = Math.max(1, Math.round(box.height * scale));
  const resampled = pw !== box.width || ph !== box.height;
  const product = resampled
    ? await sharp(cut, {
        raw: { width: box.width, height: box.height, channels: 4 },
      })
        .resize(pw, ph, { kernel: "lanczos3" })
        .raw()
        .toBuffer()
    : cut;
  const place = (free: number, how: string) =>
    how === "bottom" || how === "right"
      ? free
      : how === "top" || how === "left"
        ? 0
        : Math.round(free / 2);
  const left = place(W - pw, anchor.x);
  const top = place(H - ph, anchor.y);

  const out = await backdropPixels(o.backdrop, W, H);
  if (o.shadow && anchor.y === "centre") {
    // Soft elliptical contact shadow under a product that stands fully inside the frame. Drawn on the backdrop
    // before the product, so it can never touch product pixels.
    const cx = left + pw / 2;
    const cy = top + ph;
    const rx = pw * 0.45;
    const ry = Math.max(6, ph * 0.03);
    for (
      let y = Math.max(0, Math.floor(cy - 3 * ry));
      y < Math.min(H, Math.ceil(cy + 3 * ry));
      y++
    )
      for (
        let x = Math.max(0, Math.floor(cx - 1.5 * rx));
        x < Math.min(W, Math.ceil(cx + 1.5 * rx));
        x++
      ) {
        const d = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2;
        const k = 1 - 0.22 * Math.exp(-d * 1.5);
        const i = (y * W + x) * 3;
        out[i] = Math.round(out[i] * k);
        out[i + 1] = Math.round(out[i + 1] * k);
        out[i + 2] = Math.round(out[i + 2] * k);
      }
  }
  let opaque = 0;
  for (let y = 0; y < ph; y++)
    for (let x = 0; x < pw; x++) {
      const p = (y * pw + x) * 4;
      const a = product[p + 3];
      if (!a) continue;
      const i = ((top + y) * W + left + x) * 3;
      if (a === 255) {
        opaque++;
        out[i] = product[p];
        out[i + 1] = product[p + 1];
        out[i + 2] = product[p + 2];
      } else
        for (let c = 0; c < 3; c++)
          out[i + c] = Math.round(
            (product[p + c] * a + out[i + c] * (255 - a)) / 255,
          );
    }
  // Verify on the raw result, before any lossy encoding.
  let mismatches = 0;
  for (let y = 0; y < ph; y++)
    for (let x = 0; x < pw; x++) {
      const p = (y * pw + x) * 4;
      if (product[p + 3] !== 255) continue;
      const i = ((top + y) * W + left + x) * 3;
      if (
        out[i] !== product[p] ||
        out[i + 1] !== product[p + 1] ||
        out[i + 2] !== product[p + 2]
      )
        mismatches++;
    }
  if (mismatches) throw new Error("product_pixels_changed");

  const format = o.format ?? "jpeg";
  const img = sharp(out, { raw: { width: W, height: H, channels: 3 } });
  const bytes =
    format === "png"
      ? await img.png({ compressionLevel: 9 }).toBuffer()
      : await img
          .jpeg({ quality: 92, chromaSubsampling: "4:4:4", mozjpeg: true })
          .toBuffer();
  const check: ProductPixelCheck = {
    opaquePixels: opaque,
    mismatches,
    scale: Math.round(scale * 1000) / 1000,
    resampled,
    placed: { left, top, width: pw, height: ph },
    fill: Math.round((ph / H) * 1000) / 1000,
    encoding:
      format === "png"
        ? "png (lossless)"
        : "jpeg q92 4:4:4 (checked before lossy encoding)",
  };
  return { bytes, check };
}

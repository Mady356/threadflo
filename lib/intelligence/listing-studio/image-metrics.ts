import sharp from "sharp";
import { prepareInvoiceImage } from "@/lib/intelligence/image-quality";
import type { ImageMetrics } from "./types";

const SAMPLE = 128;
const MIMES: Record<string, string> = {
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

const luma = (r: number, g: number, b: number) =>
  0.2126 * r + 0.7152 * g + 0.0722 * b;

/**
 * Offline, deterministic measurements of one local photo. No model, no network. Blur reuses the Laplacian variance
 * proxy from lib/intelligence/image-quality.ts. Same input bytes give the same metrics.
 */
export async function measurePhoto(bytes: Buffer): Promise<ImageMetrics> {
  const image = sharp(bytes, {
    limitInputPixels: 40_000_000,
    animated: false,
    failOn: "error",
  });
  const meta = await image.metadata();
  const mime = MIMES[meta.format ?? ""];
  if (!mime || (meta.pages ?? 1) !== 1) throw new Error("unsupported_image");
  const oriented = sharp(bytes).rotate();
  const { info: size } = await oriented
    .clone()
    .toBuffer({ resolveWithObject: true });
  const { blurVariance = 0 } = await prepareInvoiceImage(bytes, mime);
  const { data, info } = await oriented
    .clone()
    .removeAlpha()
    .resize(SAMPLE, SAMPLE, { fit: "fill" })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const w = info.width,
    h = info.height,
    band = Math.max(2, Math.round(SAMPLE * 0.08));
  let lumaSum = 0,
    dark = 0,
    bright = 0;
  const border: number[] = [];
  const borderRgb = [0, 0, 0];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3,
        l = luma(data[i], data[i + 1], data[i + 2]);
      lumaSum += l;
      if (l < 16) dark++;
      if (l > 240) bright++;
      if (x < band || y < band || x >= w - band || y >= h - band) {
        border.push(l);
        borderRgb[0] += data[i];
        borderRgb[1] += data[i + 1];
        borderRgb[2] += data[i + 2];
      }
    }
  const n = w * h;
  const borderMean = border.reduce((a, b) => a + b, 0) / border.length;
  const borderStd = Math.sqrt(
    border.reduce((a, b) => a + (b - borderMean) ** 2, 0) / border.length,
  );
  const bg = borderRgb.map((v) => v / border.length) as [
    number,
    number,
    number,
  ];
  const fg = [0, 0, 0],
    centre = [0, 0, 0];
  let fgCount = 0,
    centreCount = 0;
  for (let y = Math.floor(h * 0.2); y < Math.ceil(h * 0.8); y++)
    for (let x = Math.floor(w * 0.2); x < Math.ceil(w * 0.8); x++) {
      const i = (y * w + x) * 3,
        px = [data[i], data[i + 1], data[i + 2]];
      centreCount++;
      px.forEach((v, c) => (centre[c] += v));
      if (Math.hypot(px[0] - bg[0], px[1] - bg[1], px[2] - bg[2]) > 40) {
        fgCount++;
        px.forEach((v, c) => (fg[c] += v));
      }
    }
  const dominant = (
    fgCount > centreCount * 0.05
      ? fg.map((v) => v / fgCount)
      : centre.map((v) => v / centreCount)
  ) as [number, number, number];
  const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;
  return {
    width: size.width,
    height: size.height,
    blurVariance: round(blurVariance),
    meanLuma: round(lumaSum / n),
    darkClipped: round(dark / n, 4),
    brightClipped: round(bright / n, 4),
    borderLumaStdDev: round(borderStd),
    borderMeanRgb: bg.map((v) => Math.round(v)) as [number, number, number],
    dominantRgb: dominant.map((v) => Math.round(v)) as [number, number, number],
  };
}

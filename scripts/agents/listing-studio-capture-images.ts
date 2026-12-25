/**
 * Synthetic images for the Listing Studio capture tests (colour truth, detail crops, bulk grouping).
 * Generated in memory; nothing is written to disk and no real photo is used.
 */
import sharp from "sharp";
import type { Mask } from "@/lib/intelligence/listing-studio/background/mask-qa";
import type {
  Box,
  RawImage,
} from "@/lib/intelligence/listing-studio/colour-truth";
import {
  linearToSrgb,
  srgbToLinear,
  type Rgb,
} from "@/lib/intelligence/listing-studio/colour-science";

export function blank(w: number, h: number, rgb: Rgb): RawImage {
  const data = new Uint8Array(w * h * 3);
  for (let i = 0; i < w * h; i++) data.set(rgb, i * 3);
  return { width: w, height: h, data };
}
export function fill(
  img: RawImage,
  box: Box,
  rgb: Rgb | ((x: number, y: number) => Rgb),
) {
  for (let y = box.top; y < box.top + box.height; y++)
    for (let x = box.left; x < box.left + box.width; x++)
      img.data.set(
        typeof rgb === "function" ? rgb(x, y) : rgb,
        (y * img.width + x) * 3,
      );
  return img;
}
export function boxMask(w: number, h: number, box: Box): Mask {
  const alpha = new Uint8Array(w * h);
  for (let y = box.top; y < box.top + box.height; y++)
    alpha.fill(255, y * w + box.left, y * w + box.left + box.width);
  return { width: w, height: h, alpha };
}
export const png = (img: RawImage) =>
  sharp(Buffer.from(img.data), {
    raw: { width: img.width, height: img.height, channels: 3 },
  })
    .png()
    .toBuffer();

/** How a colour looks under a light with per-channel linear gains and an exposure. */
export function underLight(rgb: Rgb, gains: Rgb, exposure: number): Rgb {
  return rgb.map((c, i) =>
    linearToSrgb(srgbToLinear(c) * gains[i] * exposure),
  ) as Rgb;
}
/** A reflectance (linear 0–1) photographed under the light. */
export const reflectanceUnderLight = (
  r: number,
  gains: Rgb,
  exposure: number,
) => gains.map((g) => linearToSrgb(r * g * exposure)) as Rgb;

/** Daylight swatch shot: card on the left, fabric on the right, grey table behind. */
export function swatchShot(o: {
  fabric: Rgb;
  gains: Rgb;
  exposure: number;
  cardReflectance?: number;
}) {
  const img = blank(600, 400, underLight([110, 110, 110], o.gains, o.exposure));
  const referenceBox = { left: 40, top: 100, width: 160, height: 200 };
  const swatchBox = { left: 320, top: 100, width: 200, height: 200 };
  fill(
    img,
    referenceBox,
    reflectanceUnderLight(o.cardReflectance ?? 0.9, o.gains, o.exposure),
  );
  fill(img, swatchBox, underLight(o.fabric, o.gains, o.exposure));
  return { img, referenceBox, swatchBox };
}

/** Product photo: garment rectangle on white, with its mask. */
export function productShot(garment: Rgb, w = 500, h = 600) {
  const box = { left: 100, top: 100, width: 300, height: 400 };
  const img = fill(blank(w, h, [245, 245, 245]), box, garment);
  return { img, mask: boxMask(w, h, box), box };
}

/** A saree-like hero: plain body, a high-texture bottom border band and an optional motif patch. */
export function sareeHero(o: {
  size?: [number, number];
  body?: Rgb;
  border?: boolean;
  motif?: Box | null;
  topPatch?: Box | null;
}) {
  const [w, h] = o.size ?? [2400, 3000];
  const body = o.body ?? [150, 30, 60];
  const garment = {
    left: Math.round(w * 0.125),
    top: Math.round(h * 0.067),
    width: Math.round(w * 0.75),
    height: Math.round(h * 0.866),
  };
  const img = fill(blank(w, h, [248, 248, 248]), garment, body);
  const checks = (x: number, y: number): Rgb =>
    ((x >> 3) + (y >> 3)) % 2 ? [212, 175, 55] : [90, 10, 30];
  if (o.border !== false)
    fill(
      img,
      {
        left: garment.left,
        top: garment.top + garment.height - Math.round(garment.height * 0.15),
        width: garment.width,
        height: Math.round(garment.height * 0.15),
      },
      checks,
    );
  for (const patch of [o.motif, o.topPatch])
    if (patch)
      fill(img, patch, (x, y) =>
        ((x >> 4) ^ (y >> 4)) & 1 ? [240, 220, 120] : [60, 20, 40],
      );
  return { img, garment, mask: boxMask(w, h, garment) };
}

export type ShapeKind = "disc" | "triangle" | "bars" | "frame";
/** Catalogue test photo: one shape in a colour, lightly striped (patterned), shifted by a few pixels per shot. */
export function shapePhoto(shape: ShapeKind, rgb: Rgb, shift = 0, size = 320) {
  const img = blank(size, size, [250, 250, 250]);
  const c = size / 2 + shift;
  const tone = (x: number, y: number): Rgb =>
    (((x + y) >> 2) & 1 ? rgb : rgb.map((v) => Math.round(v * 0.85))) as Rgb;
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const dx = x - c;
      const dy = y - c;
      let inside = false;
      if (shape === "disc") inside = dx * dx + dy * dy < (size * 0.32) ** 2;
      if (shape === "triangle")
        inside =
          dy > -size * 0.32 &&
          dy < size * 0.3 &&
          Math.abs(dx) < (dy + size * 0.32) * 0.6;
      if (shape === "bars")
        inside =
          Math.abs(dy) < size * 0.35 &&
          (Math.abs(dx + size * 0.2) < size * 0.08 ||
            Math.abs(dx - size * 0.2) < size * 0.08);
      if (shape === "frame")
        inside =
          Math.max(Math.abs(dx), Math.abs(dy)) < size * 0.36 &&
          Math.max(Math.abs(dx), Math.abs(dy)) > size * 0.22;
      if (inside) img.data.set(tone(x, y), (y * size + x) * 3);
    }
  return png(img);
}

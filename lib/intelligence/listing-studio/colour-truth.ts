/**
 * Colour-truth check. Staff shoot one daylight swatch photo: the fabric next to a white or grey reference card.
 * The swatch is neutralised by the card (von Kries: one gain per linear-light channel so the card becomes its
 * nominal neutral), then its Lab colour is compared with the garment colour in the product photo.
 *
 * Propose only. The product photo is never recoloured; the result says how the photo differs and asks for a
 * retake or a capture-side white-balance fix. Product pixels stay as photographed (background/compose.ts rule).
 */
import { createHash } from "node:crypto";
import sharp from "sharp";
import type { Mask } from "./background/mask-qa";
import {
  deltaE2000,
  hueAngle,
  linearToLab,
  srgbToLinear,
  type Lab,
  type Rgb,
} from "./colour-science";

export type Box = { left: number; top: number; width: number; height: number };
/** Oriented 8-bit RGB pixels, row-major, 3 channels. */
export type RawImage = { width: number; height: number; data: Uint8Array };

export type SwatchShot = {
  id: string;
  image: RawImage;
  /** Where the white or grey card is. Staff mark it, or the capture template puts it there. */
  referenceBox: Box | null;
  /** Where the bare fabric is. */
  swatchBox: Box;
  reference: "white" | "grey";
};

export type ColourTruthInput = {
  photo: { id: string; image: RawImage; mask?: Mask | null };
  swatch: SwatchShot | null;
  thresholds?: Partial<ColourTruthThresholds>;
};

/** This agent's choice, not calibrated on real data. ΔE2000 ≈ 1 is a just-noticeable difference side by side;
 * buyers comparing a screen with a parcel tolerate more, so 3 and 6 are the review and mismatch lines. */
export const COLOUR_TRUTH_THRESHOLDS = {
  matchDeltaE: 3,
  mismatchDeltaE: 6,
  /** An 8-bit channel at or above this is treated as clipped. */
  clipLevel: 250,
  maxReferenceClipped: 0.02,
  /** Mean sRGB luma of the card; darker than this the gains amplify noise. */
  minReferenceLuma: 40,
  /** Luma spread on the card; higher means the box is not only card (shadow, fabric, fingers). */
  maxReferenceLumaStdDev: 14,
  minReferencePixels: 100,
  maxSwatchClipped: 0.05,
  minSwatchPixels: 400,
  maskAlphaFloor: 128,
  minMaskShare: 0.02,
  minMaskPixels: 2000,
  maxPhotoClipped: 0.25,
  /** Without a mask: a centred box of this share of each side. */
  centreFraction: 0.3,
  /** Smallest shift reported as a direction (Lab units / ΔH*). */
  directionLightness: 2,
  directionChroma: 2.5,
  directionHue: 2.5,
  /** Nominal linear reflectance of the card the swatch is normalised to. */
  referenceReflectance: { white: 0.9, grey: 0.18 },
};
export type ColourTruthThresholds = typeof COLOUR_TRUTH_THRESHOLDS;

export type ColourTruthAbstain =
  | "no_swatch_photo"
  | "no_reference_card"
  | "box_out_of_bounds"
  | "boxes_overlap"
  | "reference_too_small"
  | "reference_clipped"
  | "reference_too_dark"
  | "reference_not_uniform"
  | "swatch_too_small"
  | "swatch_clipped"
  | "mask_size_mismatch"
  | "mask_too_small"
  | "photo_clipped";

export type ColourTruthResult = {
  schema: "threadflo.listing-studio.colour-truth.v1";
  photoId: string;
  swatchId: string | null;
  fingerprint: string;
  revision: string;
  status: "checked" | "abstained";
  abstain: ColourTruthAbstain[];
  verdict: "matches" | "review" | "mismatch" | null;
  deltaE2000: number | null;
  /** Photo relative to the fabric, e.g. ["redder", "darker"]. */
  directions: string[];
  plain: string;
  swatchLab: Lab | null;
  photoLab: Lab | null;
  measured: {
    referenceCastChroma: number | null;
    referenceClipped: number | null;
    swatchPixels: number | null;
    photoRegion: "mask" | "centre" | null;
    photoPixels: number | null;
    photoClipped: number | null;
  };
  proposal: string | null;
  recoloured: false;
  productPixelsPreserved: true;
  authorizedActions: [];
};

const sha = (v: unknown) =>
  createHash("sha256").update(JSON.stringify(v)).digest("hex");
const r1 = (v: number) => Math.round(v * 10) / 10;
const lab1 = (l: Lab) => l.map(r1) as Lab;
const luma = (r: number, g: number, b: number) =>
  0.2126 * r + 0.7152 * g + 0.0722 * b;

const inside = (img: RawImage, b: Box) =>
  Number.isInteger(b.left) &&
  Number.isInteger(b.top) &&
  b.width > 0 &&
  b.height > 0 &&
  b.left >= 0 &&
  b.top >= 0 &&
  b.left + b.width <= img.width &&
  b.top + b.height <= img.height;
const overlaps = (a: Box, b: Box) =>
  a.left < b.left + b.width &&
  b.left < a.left + a.width &&
  a.top < b.top + b.height &&
  b.top < a.top + a.height;

type Stats = {
  n: number;
  lin: Rgb;
  clipped: number;
  lumaMean: number;
  lumaStd: number;
};
function stats(
  img: RawImage,
  include: (x: number, y: number) => boolean,
  box: Box,
  clipLevel: number,
): Stats {
  let n = 0;
  let clipped = 0;
  let ls = 0;
  let ls2 = 0;
  const lin: Rgb = [0, 0, 0];
  for (let y = box.top; y < box.top + box.height; y++)
    for (let x = box.left; x < box.left + box.width; x++) {
      if (!include(x, y)) continue;
      const i = (y * img.width + x) * 3;
      const r = img.data[i];
      const g = img.data[i + 1];
      const b = img.data[i + 2];
      n++;
      if (r >= clipLevel || g >= clipLevel || b >= clipLevel) clipped++;
      lin[0] += srgbToLinear(r);
      lin[1] += srgbToLinear(g);
      lin[2] += srgbToLinear(b);
      const l = luma(r, g, b);
      ls += l;
      ls2 += l * l;
    }
  const mean = n ? ls / n : 0;
  return {
    n,
    lin: (n ? lin.map((v) => v / n) : lin) as Rgb,
    clipped: n ? clipped / n : 0,
    lumaMean: mean,
    lumaStd: n ? Math.sqrt(Math.max(0, ls2 / n - mean * mean)) : 0,
  };
}

/** Which way the photo's hue moved from the fabric's, in buyer words. Hue runs red → yellow → green → blue. */
function hueWord(from: number, to: number) {
  let d = to - from;
  if (d > 180) d -= 360;
  else if (d < -180) d += 360;
  const mid = (((from + d / 2) % 360) + 360) % 360;
  const q = Math.floor(mid / 90);
  const up = ["yellower", "greener", "bluer", "redder"];
  const down = ["redder", "yellower", "greener", "bluer"];
  return d > 0 ? up[q] : down[q];
}

export function describeShift(
  fabric: Lab,
  photo: Lab,
  T = COLOUR_TRUTH_THRESHOLDS,
) {
  const out: string[] = [];
  const dL = photo[0] - fabric[0];
  const c1 = Math.hypot(fabric[1], fabric[2]);
  const c2 = Math.hypot(photo[1], photo[2]);
  const dC = c2 - c1;
  const dE76sq =
    (photo[0] - fabric[0]) ** 2 +
    (photo[1] - fabric[1]) ** 2 +
    (photo[2] - fabric[2]) ** 2;
  const dH = Math.sqrt(Math.max(0, dE76sq - dL * dL - dC * dC));
  if (dH >= T.directionHue && c1 > 4 && c2 > 4)
    out.push(hueWord(hueAngle(fabric), hueAngle(photo)));
  if (Math.abs(dL) >= T.directionLightness)
    out.push(dL > 0 ? "lighter" : "darker");
  if (Math.abs(dC) >= T.directionChroma)
    out.push(dC > 0 ? "more saturated" : "less saturated");
  return out;
}

export function checkColourTruth(input: ColourTruthInput): ColourTruthResult {
  const T = { ...COLOUR_TRUTH_THRESHOLDS, ...input.thresholds };
  const { photo, swatch } = input;
  const abstain: ColourTruthAbstain[] = [];
  const measured: ColourTruthResult["measured"] = {
    referenceCastChroma: null,
    referenceClipped: null,
    swatchPixels: null,
    photoRegion: null,
    photoPixels: null,
    photoClipped: null,
  };
  let swatchLab: Lab | null = null;
  let photoLab: Lab | null = null;

  if (!swatch) abstain.push("no_swatch_photo");
  else if (!swatch.referenceBox) abstain.push("no_reference_card");
  else if (
    !inside(swatch.image, swatch.referenceBox) ||
    !inside(swatch.image, swatch.swatchBox)
  )
    abstain.push("box_out_of_bounds");
  else if (overlaps(swatch.referenceBox, swatch.swatchBox))
    abstain.push("boxes_overlap");
  else {
    const ref = stats(
      swatch.image,
      () => true,
      swatch.referenceBox,
      T.clipLevel,
    );
    const fab = stats(swatch.image, () => true, swatch.swatchBox, T.clipLevel);
    measured.referenceClipped = Math.round(ref.clipped * 1e4) / 1e4;
    measured.swatchPixels = fab.n;
    measured.referenceCastChroma = r1(
      Math.hypot(...linearToLab(ref.lin).slice(1)),
    );
    if (ref.n < T.minReferencePixels) abstain.push("reference_too_small");
    else if (ref.clipped > T.maxReferenceClipped)
      abstain.push("reference_clipped");
    else if (ref.lumaMean < T.minReferenceLuma)
      abstain.push("reference_too_dark");
    else if (ref.lumaStd > T.maxReferenceLumaStdDev)
      abstain.push("reference_not_uniform");
    if (fab.n < T.minSwatchPixels) abstain.push("swatch_too_small");
    else if (fab.clipped > T.maxSwatchClipped) abstain.push("swatch_clipped");
    if (!abstain.length) {
      const target = T.referenceReflectance[swatch.reference];
      const gains = ref.lin.map((v) => target / Math.max(v, 1e-6));
      swatchLab = linearToLab(fab.lin.map((v, c) => v * gains[c]) as Rgb);
    }
  }

  const img = photo.image;
  const mask = photo.mask ?? null;
  let photoStats: Stats | null = null;
  if (mask) {
    measured.photoRegion = "mask";
    if (mask.width !== img.width || mask.height !== img.height)
      abstain.push("mask_size_mismatch");
    else {
      photoStats = stats(
        img,
        (x, y) => mask.alpha[y * img.width + x] >= T.maskAlphaFloor,
        { left: 0, top: 0, width: img.width, height: img.height },
        T.clipLevel,
      );
      if (
        photoStats.n < T.minMaskPixels ||
        photoStats.n / (img.width * img.height) < T.minMaskShare
      )
        abstain.push("mask_too_small");
    }
  } else {
    measured.photoRegion = "centre";
    const w = Math.max(1, Math.round(img.width * T.centreFraction));
    const h = Math.max(1, Math.round(img.height * T.centreFraction));
    photoStats = stats(
      img,
      () => true,
      {
        left: Math.floor((img.width - w) / 2),
        top: Math.floor((img.height - h) / 2),
        width: w,
        height: h,
      },
      T.clipLevel,
    );
  }
  if (photoStats) {
    measured.photoPixels = photoStats.n;
    measured.photoClipped = Math.round(photoStats.clipped * 1e4) / 1e4;
    if (photoStats.n && photoStats.clipped > T.maxPhotoClipped)
      abstain.push("photo_clipped");
    else if (photoStats.n) photoLab = linearToLab(photoStats.lin);
  }

  let verdict: ColourTruthResult["verdict"] = null;
  let dE: number | null = null;
  let directions: string[] = [];
  let plain: string;
  let proposal: string | null = null;
  if (abstain.length || !swatchLab || !photoLab) {
    plain = `Colour not checked: ${abstain.join(", ") || "no_measurement"}.`;
    swatchLab = abstain.length ? null : swatchLab;
    photoLab = abstain.length ? null : photoLab;
  } else {
    dE = r1(deltaE2000(swatchLab, photoLab));
    directions = describeShift(swatchLab, photoLab, T);
    verdict =
      dE <= T.matchDeltaE
        ? "matches"
        : dE <= T.mismatchDeltaE
          ? "review"
          : "mismatch";
    const how = directions.length
      ? ` Photo looks ${directions.join(", ").replace(/, ([^,]*)$/, " and $1")} than the fabric.`
      : "";
    plain =
      verdict === "matches"
        ? `Photo colour matches the fabric swatch (ΔE2000 ${dE}).`
        : `Photo colour differs from the fabric swatch (ΔE2000 ${dE}).${how}`;
    proposal =
      verdict === "mismatch"
        ? "Retake the product photo in daylight, or fix white balance at capture, then check again. The listing photo is not recoloured."
        : verdict === "review"
          ? "Owner compares the swatch and the photo side by side before approving."
          : null;
  }
  const body = {
    schema: "threadflo.listing-studio.colour-truth.v1" as const,
    photoId: photo.id,
    swatchId: swatch?.id ?? null,
    fingerprint: sha(["colour-truth", photo.id, swatch?.id ?? null]).slice(
      0,
      16,
    ),
    status: (verdict ? "checked" : "abstained") as ColourTruthResult["status"],
    abstain,
    verdict,
    deltaE2000: dE,
    directions,
    plain,
    swatchLab: swatchLab && lab1(swatchLab),
    photoLab: photoLab && lab1(photoLab),
    measured,
    proposal,
    recoloured: false as const,
    productPixelsPreserved: true as const,
    authorizedActions: [] as [],
  };
  return { ...body, revision: sha(body).slice(0, 16) };
}

/** Decode local bytes to oriented RGB. No network. */
export async function rawImage(bytes: Buffer): Promise<RawImage> {
  const { data, info } = await sharp(bytes, {
    limitInputPixels: 40_000_000,
    failOn: "error",
  })
    .rotate()
    .removeAlpha()
    .toColourspace("srgb")
    .raw()
    .toBuffer({ resolveWithObject: true });
  if (info.channels !== 3) throw new Error("unsupported_channels");
  return {
    width: info.width,
    height: info.height,
    data: new Uint8Array(data.buffer, data.byteOffset, data.length),
  };
}

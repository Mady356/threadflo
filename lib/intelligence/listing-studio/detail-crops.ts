/**
 * Automatic detail-shot proposals. From one hero photo (and its cut-out mask when there is one), propose up to N
 * square close-up crops where the garment has the most texture and edge energy: border, pallu, motif or neckline
 * work. Crops are cut from the photo's own pixels; nothing is generated, sharpened or enlarged.
 *
 * A crop's capture role comes only from a position rule (bottom band of a saree is the border, top centre of a
 * kurta is the neckline). Anything else is `detail_candidate`, and staff confirm every role.
 */
import { createHash } from "node:crypto";
import sharp from "sharp";
import type { Mask } from "./background/mask-qa";
import type { Box, RawImage } from "./colour-truth";
import { REQUIRED_ANGLES, type CategoryKind } from "./image-qa";

/** This agent's choice, not calibrated on real data. */
export const DETAIL_CROP_THRESHOLDS = {
  /** Output side of a detail shot. QA plans 2048 px for detail views; 1024 px is the smallest kept for zoom. */
  outputSize: 1024,
  maxCrops: 3,
  /** A close-up is at most this share of the photo's short side; larger is not a close-up. */
  maxCropFraction: 0.5,
  /** Crops are at least this share of the short side, so a very large photo still gives a useful field of view. */
  minCropFraction: 0.2,
  /** Share of the crop that must be garment. */
  minGarmentCoverage: 0.7,
  /** Mean |dx|+|dy| luma gradient (0–255 scale) a crop needs; plain fabric falls below and is not proposed. */
  minEnergy: 4,
  /** Crops overlapping more than this (IoU) with a chosen crop are dropped. */
  maxOverlapIoU: 0.1,
  maskAlphaFloor: 128,
  /** Without a mask: cells this far (RGB distance) from the border colour count as garment. */
  backgroundDistance: 40,
  analysisLongSide: 256,
  /** Position rules, as shares of the garment's bounding box. A border crop reaches the garment's bottom edge
   * (within edgeTolerance) and sits in its lower part; a neckline crop reaches the top edge, centred. */
  edgeTolerance: 0.05,
  lowerPart: 0.6,
  upperPart: 0.4,
  centreBand: 0.2,
};
export type DetailCropThresholds = typeof DETAIL_CROP_THRESHOLDS;

export type DetailCrop = {
  rect: Box;
  suggestedRole:
    "border_detail" | "hem_detail" | "neckline_detail" | "detail_candidate";
  roleBasis: "position_rule" | "none";
  /** The missing angle (image-qa missingAngles) this crop could fill once staff confirm the role. */
  fillsMissingAngle: string | null;
  energy: number;
  garmentCoverage: number;
  /** outputSize / crop side; never above 1 (no upscaling). */
  scale: number;
  staffConfirmRole: true;
  fingerprint: string;
};

export type DetailCropResult = {
  schema: "threadflo.listing-studio.detail-crops.v1";
  photoId: string;
  fingerprint: string;
  revision: string;
  status: "proposed" | "abstained";
  abstain: (
    | "insufficient_resolution"
    | "mask_size_mismatch"
    | "garment_region_unknown"
    | "no_textured_region"
  )[];
  garmentRegion: "mask" | "background_difference" | null;
  crops: DetailCrop[];
  caveats: string[];
  authorizedActions: [];
};

const sha = (v: unknown) =>
  createHash("sha256").update(JSON.stringify(v)).digest("hex");
const r2 = (v: number) => Math.round(v * 100) / 100;

function iou(a: Box, b: Box) {
  const w =
    Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left);
  const h =
    Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top);
  if (w <= 0 || h <= 0) return 0;
  const i = w * h;
  return i / (a.width * a.height + b.width * b.height - i);
}

/** Summed-area table for fast window sums. */
function integral(v: Float64Array, w: number, h: number) {
  const s = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += v[y * w + x];
      s[(y + 1) * (w + 1) + x + 1] = s[y * (w + 1) + x + 1] + row;
    }
  }
  return (x: number, y: number, ww: number, hh: number) =>
    s[(y + hh) * (w + 1) + x + ww] -
    s[y * (w + 1) + x + ww] -
    s[(y + hh) * (w + 1) + x] +
    s[y * (w + 1) + x];
}

export function proposeDetailCrops(input: {
  photoId: string;
  image: RawImage;
  kind: CategoryKind;
  mask?: Mask | null;
  missingAngles?: string[];
  maxCrops?: number;
  outputSize?: number;
  thresholds?: Partial<DetailCropThresholds>;
}): DetailCropResult {
  const T = { ...DETAIL_CROP_THRESHOLDS, ...input.thresholds };
  const outputSize = input.outputSize ?? T.outputSize;
  const maxCrops = input.maxCrops ?? T.maxCrops;
  const { image: img, kind } = input;
  const W = img.width;
  const H = img.height;
  const abstain: DetailCropResult["abstain"] = [];
  const caveats: string[] = [
    "Roles come from position rules only; staff confirm each role before it fills an angle.",
  ];
  const mask = input.mask ?? null;
  const finish = (
    crops: DetailCrop[],
    region: DetailCropResult["garmentRegion"],
  ): DetailCropResult => {
    const body = {
      schema: "threadflo.listing-studio.detail-crops.v1" as const,
      photoId: input.photoId,
      fingerprint: sha(["detail-crops", input.photoId]).slice(0, 16),
      status: (crops.length
        ? "proposed"
        : "abstained") as DetailCropResult["status"],
      abstain,
      garmentRegion: region,
      crops,
      caveats,
      authorizedActions: [] as [],
    };
    return { ...body, revision: sha(body).slice(0, 16) };
  };

  const short = Math.min(W, H);
  const side = Math.max(outputSize, Math.round(T.minCropFraction * short));
  if (side > T.maxCropFraction * short) {
    abstain.push("insufficient_resolution");
    caveats.push(
      `A ${outputSize}px close-up needs a photo at least ${Math.ceil(outputSize / T.maxCropFraction)}px on the short side; this one is ${short}px. Shoot a real close-up instead.`,
    );
    return finish([], null);
  }
  if (mask && (mask.width !== W || mask.height !== H)) {
    abstain.push("mask_size_mismatch");
    return finish([], null);
  }

  // Analysis grid: box-average to at most analysisLongSide on the long edge (deterministic, no resampler).
  const cell = Math.max(1, Math.ceil(Math.max(W, H) / T.analysisLongSide));
  const gw = Math.floor(W / cell);
  const gh = Math.floor(H / cell);
  const grey = new Float64Array(gw * gh);
  const rgb = new Float64Array(gw * gh * 3);
  const garment = new Float64Array(gw * gh);
  for (let gy = 0; gy < gh; gy++)
    for (let gx = 0; gx < gw; gx++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let m = 0;
      for (let y = gy * cell; y < (gy + 1) * cell; y++)
        for (let x = gx * cell; x < (gx + 1) * cell; x++) {
          const i = (y * W + x) * 3;
          r += img.data[i];
          g += img.data[i + 1];
          b += img.data[i + 2];
          if (mask && mask.alpha[y * W + x] >= T.maskAlphaFloor) m++;
        }
      const n = cell * cell;
      const k = gy * gw + gx;
      rgb.set([r / n, g / n, b / n], k * 3);
      grey[k] = (0.2126 * r + 0.7152 * g + 0.0722 * b) / n;
      garment[k] = mask ? (m / n >= 0.5 ? 1 : 0) : 0;
    }
  let region: DetailCropResult["garmentRegion"] = "mask";
  if (!mask) {
    region = "background_difference";
    const band = Math.max(1, Math.round(Math.min(gw, gh) * 0.05));
    const bg = [0, 0, 0];
    let bn = 0;
    for (let gy = 0; gy < gh; gy++)
      for (let gx = 0; gx < gw; gx++)
        if (gx < band || gy < band || gx >= gw - band || gy >= gh - band) {
          for (let c = 0; c < 3; c++) bg[c] += rgb[(gy * gw + gx) * 3 + c];
          bn++;
        }
    for (let c = 0; c < 3; c++) bg[c] /= bn;
    for (let k = 0; k < gw * gh; k++)
      garment[k] =
        Math.hypot(
          rgb[k * 3] - bg[0],
          rgb[k * 3 + 1] - bg[1],
          rgb[k * 3 + 2] - bg[2],
        ) > T.backgroundDistance
          ? 1
          : 0;
    caveats.push(
      "No cut-out mask: the garment region is where colour differs from the photo border. A busy background can mislead it.",
    );
  }
  const share = garment.reduce((a, v) => a + v, 0) / (gw * gh);
  if (share < 0.05 || share > 0.98) {
    abstain.push("garment_region_unknown");
    return finish([], null);
  }
  // Garment bounding box on the grid.
  let bx0 = gw;
  let by0 = gh;
  let bx1 = -1;
  let by1 = -1;
  for (let gy = 0; gy < gh; gy++)
    for (let gx = 0; gx < gw; gx++)
      if (garment[gy * gw + gx]) {
        bx0 = Math.min(bx0, gx);
        by0 = Math.min(by0, gy);
        bx1 = Math.max(bx1, gx);
        by1 = Math.max(by1, gy);
      }

  // Texture energy: mean full-resolution gradient magnitude (|dx| + |dy| of luma) per cell, so fine zari or
  // embroidery detail is not averaged away. Cells on the garment's silhouette are zeroed (edge is not texture).
  const energy = new Float64Array(gw * gh);
  const lum = (x: number, y: number) => {
    const i = (y * W + x) * 3;
    return (
      0.2126 * img.data[i] + 0.7152 * img.data[i + 1] + 0.0722 * img.data[i + 2]
    );
  };
  for (let gy = 1; gy < gh - 1; gy++)
    for (let gx = 1; gx < gw - 1; gx++) {
      let interior = true;
      for (let dy = -1; dy <= 1 && interior; dy++)
        for (let dx = -1; dx <= 1; dx++)
          if (!garment[(gy + dy) * gw + gx + dx]) {
            interior = false;
            break;
          }
      if (!interior) continue;
      let sum = 0;
      for (let y = gy * cell; y < (gy + 1) * cell; y++)
        for (let x = gx * cell; x < (gx + 1) * cell; x++)
          sum +=
            Math.abs(lum(x + 1, y) - lum(x, y)) +
            Math.abs(lum(x, y + 1) - lum(x, y));
      energy[gy * gw + gx] = sum / (cell * cell);
    }
  const E = integral(energy, gw, gh);
  const G = integral(garment, gw, gh);

  const sg = Math.max(2, Math.round(side / cell));
  const stride = Math.max(1, Math.floor(sg / 4));
  type Win = { gx: number; gy: number; energy: number; coverage: number };
  const windows: Win[] = [];
  for (let gy = 0; gy + sg <= gh; gy += stride)
    for (let gx = 0; gx + sg <= gw; gx += stride) {
      const coverage = G(gx, gy, sg, sg) / (sg * sg);
      if (coverage < T.minGarmentCoverage) continue;
      const e = E(gx, gy, sg, sg) / (sg * sg);
      if (e < T.minEnergy) continue;
      windows.push({ gx, gy, energy: e, coverage });
    }
  windows.sort((a, b) => b.energy - a.energy || a.gy - b.gy || a.gx - b.gx);

  const bw = bx1 - bx0 + 1;
  const bh = by1 - by0 + 1;
  const roleOf = (w: Win): DetailCrop["suggestedRole"] => {
    const ry = (w.gy + sg / 2 - by0) / bh;
    const rx = (w.gx + sg / 2 - bx0) / bw;
    const reachesBottom = w.gy + sg >= by1 + 1 - T.edgeTolerance * bh;
    const reachesTop = w.gy <= by0 + T.edgeTolerance * bh;
    if (reachesBottom && ry >= T.lowerPart) {
      if (kind === "lehenga") return "hem_detail";
      if (kind === "saree" || kind === "dupatta" || kind === "kurta")
        return "border_detail";
    }
    if (
      kind === "kurta" &&
      reachesTop &&
      ry <= T.upperPart &&
      Math.abs(rx - 0.5) <= T.centreBand
    )
      return "neckline_detail";
    return "detail_candidate";
  };
  const rectOf = (w: Win): Box => {
    const left = Math.min(
      W - side,
      Math.round((w.gx + sg / 2) * cell - side / 2),
    );
    const top = Math.min(
      H - side,
      Math.round((w.gy + sg / 2) * cell - side / 2),
    );
    return {
      left: Math.max(0, left),
      top: Math.max(0, top),
      width: side,
      height: side,
    };
  };
  const missing = input.missingAngles ?? [];
  const angleFor = (role: string) =>
    role === "detail_candidate"
      ? null
      : (REQUIRED_ANGLES[kind].find(
          (a) => missing.includes(a.angle) && a.roles.includes(role),
        )?.angle ?? null);

  const chosen: { w: Win; rect: Box; role: DetailCrop["suggestedRole"] }[] = [];
  const free = (rect: Box) =>
    chosen.every((c) => iou(c.rect, rect) <= T.maxOverlapIoU);
  // First, the best window for each missing angle a position rule can fill; then the strongest texture.
  const wanted = new Set(
    (["border_detail", "hem_detail", "neckline_detail"] as const).filter((r) =>
      angleFor(r),
    ),
  );
  for (const role of wanted) {
    if (chosen.length >= maxCrops) break;
    const w = windows.find((x) => roleOf(x) === role && free(rectOf(x)));
    if (w) chosen.push({ w, rect: rectOf(w), role });
  }
  for (const w of windows) {
    if (chosen.length >= maxCrops) break;
    const rect = rectOf(w);
    if (free(rect)) chosen.push({ w, rect, role: roleOf(w) });
  }
  if (!chosen.length) abstain.push("no_textured_region");
  const filled = new Set<string>();
  const crops = chosen.map(({ w, rect, role }): DetailCrop => {
    let angle = angleFor(role);
    if (angle && filled.has(angle)) angle = null;
    if (angle) filled.add(angle);
    return {
      rect,
      suggestedRole: role,
      roleBasis: role === "detail_candidate" ? "none" : "position_rule",
      fillsMissingAngle: angle,
      energy: r2(w.energy),
      garmentCoverage: r2(w.coverage),
      scale: r2(Math.min(1, outputSize / side)),
      staffConfirmRole: true,
      fingerprint: sha([input.photoId, rect]).slice(0, 16),
    };
  });
  if (kind === "saree" && missing.includes("pallu"))
    caveats.push(
      "The pallu cannot be located from position alone; it is never labelled automatically.",
    );
  return finish(crops, region);
}

/**
 * Cuts the proposed rectangles from the oriented photo with Sharp extract and verifies each crop is byte-identical
 * to the source pixels before PNG (lossless) encoding. Throws `crop_pixels_changed` otherwise.
 */
export async function renderDetailCrops(bytes: Buffer, crops: { rect: Box }[]) {
  const { data, info } = await sharp(bytes, {
    limitInputPixels: 40_000_000,
    failOn: "error",
  })
    .rotate()
    .removeAlpha()
    .toColourspace("srgb")
    .raw()
    .toBuffer({ resolveWithObject: true });
  const raw = {
    raw: { width: info.width, height: info.height, channels: 3 as const },
  };
  const out: { rect: Box; png: Buffer; verifiedPixels: number }[] = [];
  for (const { rect } of crops) {
    const cut = await sharp(data, raw).extract(rect).raw().toBuffer();
    let mismatches = 0;
    for (let y = 0; y < rect.height; y++) {
      const src = ((rect.top + y) * info.width + rect.left) * 3;
      const row = y * rect.width * 3;
      for (let i = 0; i < rect.width * 3; i++)
        if (cut[row + i] !== data[src + i]) mismatches++;
    }
    if (mismatches || cut.length !== rect.width * rect.height * 3)
      throw new Error("crop_pixels_changed");
    const png = await sharp(cut, {
      raw: { width: rect.width, height: rect.height, channels: 3 },
    })
      .png()
      .toBuffer();
    out.push({ rect, png, verifiedPixels: rect.width * rect.height });
  }
  return out;
}

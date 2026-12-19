import { createHash, randomUUID } from "node:crypto";
import sharp, { type Metadata } from "sharp";
import { ATTRIBUTE_DEFINITIONS } from "./registry";
import type {
  Box, Decomposition, Embedding, LabDistribution, Landmark, ModelRef, Observation, PipelineStage, Point, Region, SpatialRelationship,
} from "./contracts";

const PIPELINE_VERSION = "threadflo-visual-cpu-1.0.0";
const CV_MODEL: ModelRef = { id: "threadflo.classical-vision", version: "1.0.0", kind: "classical_cv", parameters: { colorSpace: "CIELAB-D65", clustering: "deterministic-kmeans", foreground: "border-distance-plus-center-cluster" } };
const HEURISTIC_MODEL: ModelRef = { id: "threadflo.garment-layout-heuristics", version: "1.0.0", kind: "classical_cv", parameters: { coordinateFrame: "garment-bbox", semantics: "review-required" } };
type Lab = [number, number, number];
export type PixelData = { width: number; height: number; rgb: Uint8Array; lab: Float32Array; gray: Float32Array };

const clamp = (v: number, min = 0, max = 1) => Math.max(min, Math.min(max, v));
const round = (v: number, digits = 5) => Number(v.toFixed(digits));
const box = (x: number, y: number, width: number, height: number): Box => ({ x: Math.round(x), y: Math.round(y), width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) });
const normalizeBox = (b: Box, w: number, h: number): Box => ({ x: round(b.x / w), y: round(b.y / h), width: round(b.width / w), height: round(b.height / h) });
const polygonFor = (b: Box): Point[] => [{ x: b.x, y: b.y }, { x: b.x + b.width, y: b.y }, { x: b.x + b.width, y: b.y + b.height }, { x: b.x, y: b.y + b.height }];
const distance = (a: Lab, b: Lab) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const indexOf = (x: number, y: number, width: number) => y * width + x;

export function srgbToLab(r8: number, g8: number, b8: number): Lab {
  const linear = (v: number) => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; };
  const r = linear(r8), g = linear(g8), b = linear(b8);
  const x = (r * .4124564 + g * .3575761 + b * .1804375) / .95047;
  const y = (r * .2126729 + g * .7151522 + b * .0721750);
  const z = (r * .0193339 + g * .1191920 + b * .9503041) / 1.08883;
  const f = (v: number) => v > .008856 ? Math.cbrt(v) : 7.787 * v + 16 / 116;
  const fx = f(x), fy = f(y), fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

export function labToHex([l, a, b]: Lab) {
  const fy = (l + 16) / 116, fx = a / 500 + fy, fz = fy - b / 200;
  const inv = (v: number) => v ** 3 > .008856 ? v ** 3 : (v - 16 / 116) / 7.787;
  const x = .95047 * inv(fx), y = inv(fy), z = 1.08883 * inv(fz);
  const encode = (v: number) => 255 * (v <= .0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - .055);
  const channels = [encode(3.2404542 * x - 1.5371385 * y - .4985314 * z), encode(-.969266 * x + 1.8760108 * y + .041556 * z), encode(.0556434 * x - .2040259 * y + 1.0572252 * z)];
  return `#${channels.map(v => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, "0")).join("")}`;
}

export async function pixelsFrom(buffer: Buffer): Promise<{ pixels: PixelData; metadata: Metadata; scale: number }> {
  const source = sharp(buffer, { failOn: "error" });
  const metadata = await source.metadata();
  if (!metadata.width || !metadata.height) throw new Error("Image dimensions are unavailable");
  const w=metadata.autoOrient?.width||metadata.width,h=metadata.autoOrient?.height||metadata.height;
  const scale = Math.min(1, 420 / Math.max(w, h));
  const pipeline = source.clone().flatten({ background: "white" }).rotate().resize({ width: Math.round(w * scale), height: Math.round(h * scale), fit: "fill" }).removeAlpha().toColourspace("srgb");
  const { data, info } = await pipeline.raw().toBuffer({ resolveWithObject: true });
  const count = info.width * info.height, lab = new Float32Array(count * 3), gray = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const r = data[i * 3], g = data[i * 3 + 1], b = data[i * 3 + 2], c = srgbToLab(r, g, b);
    lab[i * 3] = c[0]; lab[i * 3 + 1] = c[1]; lab[i * 3 + 2] = c[2]; gray[i] = .2126 * r + .7152 * g + .0722 * b;
  }
  return { pixels: { width: info.width, height: info.height, rgb: data, lab, gray }, metadata, scale };
}

const labAt = (data: PixelData, i: number): Lab => [data.lab[i * 3], data.lab[i * 3 + 1], data.lab[i * 3 + 2]];

export function kmeans(data: PixelData, indexes: number[], k: number, iterations = 12) {
  if (!indexes.length) return { centers: [] as Lab[], labels: new Int16Array(data.width * data.height).fill(-1) };
  const sampled = indexes.filter((_, i) => i % Math.max(1, Math.floor(indexes.length / 12000)) === 0);
  const centers: Lab[] = [labAt(data, sampled[Math.floor(sampled.length / 2)])];
  while (centers.length < Math.min(k, sampled.length)) {
    let best = sampled[0], bestDistance = -1;
    for (const i of sampled) {
      const d = Math.min(...centers.map(c => distance(labAt(data, i), c)));
      if (d > bestDistance) { best = i; bestDistance = d; }
    }
    centers.push(labAt(data, best));
  }
  const sampleLabels = new Int16Array(sampled.length);
  for (let iteration = 0; iteration < iterations; iteration++) {
    const sums = centers.map(() => [0, 0, 0, 0]);
    sampled.forEach((pixel, s) => {
      const value = labAt(data, pixel); let winner = 0, min = Infinity;
      centers.forEach((center, c) => { const d = distance(value, center); if (d < min) { min = d; winner = c; } });
      sampleLabels[s] = winner; sums[winner][0] += value[0]; sums[winner][1] += value[1]; sums[winner][2] += value[2]; sums[winner][3]++;
    });
    sums.forEach((sum, i) => { if (sum[3]) centers[i] = [sum[0] / sum[3], sum[1] / sum[3], sum[2] / sum[3]]; });
  }
  const labels = new Int16Array(data.width * data.height).fill(-1);
  for (const pixel of indexes) {
    const value = labAt(data, pixel); let winner = 0, min = Infinity;
    centers.forEach((center, c) => { const d = distance(value, center); if (d < min) { min = d; winner = c; } }); labels[pixel] = winner;
  }
  return { centers, labels };
}

export function quantile(values: number[], q: number) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b), pos = (sorted.length - 1) * q, low = Math.floor(pos), high = Math.ceil(pos);
  return sorted[low] + (sorted[high] - sorted[low]) * (pos - low);
}

function boundsFromMask(mask: Uint8Array, width: number, height: number): Box | null {
  const xs: number[] = [], ys: number[] = [];
  for (let i = 0; i < mask.length; i++) if (mask[i]) { xs.push(i % width); ys.push(Math.floor(i / width)); }
  if (xs.length < 20) return null;
  const x1 = quantile(xs, .005), x2 = quantile(xs, .995), y1 = quantile(ys, .005), y2 = quantile(ys, .995);
  return box(x1, y1, x2 - x1 + 1, y2 - y1 + 1);
}

function rowRunMask(mask: Uint8Array, width: number, height: number, originalScale: number) {
  const runs: number[][] = [];
  for (let y = 0; y < height; y++) {
    let start = -1;
    for (let x = 0; x <= width; x++) {
      const active = x < width && mask[indexOf(x, y, width)];
      if (active && start < 0) start = x;
      if (!active && start >= 0) { runs.push([Math.round(y / originalScale), Math.round(start / originalScale), Math.round((x - 1) / originalScale)]); start = -1; }
    }
  }
  return runs;
}

export function observedQuality(data: PixelData) {
  const laplacian: number[] = [], { width, height, gray } = data;
  for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
    const i = indexOf(x, y, width); laplacian.push(-4 * gray[i] + gray[i - 1] + gray[i + 1] + gray[i - width] + gray[i + width]);
  }
  const meanLap = laplacian.reduce((a, v) => a + v, 0) / laplacian.length;
  const variance = laplacian.reduce((a, v) => a + (v - meanLap) ** 2, 0) / laplacian.length;
  let shadows = 0, highlights = 0, mean = 0;
  for (let i = 0; i < gray.length; i++) { const value = gray[i]; mean += value; if (value <= 5) shadows++; if (value >= 250) highlights++; }
  return { blurLaplacianVariance: round(variance, 2), blurAssessment: (variance > 250 ? "sharp" : variance > 80 ? "usable" : "soft") as "sharp" | "usable" | "soft", meanLuminance: round(mean / gray.length, 2), shadowClippingRatio: round(shadows / gray.length), highlightClippingRatio: round(highlights / gray.length), usableResolution: width * height >= 160000, uncertainty: .08 };
}

function foregroundMask(data: PixelData) {
  const { width, height } = data, all = Array.from({ length: width * height }, (_, i) => i), clustered = kmeans(data, all, 7);
  const stats = clustered.centers.map((center, c) => ({ center, c, count: 0, central: 0, border: 0, xs: [] as number[], ys: [] as number[] }));
  all.forEach(i => { const x = i % width, y = Math.floor(i / width), s = stats[clustered.labels[i]]; s.count++; s.xs.push(x); s.ys.push(y); if (x > width * .12 && x < width * .88 && y > height * .18 && y < height * .96) s.central++; if (x < width * .06 || x > width * .94 || y < height * .06 || y > height * .97) s.border++; });
  const candidates = stats.map(s => {
    const spanY = (Math.max(...s.ys) - Math.min(...s.ys)) / height, chroma = Math.hypot(s.center[1], s.center[2]);
    const centralShare = s.central / Math.max(1, s.count), borderShare = s.border / Math.max(1, s.count), coverage = s.count / all.length;
    return { ...s, score: centralShare * (1 - clamp(borderShare * 3)) * Math.sqrt(coverage) * (.7 + clamp(chroma / 45)) * (.5 + spanY) };
  }).sort((a, b) => b.score - a.score);
  const base = candidates[0], seed = new Uint8Array(all.length);
  all.forEach(i => { if (clustered.labels[i] === base.c) seed[i] = 1; });
  const mask = new Uint8Array(all.length);
  for (let y = 0; y < height; y++) {
    let min = width, max = -1;
    for (let x = 0; x < width; x++) if (seed[indexOf(x, y, width)]) { min = Math.min(min, x); max = Math.max(max, x); }
    if (max >= min && max - min > width * .04) {
      const pad = Math.round(width * .012); for (let x = Math.max(0, min - pad); x <= Math.min(width - 1, max + pad); x++) mask[indexOf(x, y, width)] = 1;
    }
  }
  return { mask, baseLab: base.center, labels: clustered.labels, clusterCenters: clustered.centers, confidence: round(clamp(base.score * 6, .25, .82), 3) };
}

export function labDistribution(data: PixelData, indexes: number[]): LabDistribution {
  const capped = indexes.filter((_, i) => i % Math.max(1, Math.floor(indexes.length / 25000)) === 0), channels = [0, 1, 2].map(c => capped.map(i => data.lab[i * 3 + c]));
  const mean = channels.map(values => values.reduce((a, v) => a + v, 0) / Math.max(1, values.length)) as Lab;
  const cov = [0, 1, 2].map(a => [0, 1, 2].map(b => capped.reduce((sum, i) => sum + (data.lab[i * 3 + a] - mean[a]) * (data.lab[i * 3 + b] - mean[b]), 0) / Math.max(1, capped.length - 1))) as LabDistribution["covariance"];
  const q = (v: number) => channels.map(values => quantile(values, v)) as Lab;
  return { count: indexes.length, mean: mean.map(v => round(v, 3)) as Lab, covariance: cov.map(row => row.map(v => round(v, 3))) as LabDistribution["covariance"], quantiles: { p10: q(.1).map(v => round(v, 3)) as Lab, p50: q(.5).map(v => round(v, 3)) as Lab, p90: q(.9).map(v => round(v, 3)) as Lab }, displayHexRange: [labToHex(q(.1)), labToHex(q(.5)), labToHex(q(.9))] };
}

export function texture(data: PixelData, indexes: number[], bbox: Box) {
  const hist = Array(8).fill(0), lums = indexes.map(i => data.gray[i]); let energy = 0;
  const selected = new Set(indexes);
  for (const i of indexes) {
    const x = i % data.width, y = Math.floor(i / data.width); if (x <= 0 || x >= data.width - 1 || y <= 0 || y >= data.height - 1) continue;
    const gx = data.gray[i + 1] - data.gray[i - 1], gy = data.gray[i + data.width] - data.gray[i - data.width], mag = Math.hypot(gx, gy);
    const angle = (Math.atan2(gy, gx) + Math.PI) % Math.PI; hist[Math.min(7, Math.floor(angle / Math.PI * 8))] += mag; energy += mag;
  }
  const normalized = hist.map(v => round(v / Math.max(1, energy)));
  const mean = lums.reduce((a, v) => a + v, 0) / Math.max(1, lums.length), contrast = Math.sqrt(lums.reduce((a, v) => a + (v - mean) ** 2, 0) / Math.max(1, lums.length));
  let bestLag = 0, best = -Infinity;
  const maxLag = Math.min(80, Math.floor(bbox.width / 2));
  for (let lag = 3; lag <= maxLag; lag++) {
    let sum = 0, n = 0;
    for (let y = bbox.y; y < bbox.y + bbox.height; y += 3) for (let x = bbox.x; x < bbox.x + bbox.width - lag; x += 3) {
      const a = indexOf(x, y, data.width), b = indexOf(x + lag, y, data.width); if (selected.has(a) && selected.has(b)) { sum += (data.gray[a] - mean) * (data.gray[b] - mean); n++; }
    }
    const score = n ? sum / n : -Infinity; if (score > best) { best = score; bestLag = lag; }
  }
  return { orientation: normalized, contrast: round(contrast, 3), repeatPeriod: bestLag ? round(bestLag / bbox.width) : null };
}

export function connectedComponents(mask: Uint8Array, width: number, height: number) {
  const seen = new Uint8Array(mask.length), components: { indexes: number[]; bbox: Box; centroid: Point }[] = [], queue: number[] = [];
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || seen[start]) continue;
    const indexes: number[] = []; queue.push(start); seen[start] = 1;
    while (queue.length) {
      const i = queue.pop()!, x = i % width, y = Math.floor(i / width); indexes.push(i);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy; if ((dx || dy) && nx >= 0 && nx < width && ny >= 0 && ny < height) { const n = indexOf(nx, ny, width); if (mask[n] && !seen[n]) { seen[n] = 1; queue.push(n); } }
      }
    }
    const xs = indexes.map(i => i % width), ys = indexes.map(i => Math.floor(i / width));
    const xmin=xs.reduce((a,v)=>Math.min(a,v),width),xmax=xs.reduce((a,v)=>Math.max(a,v),0),ymin=ys.reduce((a,v)=>Math.min(a,v),height),ymax=ys.reduce((a,v)=>Math.max(a,v),0);
    components.push({ indexes, bbox: box(xmin, ymin, xmax-xmin+1, ymax-ymin+1), centroid: { x: xs.reduce((a, v) => a + v, 0) / xs.length, y: ys.reduce((a, v) => a + v, 0) / ys.length } });
  }
  return components;
}

export function featureEmbedding(data: PixelData, indexes: number[], bbox: Box): number[] {
  const color = Array(24).fill(0), spatial = Array(32).fill(0), counts = Array(16).fill(0), tex = texture(data, indexes, bbox);
  for (const i of indexes) {
    const [l, a, b] = labAt(data, i), bins = [Math.floor(clamp(l / 100) * 7.999), Math.floor(clamp((a + 128) / 256) * 7.999), Math.floor(clamp((b + 128) / 256) * 7.999)];
    bins.forEach((bin, c) => color[c * 8 + bin]++);
    const x = i % data.width, y = Math.floor(i / data.width), sx = Math.min(3, Math.floor((x - bbox.x) / Math.max(1, bbox.width) * 4)), sy = Math.min(3, Math.floor((y - bbox.y) / Math.max(1, bbox.height) * 4)), s = sy * 4 + sx;
    spatial[s * 2] += l / 100; spatial[s * 2 + 1] += Math.hypot(a, b) / 180; counts[s]++;
  }
  color.forEach((_, i) => color[i] /= Math.max(1, indexes.length));
  counts.forEach((count, i) => { spatial[i * 2] /= Math.max(1, count); spatial[i * 2 + 1] /= Math.max(1, count); });
  const raw = [...color, ...tex.orientation, ...spatial], norm = Math.hypot(...raw) || 1;
  return raw.map(v => round(v / norm, 7));
}

function indexesIn(mask: Uint8Array, bbox?: Box) {
  const result: number[] = [];
  if (!bbox) { for (let i = 0; i < mask.length; i++) if (mask[i]) result.push(i); return result; }
  const width = Math.sqrt(mask.length * (bbox.width / bbox.height)); // unused safety; callers use clipped masks
  void width;
  return result;
}

function componentMask(source: Uint8Array, imageWidth: number, imageHeight: number, bbox: Box) {
  const result = new Uint8Array(source.length);
  for (let y = Math.max(0, bbox.y); y < Math.min(imageHeight, bbox.y + bbox.height); y++) for (let x = Math.max(0, bbox.x); x < Math.min(imageWidth, bbox.x + bbox.width); x++) { const i = indexOf(x, y, imageWidth); if (source[i]) result[i] = 1; }
  return result;
}

function boxIoU(a: Box, b: Box) {
  const x1 = Math.max(a.x, b.x), y1 = Math.max(a.y, b.y), x2 = Math.min(a.x + a.width, b.x + b.width), y2 = Math.min(a.y + a.height, b.y + b.height);
  const intersection = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  const union = a.width * a.height + b.width * b.height - intersection;
  return union ? intersection / union : 0;
}
function clusterMotifs(boxes: Box[], garmentWidth: number) {
  const parent = boxes.map((_, index) => index);
  const find = (index: number): number => parent[index] === index ? index : (parent[index] = find(parent[index]));
  boxes.forEach((boxA, i) => boxes.forEach((boxB, j) => {
    if (j <= i) return;
    const centerDistance = Math.hypot(boxA.x + boxA.width / 2 - (boxB.x + boxB.width / 2), boxA.y + boxA.height / 2 - (boxB.y + boxB.height / 2));
    const areaRatio = (boxA.width * boxA.height) / Math.max(1, boxB.width * boxB.height);
    if (centerDistance < garmentWidth * .12 && areaRatio > .5 && areaRatio < 2) parent[find(j)] = find(i);
  }));
  const grouped = new Map<number, number[]>();
  boxes.forEach((_, index) => { const root = find(index); grouped.set(root, [...(grouped.get(root) || []), index]); });
  return Array.from(grouped.values());
}
function nearestNeighbor(centroids: Point[], scale: number) {
  return centroids.map((point, i) => Math.min(...centroids.filter((_, j) => j !== i).map(other => Math.hypot(point.x - other.x, point.y - other.y) / scale))).filter(Number.isFinite);
}

/** Retained only for reproducible legacy comparisons. Never used for new uploads. */
export async function decomposeLegacyImage(buffer: Buffer, input: { name: string; mime: string; sourceUrl?: string; runId?: string }): Promise<Decomposition> {
  const started = new Date(), runId = input.runId || randomUUID(), sha256 = createHash("sha256").update(buffer).digest("hex");
  const { pixels, metadata, scale } = await pixelsFrom(buffer), originalWidth = metadata.autoOrient?.width || metadata.width!, originalHeight = metadata.autoOrient?.height || metadata.height!, toOriginal = 1 / scale;
  const quality = observedQuality(pixels), segmentation = foregroundMask(pixels), garmentBox = boundsFromMask(segmentation.mask, pixels.width, pixels.height);
  const reviewRequired: string[] = ["Garment mask and component labels require human review before training use.", "Color is estimated under unknown illumination; it is not physically calibrated."];
  const regions: Region[] = [], observations: Observation[] = [], embeddings: Embedding[] = [], relationships: SpatialRelationship[] = [], landmarks: Landmark[] = [];
  const createdAt = started.toISOString();
  const observation = (subjectId: string, attributeId: string, valueType: Observation["valueType"], value: unknown, method: string, confidence: number | null, uncertainty: number | null, observability: Observation["observability"] = "observed", coordinateSpace: Observation["coordinateSpace"] = null): Observation => ({ id: randomUUID(), subjectType: subjectId === `image:${sha256.slice(0, 12)}` ? "image" : "region", subjectId, attributeId, attributeVersion: 1, valueType, value, unit: ATTRIBUTE_DEFINITIONS.find(a => a.id === attributeId)?.unit || null, coordinateSpace, sourceImageId: `image:${sha256.slice(0, 12)}`, sourceRegionId: subjectId.startsWith("region:") ? subjectId : null, method, model: method.includes("heuristic") ? HEURISTIC_MODEL : CV_MODEL, pipelineRunId: runId, observability, confidence, uncertainty, verification: confidence !== null && confidence >= .8 ? "automated" : "needs_review", createdAt });
  const imageId = `image:${sha256.slice(0, 12)}`;
  observations.push(observation(imageId, "vision.quality.blur_variance", "scalar", quality.blurLaplacianVariance, "discrete_luminance_laplacian", .98, .02));

  if (garmentBox) {
    const gbOriginal = box(garmentBox.x * toOriginal, garmentBox.y * toOriginal, garmentBox.width * toOriginal, garmentBox.height * toOriginal), garmentId = `region:garment:${sha256.slice(0, 8)}`;
    regions.push({ id: garmentId, parentId: null, kind: "garment", label: "visible garment candidate", semanticStatus: "heuristic", bboxOriginal: gbOriginal, bboxNormalized: normalizeBox(gbOriginal, originalWidth, originalHeight), polygonOriginal: polygonFor(gbOriginal), mask: { encoding: "row_runs", width: originalWidth, height: originalHeight, runs: rowRunMask(segmentation.mask, pixels.width, pixels.height, scale) }, visibility: "partially_occluded", confidence: segmentation.confidence, model: HEURISTIC_MODEL });
    const garmentIndexes = Array.from(segmentation.mask, (v, i) => v ? i : -1).filter(i => i >= 0), observed = labDistribution(pixels, garmentIndexes), rgbMeans = [0, 1, 2].map(c => garmentIndexes.reduce((sum, i) => sum + pixels.rgb[i * 3 + c], 0) / garmentIndexes.length), grey = rgbMeans.reduce((a, v) => a + v, 0) / 3, gains = rgbMeans.map(v => round(clamp(grey / Math.max(1, v), .5, 2), 4));
    const correctedLab = new Float32Array(pixels.lab.length); for (let i = 0; i < pixels.width * pixels.height; i++) { const c = srgbToLab(clamp(pixels.rgb[i * 3] * gains[0], 0, 255), clamp(pixels.rgb[i * 3 + 1] * gains[1], 0, 255), clamp(pixels.rgb[i * 3 + 2] * gains[2], 0, 255)); correctedLab.set(c, i * 3); }
    const standardized = labDistribution({ ...pixels, lab: correctedLab }, garmentIndexes), garmentTexture = texture(pixels, garmentIndexes, garmentBox);
    observations.push(observation(garmentId, "vision.color.observed_lab_distribution", "distribution", observed, "masked_CIELAB_D65", .92, .08));
    observations.push(observation(garmentId, "vision.color.white_balance_gains", "vector", gains, "gray_world_estimate", .45, .55, "estimated"));
    observations.push(observation(garmentId, "vision.color.standardized_lab_distribution", "distribution", standardized, "gray_world_then_CIELAB_D65", .45, .55, "estimated"));
    observations.push(observation(garmentId, "vision.geometry.width_height_ratio", "scalar", round(garmentBox.width / garmentBox.height), "mask_bbox", segmentation.confidence, .12, "observed", "normalized_image"));
    observations.push(observation(garmentId, "vision.geometry.area_ratio", "scalar", round(garmentIndexes.length / (pixels.width * pixels.height)), "mask_pixel_count", segmentation.confidence, .12, "observed", "normalized_image"));
    observations.push(observation(garmentId, "vision.texture.gradient_orientation", "histogram", garmentTexture.orientation, "sobel_orientation_histogram", .9, .1));
    observations.push(observation(garmentId, "vision.texture.local_contrast", "scalar", garmentTexture.contrast, "luminance_standard_deviation", .94, .06));
    observations.push(observation(garmentId, "vision.texture.repeat_period", "scalar", garmentTexture.repeatPeriod, "horizontal_autocorrelation", garmentTexture.repeatPeriod ? .55 : null, .45, garmentTexture.repeatPeriod ? "estimated" : "unknown"));

    const addRegion = (key: string, label: string, b: Box, confidence: number, parentId = garmentId, kind: Region["kind"] = "component") => {
      const clipped = componentMask(segmentation.mask, pixels.width, pixels.height, b), measured = boundsFromMask(clipped, pixels.width, pixels.height); if (!measured) return null;
      const original = box(measured.x * toOriginal, measured.y * toOriginal, measured.width * toOriginal, measured.height * toOriginal), id = `region:${key}:${sha256.slice(0, 8)}`;
      regions.push({ id, parentId, kind, label, semanticStatus: "heuristic", bboxOriginal: original, bboxNormalized: normalizeBox(original, originalWidth, originalHeight), polygonOriginal: polygonFor(original), mask: null, visibility: "partially_occluded", confidence, model: HEURISTIC_MODEL });
      relationships.push({ id: randomUUID(), sourceRegionId: parentId, targetRegionId: id, type: "CONTAINS", properties: {}, confidence, method: "region_hierarchy" }, { id: randomUUID(), sourceRegionId: id, targetRegionId: parentId, type: "PART_OF", properties: {}, confidence, method: "region_hierarchy" });
      observations.push(observation(id, "vision.semantic.component_class", "categorical", label, "garment_relative_layout_heuristic", confidence, 1 - confidence, "estimated", "garment_relative"));
      const inds = Array.from(clipped, (v, i) => v ? i : -1).filter(i => i >= 0); if (inds.length) embeddings.push({ id: randomUUID(), subjectType: "region", subjectId: id, level: "component", modelId: "threadflo.explicit-visual-64", modelVersion: "1.0.0", dimension: 64, preprocessing: { color: "CIELAB-D65", texture: "Sobel", spatialGrid: "4x4" }, normalization: "l2", vector: featureEmbedding(pixels, inds, measured), sourceBox: original });
      return id;
    };
    const g = garmentBox;
    const bodyId = addRegion("body", "front body candidate", box(g.x + g.width * .19, g.y, g.width * .62, g.height), .57);
    const leftSleeve = addRegion("left-sleeve", "left sleeve candidate", box(g.x, g.y + g.height * .05, g.width * .30, g.height * .64), .52);
    const rightSleeve = addRegion("right-sleeve", "right sleeve candidate", box(g.x + g.width * .70, g.y + g.height * .05, g.width * .30, g.height * .64), .52);
    addRegion("collar", "collar / neckline candidate", box(g.x + g.width * .39, g.y, g.width * .22, g.height * .17), .42, bodyId || garmentId);
    addRegion("placket", "front opening / placket candidate", box(g.x + g.width * .46, g.y + g.height * .05, g.width * .08, g.height * .35), .38, bodyId || garmentId);
    addRegion("left-cuff", "left lower-sleeve decorative candidate", box(g.x, g.y + g.height * .43, g.width * .31, g.height * .25), .45, leftSleeve || garmentId);
    addRegion("right-cuff", "right lower-sleeve decorative candidate", box(g.x + g.width * .69, g.y + g.height * .43, g.width * .31, g.height * .25), .45, rightSleeve || garmentId);
    const hemId = addRegion("hem", "lower decorative area", box(g.x + g.width * .12, g.y + g.height * .69, g.width * .76, g.height * .31), .61, bodyId || garmentId, "decorative_region");

    const decorMask = new Uint8Array(segmentation.mask.length);
    for (const i of garmentIndexes) { const c = labAt(pixels, i); if (distance(c, segmentation.baseLab) > 20 && c[0] > 28) decorMask[i] = 1; }
    const comps = connectedComponents(decorMask, pixels.width, pixels.height), garmentArea = garmentIndexes.length;
    const motifs = comps.filter(c => c.indexes.length >= Math.max(5, garmentArea * .00005) && c.indexes.length <= garmentArea * .018 && c.bbox.width <= g.width * .28 && c.bbox.height <= g.height * .25).sort((a, b) => b.indexes.length - a.indexes.length).slice(0, 120);
    const motifBoxes = motifs.map(component => ({ component, original: box(component.bbox.x * toOriginal, component.bbox.y * toOriginal, component.bbox.width * toOriginal, component.bbox.height * toOriginal) }));
    const kept: typeof motifBoxes = [];
    const suppressed = new Set<number>();
    motifBoxes.forEach((candidate, index) => {
      if (kept.some(other => boxIoU(candidate.original, other.original) > .5)) suppressed.add(index);
      else kept.push(candidate);
    });
    const groups = clusterMotifs(kept.map(item => item.original), g.width * toOriginal);
    const representative = new Set(groups.map(group => group[0]));
    motifBoxes.forEach(({ component, original }, index) => {
      const id = `region:motif:${index + 1}:${sha256.slice(0, 8)}`;
      const mean = component.indexes.reduce((sum, pixel) => { const lab = labAt(pixels, pixel); return [sum[0] + lab[0], sum[1] + lab[1], sum[2] + lab[2]] as Lab; }, [0, 0, 0] as Lab).map(value => value / component.indexes.length) as Lab;
      const contrast = distance(mean, segmentation.baseLab);
      const fill = component.indexes.length / Math.max(1, component.bbox.width * component.bbox.height);
      const confidence = round(clamp(.3 + Math.min(.4, contrast / 100) + Math.min(.16, fill * .2), .3, .86), 2);
      const keptIndex = kept.indexOf(motifBoxes[index]);
      const group = keptIndex < 0 ? null : groups.findIndex(members => members.includes(keptIndex));
      const local = featureEmbedding(pixels, component.indexes, component.bbox);
      regions.push({ id, parentId: garmentId, kind: "motif", label: group === null ? null : `motif group ${group + 1}`, semanticStatus: "unclassified", bboxOriginal: original, bboxNormalized: normalizeBox(original, originalWidth, originalHeight), polygonOriginal: polygonFor(original), mask: null, visibility: "visible", confidence, model: { ...CV_MODEL, parameters: { ...CV_MODEL.parameters, detection: "raw", suppressed: suppressed.has(index) ? "overlapping_fragment" : null, group, representative: representative.has(keptIndex) } } });
      embeddings.push({ id: randomUUID(), subjectType: "region", subjectId: id, level: "motif", modelId: "threadflo.explicit-visual-64", modelVersion: "1.0.0", dimension: 64, preprocessing: { color: "CIELAB-D65", texture: "Sobel", spatialGrid: "4x4" }, normalization: "l2", vector: local, sourceBox: original });
      relationships.push({ id: randomUUID(), sourceRegionId: garmentId, targetRegionId: id, type: "CONTAINS", properties: {}, confidence, method: "decorative_color_connected_component" });
    });
    observations.push(observation(garmentId, "vision.pattern.motif_count", "scalar", { raw: motifs.length, overlappingFragments: suppressed.size, groups: groups.length }, "decorative_component_grouping", .55, .35));
    const spacing = nearestNeighbor(motifs.map(m => m.centroid), g.width);
    observations.push(observation(garmentId, "vision.pattern.raw_motif_candidates", "scalar", motifs.length, "decorative_color_connected_components", .55, .35));
    observations.push(observation(garmentId, "vision.pattern.nearest_neighbor_spacing", "distribution", { count: spacing.length, mean: round(spacing.reduce((a, v) => a + v, 0) / Math.max(1, spacing.length)), p10: round(quantile(spacing, .1)), p50: round(quantile(spacing, .5)), p90: round(quantile(spacing, .9)), variance: round(spacing.reduce((a, v) => a + (v - (spacing.reduce((x, y) => x + y, 0) / Math.max(1, spacing.length))) ** 2, 0) / Math.max(1, spacing.length)) }, "motif_centroid_nearest_neighbor", .64, .25, spacing.length ? "observed" : "unknown", "garment_relative"));
    observations.push(observation(garmentId, "vision.pattern.coverage_ratio", "scalar", round(decorMask.reduce((a, v) => a + v, 0) / garmentArea), "color_distance_from_base_cluster", .58, .3));

    const rowDensity: number[] = [];
    for (let y = g.y + Math.floor(g.height * .58); y < g.y + g.height; y++) { let count = 0, total = 0; for (let x = g.x; x < g.x + g.width; x++) { const i = indexOf(x, y, pixels.width); if (segmentation.mask[i]) { total++; if (decorMask[i]) count++; } } rowDensity.push(total ? count / total : 0); }
    const threshold = Math.max(.22, quantile(rowDensity, .62)), bands: [number, number][] = []; let start = -1;
    rowDensity.forEach((density, offset) => { if (density >= threshold && start < 0) start = offset; if ((density < threshold || offset === rowDensity.length - 1) && start >= 0) { const end = density < threshold ? offset - 1 : offset; if (end - start >= 2) bands.push([start, end]); start = -1; } });
    bands.slice(0, 8).forEach(([from, to], index) => {
      const y = g.y + Math.floor(g.height * .58) + from, b = box(g.x, y, g.width, to - from + 1), id = addRegion(`border-band-${index + 1}`, `border band ${index + 1}`, b, .6, hemId || garmentId, "border_band");
      if (id) observations.push(observation(id, "vision.geometry.area_ratio", "scalar", round((to - from + 1) / g.height), "horizontal_decorative_density_band", .6, .25, "observed", "garment_relative"));
    });
    embeddings.push({ id: randomUUID(), subjectType: "region", subjectId: garmentId, level: "whole", modelId: "threadflo.explicit-visual-64", modelVersion: "1.0.0", dimension: 64, preprocessing: { color: "CIELAB-D65", texture: "Sobel", spatialGrid: "4x4" }, normalization: "l2", vector: featureEmbedding(pixels, garmentIndexes, garmentBox), sourceBox: gbOriginal });

    const lp = { x: gbOriginal.x, y: gbOriginal.y + gbOriginal.height * .13 }, rp = { x: gbOriginal.x + gbOriginal.width, y: gbOriginal.y + gbOriginal.height * .13 }, hemLeft = { x: gbOriginal.x + gbOriginal.width * .12, y: gbOriginal.y + gbOriginal.height }, hemRight = { x: gbOriginal.x + gbOriginal.width * .88, y: gbOriginal.y + gbOriginal.height };
    ([["shoulder-left", lp], ["shoulder-right", rp], ["hem-left", hemLeft], ["hem-right", hemRight]] as [string, Point][]).forEach(([label, point]) => landmarks.push({ id: randomUUID(), regionId: garmentId, label, pointOriginal: { x: round(point.x, 2), y: round(point.y, 2) }, pointNormalized: { x: round(point.x / originalWidth), y: round(point.y / originalHeight) }, confidence: .35, model: HEURISTIC_MODEL }));
    if (leftSleeve && rightSleeve) relationships.push({ id: randomUUID(), sourceRegionId: leftSleeve, targetRegionId: rightSleeve, type: "APPROXIMATELY_SYMMETRIC_TO", properties: { relativeAngleDegrees: 0 }, confidence: .38, method: "garment_relative_layout_heuristic" });
  } else reviewRequired.push("No stable garment candidate was found.");

  const completed = new Date().toISOString(), stages: PipelineStage[] = ["ingestion", "quality", "segmentation", "geometry", "color_texture", "explicit_embeddings", "relationship_graph"].map(id => ({ id, status: regions.length ? (id === "segmentation" || id === "geometry" ? "needs_review" as const : "ready" as const) : "failed" as const, startedAt: createdAt, completedAt: completed, error: regions.length ? null : "No garment candidate" }));
  stages.push({ id: "pretrained_segmentation", status: "queued", startedAt: null, completedAt: null, error: null }, { id: "learned_embeddings", status: "queued", startedAt: null, completedAt: null, error: null });
  return {
    schemaVersion: "visual-decomposition-v1",
    pipelineRun: { id: runId, version: PIPELINE_VERSION, createdAt, inputSha256: sha256, status: reviewRequired.length ? "needs_review" : "ready", stages },
    image: { id: imageId, name: input.name, mime: input.mime, sha256, width: originalWidth, height: originalHeight, channels: metadata.channels || 3, colorProfile: metadata.space || null, exif: metadata.orientation ? { orientation: metadata.orientation } : {}, sourceUrl: input.sourceUrl },
    quality,
    transforms: [{ id: randomUUID(), operation: "auto-orient-flatten-resize-srgb", inputImageId: imageId, outputWidth: pixels.width, outputHeight: pixels.height, scaleX: scale, scaleY: scale, parameters: { alphaBackground: "#ffffff", colorSpace: "sRGB", maxDimension: 420 } }],
    capabilities: [
      { id: "quality", label: "Image quality", state: "implemented", detail: "Measured from input pixels." },
      { id: "segmentation", label: "Garment segmentation", state: "experimental", detail: "Classical color and border separation; human review required." },
      { id: "component_semantics", label: "Component identification", state: "experimental", detail: "Garment-relative layout heuristics; labels are not model-grounded." },
      { id: "color", label: "Observed and standardized color", state: "implemented", detail: "Observed CIELAB plus uncertain gray-world estimate." },
      { id: "motifs", label: "Motif candidates", state: "experimental", detail: "Raw contrast components are preserved. Overlapping fragments are marked, and nearby repeats are grouped. A shared 64% score is not used." },
      { id: "explicit_embedding", label: "Explicit visual descriptors", state: "implemented", detail: "64-dimensional Lab, gradient and spatial descriptor." },
      { id: "pretrained_segmentation", label: "SAM / garment parser", state: "pending", detail: "Not checked yet. The worker will report the actual model outcome." },
      { id: "learned_embedding", label: "DINO embedding", state: "pending", detail: "Not checked yet. Explicit descriptors are already available separately." },
      { id: "physical_color", label: "Physically calibrated color", state: "insufficient_input", detail: "No known calibration card or reference illuminant is visible." },
    ],
    attributeDefinitions: ATTRIBUTE_DEFINITIONS,
    regions, landmarks, observations, embeddings, relationships,
    summary: { garmentRegionId: regions.find(r => r.kind === "garment")?.id || null, motifCount: regions.filter(r => r.kind === "motif").length, borderBandCount: regions.filter(r => r.kind === "border_band").length, reviewRequired },
  };
}

export function cosineSimilarity(a: number[], b: number[]) {
  if (a.length !== b.length || !a.length) throw new Error("Embedding dimensions must match");
  return a.reduce((sum, value, i) => sum + value * b[i], 0) / ((Math.hypot(...a) || 1) * (Math.hypot(...b) || 1));
}

export {decomposeImage} from './surface-engine';

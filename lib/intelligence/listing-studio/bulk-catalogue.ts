/**
 * Bulk photos to catalogue grouping. Staff drop a folder of shoot photos; this proposes which photos show the same
 * product and, inside each product, which show the same colourway. It never merges into existing products and never
 * creates a record: each group becomes a draft `ProductInput` skeleton with `evidenceGap: "not_captured"` that the
 * normal studio flow abstains on until staff attach reviewed facts.
 *
 * Visual similarity uses the repo's learned embedding when every photo has one from the same model
 * (`Embedding` in lib/visual-decomposition/contracts.ts; DINOv2 ViT-S/14, 384-D, L2-normalised), otherwise a
 * built-in offline descriptor: a 64-bit dHash for structure and a 4×4×4 colour histogram for colourway.
 * File-name and capture-time adjacency are weak signals: they only nudge pairs that already look alike.
 * File names are untrusted text, used only for adjacency, and never copied into output.
 */
import { createHash } from "node:crypto";
import sharp from "sharp";
import type { Embedding } from "@/lib/visual-decomposition/contracts";
import type { ProductInput } from "./types";

/** The parts of the repo's Embedding record grouping needs. */
export type PhotoEmbedding = Pick<
  Embedding,
  "modelId" | "modelVersion" | "dimension" | "normalization" | "vector"
>;
export type PhotoDescriptor = {
  /** 64-bit difference hash, 16 hex chars, from a 9×8 greyscale copy. */
  dHash: string;
  /** 64-bin (4×4×4) RGB histogram over non-border pixels, sums to 1. */
  histogram: number[];
};
export type BulkPhoto = {
  id: string;
  fileName?: string | null;
  /** EXIF DateTimeOriginal as an ISO string, when the camera wrote one. */
  takenAt?: string | null;
  embedding?: PhotoEmbedding | null;
  descriptor?: PhotoDescriptor | null;
};

/** This agent's choice, not calibrated on real data. */
export const BULK_THRESHOLDS = {
  maxPhotos: 500,
  /** Same product at or above this similarity (cosine, or 1 − Hamming/64 for dHash). */
  productLink: { embedding: 0.86, dhash: 0.84 },
  /** Between this and the link line a pair goes to review instead of merging. */
  productReview: { embedding: 0.78, dhash: 0.72 },
  /** Histogram intersection: same colourway at or above, review between review and link. */
  colourLink: 0.72,
  colourReview: 0.55,
  /** Weak-signal bonuses, only applied to pairs at or above the review line. */
  sameStemBonus: 0.03,
  nearSequenceBonus: 0.02,
  nearSequenceGap: 3,
  nearTimeBonus: 0.03,
  nearTimeSeconds: 120,
  /** All weak signals together add at most this. */
  maxWeakBonus: 0.05,
};
export type BulkThresholds = typeof BULK_THRESHOLDS;

export type CatalogueGroup = {
  fingerprint: string;
  photoIds: string[];
  confidence: "high" | "medium";
  meanSimilarity: number;
  minSimilarity: number;
  colourways: {
    fingerprint: string;
    photoIds: string[];
    confidence: "high" | "medium" | "unsplit";
  }[];
  draft: ProductInput;
};
export type AmbiguousPair = {
  a: string;
  b: string;
  level: "product" | "colourway";
  similarity: number;
  signals: string[];
};
export type BulkCatalogueResult = {
  schema: "threadflo.listing-studio.bulk-catalogue.v1";
  fingerprint: string;
  revision: string;
  status: "proposed" | "abstained";
  method: "embedding" | "descriptor" | null;
  groups: CatalogueGroup[];
  singletons: { photoId: string; reason: string; draft: ProductInput | null }[];
  ambiguousPairs: AmbiguousPair[];
  mergesIntoExisting: false;
  caveats: string[];
  authorizedActions: [];
};

const sha = (v: unknown) =>
  createHash("sha256").update(JSON.stringify(v)).digest("hex");
const r3 = (v: number) => Math.round(v * 1000) / 1000;

export function cosine(a: number[], b: number[]) {
  let d = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    d += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? d / Math.sqrt(na * nb) : 0;
}
export function dHashSimilarity(a: string, b: string) {
  let bits = 0;
  for (let i = 0; i < 16; i++) {
    let x = parseInt(a[i], 16) ^ parseInt(b[i], 16);
    while (x) {
      bits += x & 1;
      x >>= 1;
    }
  }
  return 1 - bits / 64;
}
export const histogramIntersection = (a: number[], b: number[]) =>
  a.reduce((s, v, i) => s + Math.min(v, b[i] ?? 0), 0);

/** Offline descriptor of one photo with Sharp. Same bytes give the same descriptor. */
export async function describePhoto(bytes: Buffer): Promise<PhotoDescriptor> {
  const base = sharp(bytes, { limitInputPixels: 40_000_000, failOn: "error" })
    .rotate()
    .removeAlpha()
    .toColourspace("srgb");
  const tiny = await base
    .clone()
    .greyscale()
    .resize(9, 8, { fit: "fill", kernel: "cubic" })
    .raw()
    .toBuffer();
  let hex = "";
  for (let y = 0; y < 8; y++) {
    let nibble = 0;
    for (let x = 0; x < 8; x++) {
      const bit = tiny[y * 9 + x] > tiny[y * 9 + x + 1] ? 1 : 0;
      nibble = (nibble << 1) | bit;
      if (x % 4 === 3) {
        hex += nibble.toString(16);
        nibble = 0;
      }
    }
  }
  const S = 64;
  const px = await base.clone().resize(S, S, { fit: "fill" }).raw().toBuffer();
  const hist = new Array(64).fill(0);
  const band = 6;
  // Background colour = border mean; pixels close to it are skipped so the histogram describes the product.
  const bg = [0, 0, 0];
  let bn = 0;
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++)
      if (x < band || y < band || x >= S - band || y >= S - band) {
        for (let c = 0; c < 3; c++) bg[c] += px[(y * S + x) * 3 + c];
        bn++;
      }
  for (let c = 0; c < 3; c++) bg[c] /= bn;
  let n = 0;
  for (let y = band; y < S - band; y++)
    for (let x = band; x < S - band; x++) {
      const i = (y * S + x) * 3;
      if (Math.hypot(px[i] - bg[0], px[i + 1] - bg[1], px[i + 2] - bg[2]) < 30)
        continue;
      hist[(px[i] >> 6) * 16 + (px[i + 1] >> 6) * 4 + (px[i + 2] >> 6)]++;
      n++;
    }
  return {
    dHash: hex,
    histogram: hist.map((v) => (n ? Math.round((v / n) * 1e4) / 1e4 : 0)),
  };
}

/** File-name stem (letters before the trailing number) and trailing number. Untrusted text: compared, never echoed. */
function nameParts(name: string | null | undefined) {
  const base = (name ?? "")
    .replace(/^.*[\\/]/, "")
    .replace(/\.[a-z0-9]{2,5}$/i, "")
    .toLowerCase()
    .slice(0, 80);
  const m = /^(.*?)[\s_\-().]*(\d+)\D*$/.exec(base);
  return m
    ? { stem: m[1].replace(/[^a-z]+/g, ""), seq: Number(m[2].slice(-6)) }
    : { stem: base.replace(/[^a-z]+/g, ""), seq: null };
}

type Linkage = { sim: number[][]; signals: string[][][] };

function agglomerate(
  ids: number[],
  sim: (i: number, j: number) => number,
  link: number,
): number[][] {
  let clusters = ids.map((i) => [i]);
  for (;;) {
    let best = -1;
    let bi = -1;
    let bj = -1;
    for (let a = 0; a < clusters.length; a++)
      for (let b = a + 1; b < clusters.length; b++) {
        let s = 0;
        for (const i of clusters[a])
          for (const j of clusters[b]) s += sim(i, j);
        s /= clusters[a].length * clusters[b].length;
        // Ties resolve to the earliest pair (clusters are kept ordered by smallest member).
        if (s > best + 1e-12) {
          best = s;
          bi = a;
          bj = b;
        }
      }
    if (bi < 0 || best < link) break;
    const merged = [...clusters[bi], ...clusters[bj]].sort((x, y) => x - y);
    clusters = clusters.filter((_, k) => k !== bi && k !== bj);
    clusters.push(merged);
    clusters.sort((x, y) => x[0] - y[0]);
  }
  return clusters;
}

export function groupCatalogue(input: {
  photos: BulkPhoto[];
  thresholds?: Partial<BulkThresholds>;
}): BulkCatalogueResult {
  const T = { ...BULK_THRESHOLDS, ...input.thresholds };
  const caveats: string[] = [
    "Groups are proposals. Nothing is merged into existing products; staff confirm each group and colourway.",
  ];
  const photos = [...input.photos].sort((a, b) => a.id.localeCompare(b.id));
  const seen = new Set<string>();
  for (const p of photos) {
    if (seen.has(p.id)) throw new Error(`duplicate_photo_id:${p.id}`);
    seen.add(p.id);
  }
  const finish = (
    status: BulkCatalogueResult["status"],
    method: BulkCatalogueResult["method"],
    groups: CatalogueGroup[],
    singletons: BulkCatalogueResult["singletons"],
    ambiguousPairs: AmbiguousPair[],
  ): BulkCatalogueResult => {
    const body = {
      schema: "threadflo.listing-studio.bulk-catalogue.v1" as const,
      fingerprint: sha(["bulk", photos.map((p) => p.id)]).slice(0, 16),
      status,
      method,
      groups,
      singletons,
      ambiguousPairs,
      mergesIntoExisting: false as const,
      caveats,
      authorizedActions: [] as [],
    };
    return { ...body, revision: sha(body).slice(0, 16) };
  };
  if (photos.length > T.maxPhotos) {
    caveats.push(
      `batch_too_large: split into batches of at most ${T.maxPhotos} photos.`,
    );
    return finish("abstained", null, [], [], []);
  }

  const valid = (e: PhotoEmbedding | null | undefined) =>
    e &&
    e.normalization === "l2" &&
    e.vector.length === e.dimension &&
    e.vector.every(Number.isFinite) &&
    e.vector.some((v) => v !== 0);
  const first = photos[0]?.embedding;
  const sameModel =
    photos.length > 0 &&
    photos.every(
      (p) =>
        valid(p.embedding) &&
        p.embedding!.modelId === first?.modelId &&
        p.embedding!.modelVersion === first?.modelVersion &&
        p.embedding!.dimension === first?.dimension,
    );
  const method: "embedding" | "descriptor" = sameModel
    ? "embedding"
    : "descriptor";
  if (!sameModel && photos.some((p) => p.embedding))
    caveats.push(
      "embedding_fallback: not every photo has a valid embedding from one model, so the offline descriptor was used for all.",
    );
  const usable = photos
    .map((p, i) => ({ p, i }))
    .filter(({ p }) => method === "embedding" || p.descriptor);
  const singletons: BulkCatalogueResult["singletons"] = photos
    .filter((p) => method === "descriptor" && !p.descriptor)
    .map((p) => ({
      photoId: p.id,
      reason: "source_missing:no_descriptor",
      draft: null,
    }));

  const n = usable.length;
  const times = usable.map(({ p }) => {
    const t = p.takenAt ? Date.parse(p.takenAt) : NaN;
    return Number.isFinite(t) ? t : null;
  });
  if (usable.some(({ p }, k) => p.takenAt && times[k] === null))
    caveats.push("Some capture times could not be read and were ignored.");
  const names = usable.map(({ p }) => nameParts(p.fileName));
  const review =
    method === "embedding" ? T.productReview.embedding : T.productReview.dhash;
  const link =
    method === "embedding" ? T.productLink.embedding : T.productLink.dhash;
  const L: Linkage = { sim: [], signals: [] };
  for (let a = 0; a < n; a++) {
    L.sim.push(new Array(n).fill(1));
    L.signals.push(Array.from({ length: n }, () => []));
  }
  for (let a = 0; a < n; a++)
    for (let b = a + 1; b < n; b++) {
      const pa = usable[a].p;
      const pb = usable[b].p;
      const visual =
        method === "embedding"
          ? cosine(pa.embedding!.vector, pb.embedding!.vector)
          : dHashSimilarity(pa.descriptor!.dHash, pb.descriptor!.dHash);
      let s = visual;
      const sig: string[] = [method === "embedding" ? "embedding" : "dhash"];
      if (s >= review) {
        if (names[a].stem && names[a].stem === names[b].stem) {
          s += T.sameStemBonus;
          sig.push("same_file_stem");
        }
        if (
          names[a].seq !== null &&
          names[b].seq !== null &&
          Math.abs(names[a].seq! - names[b].seq!) <= T.nearSequenceGap
        ) {
          s += T.nearSequenceBonus;
          sig.push("near_file_sequence");
        }
        if (
          times[a] !== null &&
          times[b] !== null &&
          Math.abs(times[a]! - times[b]!) <= T.nearTimeSeconds * 1000
        ) {
          s += T.nearTimeBonus;
          sig.push("near_capture_time");
        }
      }
      s = Math.min(1, visual + Math.min(T.maxWeakBonus, s - visual));
      L.sim[a][b] = L.sim[b][a] = s;
      L.signals[a][b] = L.signals[b][a] = sig;
    }

  const clusters = agglomerate(
    usable.map((_, k) => k),
    (i, j) => L.sim[i][j],
    link,
  );
  const ambiguousPairs: AmbiguousPair[] = [];
  const clusterOf = new Map<number, number>();
  clusters.forEach((c, ci) => c.forEach((k) => clusterOf.set(k, ci)));
  for (let a = 0; a < n; a++)
    for (let b = a + 1; b < n; b++) {
      const s = L.sim[a][b];
      if (clusterOf.get(a) !== clusterOf.get(b) && s >= review)
        ambiguousPairs.push({
          a: usable[a].p.id,
          b: usable[b].p.id,
          level: "product",
          similarity: r3(s),
          signals: L.signals[a][b],
        });
    }

  const groups: CatalogueGroup[] = [];
  for (const c of clusters) {
    const ids = c.map((k) => usable[k].p.id);
    if (c.length === 1) {
      singletons.push({
        photoId: ids[0],
        reason: "no_similar_photo",
        draft: skeleton([[ids[0]]], ids),
      });
      continue;
    }
    const pairs: number[] = [];
    for (let x = 0; x < c.length; x++)
      for (let y = x + 1; y < c.length; y++) pairs.push(L.sim[c[x]][c[y]]);
    const minSim = Math.min(...pairs);
    const meanSim = pairs.reduce((s, v) => s + v, 0) / pairs.length;
    // Colourways: histogram intersection inside the product, when pixels were described.
    const hists = c.map((k) => usable[k].p.descriptor?.histogram ?? null);
    let colourways: CatalogueGroup["colourways"];
    if (hists.every(Boolean)) {
      const cs = (i: number, j: number) =>
        histogramIntersection(hists[i]!, hists[j]!);
      const sub = agglomerate(
        c.map((_, x) => x),
        cs,
        T.colourLink,
      );
      colourways = sub.map((s) => {
        let lo = 1;
        for (let x = 0; x < s.length; x++)
          for (let y = x + 1; y < s.length; y++)
            lo = Math.min(lo, cs(s[x], s[y]));
        const cIds = s.map((x) => ids[x]);
        return {
          fingerprint: sha(["colourway", cIds]).slice(0, 16),
          photoIds: cIds,
          confidence:
            s.length > 1 && lo >= T.colourLink + 0.08 ? "high" : "medium",
        };
      });
      const subOf = new Map<number, number>();
      sub.forEach((s, si) => s.forEach((x) => subOf.set(x, si)));
      for (let x = 0; x < c.length; x++)
        for (let y = x + 1; y < c.length; y++) {
          const s = cs(x, y);
          if (subOf.get(x) !== subOf.get(y) && s >= T.colourReview)
            ambiguousPairs.push({
              a: ids[x],
              b: ids[y],
              level: "colourway",
              similarity: r3(s),
              signals: ["colour_histogram"],
            });
        }
    } else {
      colourways = [
        {
          fingerprint: sha(["colourway", ids]).slice(0, 16),
          photoIds: ids,
          confidence: "unsplit",
        },
      ];
    }
    groups.push({
      fingerprint: sha(["group", ids]).slice(0, 16),
      photoIds: ids,
      confidence: minSim >= link + 0.05 ? "high" : "medium",
      meanSimilarity: r3(meanSim),
      minSimilarity: r3(minSim),
      colourways,
      draft: skeleton(
        colourways.map((cw) => cw.photoIds),
        ids,
      ),
    });
  }
  if (groups.some((g) => g.colourways.some((c) => c.confidence === "unsplit")))
    caveats.push(
      "colourway_split_needs_pixels: some groups had embeddings but no pixel descriptor, so colourways were not split.",
    );
  ambiguousPairs.sort(
    (x, y) =>
      y.similarity - x.similarity ||
      x.a.localeCompare(y.a) ||
      x.b.localeCompare(y.b),
  );
  singletons.sort((x, y) => x.photoId.localeCompare(y.photoId));
  return finish("proposed", method, groups, singletons, ambiguousPairs);
}

/** A draft ProductInput for the studio flow. No facts, no title, no category: staff supply them through review. */
function skeleton(colourways: string[][], ids: string[]): ProductInput {
  const key = sha(["draft", ids]).slice(0, 12);
  return {
    designId: `draft:${key}`,
    code: "",
    title: "",
    category: null,
    evidence: null,
    evidenceGap: "not_captured",
    photos: colourways.flatMap((cw, ci) =>
      cw.map((id) => ({
        id,
        roles: [],
        colourwayId: colourways.length > 1 ? `draft:${key}:cw${ci + 1}` : null,
        metrics: null,
      })),
    ),
    colourways: [],
    supplierDescription: null,
    ocrText: null,
  };
}

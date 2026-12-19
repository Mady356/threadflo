import { createHash } from "node:crypto";
import { binomialUncertainty } from "@/lib/vision/evaluation";
import { attributeApplicability, guardModelOutput, missingRequiredViews, type MetadataEvidence, type ModelAttributeOutput, type ViewEvidence, type VisualProtocol } from "./protocol";

export const CATEGORY_EVAL_SCHEMA = "threadflo.category-eval-manifest.v1" as const;
export const NOT_EVALUATED = "NOT_EVALUATED — no independently labelled, authorized merchant photographs" as const;

type Box = { x: number; y: number; width: number; height: number };
export type CategoryEvalItem = {
  id: string;
  productRef: string;
  scenario: string;
  images: (ViewEvidence & { authorizationId: string | null })[];
  metadata: MetadataEvidence[];
  /** Truth about the physical product. A key absent here is unknown, not false. */
  labels: { key: string; value: unknown; labelledBy: string[] }[];
  segmentation: { region: string; truth: Box; predicted: Box | null }[];
  /** For retrieval: the product a person judged to be the closest match, or null for a novel product. */
  expectedMatch: string | null;
};
export type CategoryEvalManifest = {
  schema: typeof CATEGORY_EVAL_SCHEMA;
  id: string;
  category: string;
  protocolId: string;
  protocolVersion: string;
  evidenceClass: "synthetic_fixture" | "authorized_real";
  items: CategoryEvalItem[];
  similarityPairs: { left: string; right: string; judgement: "same_product" | "similar" | "different"; judgedBy: string[] }[];
};
export type CategoryPrediction = { itemId: string; outputs: ModelAttributeOutput[]; ranked: string[]; latencyMs: number | null; computeSeconds: number | null };

export function manifestChecksum(m: CategoryEvalManifest) {
  return createHash("sha256").update(JSON.stringify(m)).digest("hex");
}

const iou = (a: Box, b: Box) => {
  const w = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const h = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  const inter = w * h;
  return inter / (a.width * a.height + b.width * b.height - inter);
};
const p95 = (xs: number[]) => xs.length ? xs.slice().sort((a, b) => a - b)[Math.ceil(xs.length * 0.95) - 1] : null;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function evaluateCategory(protocol: VisualProtocol, manifest: CategoryEvalManifest, predictions: CategoryPrediction[]) {
  if (manifest.protocolId !== protocol.protocolId || manifest.protocolVersion !== protocol.version) throw new Error("manifest_protocol_mismatch");
  const byItem = new Map(predictions.map(p => [p.itemId, p]));
  const perAttribute = Object.fromEntries(protocol.attributes.map(a => [a.key, { proposed: 0, correct: 0, abstained: 0, unlabelled: 0, rawUnsupported: 0, guardedUnsupported: 0, insufficientEvidence: 0, requiresMetadata: 0, metadataProvided: 0 }]));
  let reviewItems = 0;
  const ious: number[] = [];
  let segMissing = 0;
  const latencies: number[] = [];
  let compute = 0, computeMeasured = 0;
  const viewHits = Object.fromEntries(protocol.views.map(v => [v.id, 0]));
  let missingRequired = 0;
  let r1 = 0, r5 = 0, retrievalTotal = 0, novel = 0;

  for (const item of manifest.items) {
    const usable = item.images.filter(i => i.usable);
    for (const v of protocol.views) if (usable.some(i => i.view === v.id)) viewHits[v.id] += 1;
    if (missingRequiredViews(protocol, item.images).length) missingRequired += 1;
    const app = attributeApplicability(protocol, item.images, item.metadata);
    for (const a of app) {
      const s = perAttribute[a.key];
      if (a.standing === "insufficient_image_evidence") s.insufficientEvidence += 1;
      if (a.standing === "requires_metadata") s.requiresMetadata += 1;
      if (a.standing === "metadata_provided") s.metadataProvided += 1;
    }
    const pred = byItem.get(item.id);
    for (const s of item.segmentation) {
      if (!s.predicted) segMissing += 1;
      else ious.push(iou(s.truth, s.predicted));
    }
    if (!pred) continue;
    if (pred.latencyMs != null) latencies.push(pred.latencyMs);
    if (pred.computeSeconds != null) { compute += pred.computeSeconds; computeMeasured += 1; }
    for (const out of pred.outputs) {
      const s = perAttribute[out.key];
      if (!s) continue;
      const standing = app.find(a => a.key === out.key)?.standing;
      const supported = standing === "image_supported" || standing === "image_supported_unverified_view";
      if (!supported && out.value !== null) s.rawUnsupported += 1;
      const guarded = guardModelOutput(protocol, app, out);
      if (guarded.status === "abstained") { s.abstained += 1; continue; }
      if (!supported) s.guardedUnsupported += 1; // must stay zero
      s.proposed += 1;
      reviewItems += 1;
      const label = item.labels.find(l => l.key === out.key);
      if (!label) s.unlabelled += 1;
      else if (same(label.value, guarded.value)) s.correct += 1;
    }
    if (item.expectedMatch) {
      retrievalTotal += 1;
      if (pred.ranked[0] === item.expectedMatch) r1 += 1;
      if (pred.ranked.slice(0, 5).includes(item.expectedMatch)) r5 += 1;
    } else novel += 1;
  }

  const n = manifest.items.length;
  const synthetic = manifest.evidenceClass === "synthetic_fixture";
  return {
    schema: CATEGORY_EVAL_SCHEMA,
    manifestId: manifest.id,
    manifestSha256: manifestChecksum(manifest),
    protocol: `${protocol.protocolId}@${protocol.version}`,
    evidenceClass: manifest.evidenceClass,
    engineeringOnly: synthetic,
    realWorldAccuracy: synthetic ? NOT_EVALUATED : "see attributes; intervals are descriptive",
    imageCoverage: { items: n, missingRequiredViews: binomialUncertainty(missingRequired, n), byView: Object.fromEntries(Object.entries(viewHits).map(([v, c]) => [v, binomialUncertainty(c, n)])) },
    segmentation: { meanIoU: ious.length ? ious.reduce((a, b) => a + b, 0) / ious.length : null, atLeast50: binomialUncertainty(ious.filter(x => x >= 0.5).length, ious.length + segMissing), missingPredictions: segMissing },
    retrieval: { recallAt1: binomialUncertainty(r1, retrievalTotal), recallAt5: binomialUncertainty(r5, retrievalTotal), novelQueries: novel },
    attributes: Object.fromEntries(Object.entries(perAttribute).map(([k, s]) => [k, { ...s, accuracyOnAnswered: binomialUncertainty(s.correct, s.proposed - s.unlabelled), abstentionRate: binomialUncertainty(s.abstained, s.proposed + s.abstained), missingEvidenceRate: binomialUncertainty(s.insufficientEvidence, n) }])),
    falsePositives: {
      /** Values a model emitted for attributes the photographs could not show. */
      rawUnsupportedAnswers: Object.values(perAttribute).reduce((a, s) => a + s.rawUnsupported, 0),
      /** The same after guardModelOutput. Anything above zero is a defect. */
      guardedUnsupportedAnswers: Object.values(perAttribute).reduce((a, s) => a + s.guardedUnsupported, 0),
      wrongProposals: Object.values(perAttribute).reduce((a, s) => a + (s.proposed - s.unlabelled - s.correct), 0),
    },
    latency: { p95Ms: p95(latencies), measured: latencies.length, source: synthetic ? "fixture" as const : "worker" as const },
    cost: { computeSeconds: computeMeasured ? compute : null, measured: computeMeasured, note: "CPU seconds per item from the worker; no GPU, no paid inference" },
    reviewBurden: { proposalsNeedingReview: reviewItems, perProduct: n ? reviewItems / n : null },
  };
}

/** Planning floors, not validated sample sizes. Meeting them makes an evaluation possible; it approves nothing. */
export const REAL_WORLD_FLOOR = { products: 100, images: 300, labellersPerAttribute: 2, positivesPerAttributeValue: 30, similarityPairs: 200, judgesPerPair: 2 } as const;

export function realWorldReadiness(protocol: VisualProtocol, m: CategoryEvalManifest) {
  const gaps: string[] = [];
  const images = m.items.flatMap(i => i.images);
  if (m.evidenceClass !== "authorized_real") gaps.push("evidence_class: synthetic fixtures cannot measure real-world accuracy");
  if (new Set(m.items.map(i => i.productRef)).size < REAL_WORLD_FLOOR.products) gaps.push(`products: need ≥${REAL_WORLD_FLOOR.products} distinct authorized merchant products`);
  if (images.length < REAL_WORLD_FLOOR.images) gaps.push(`images: need ≥${REAL_WORLD_FLOOR.images} authorized photographs`);
  if (images.some(i => !i.authorizationId)) gaps.push("authorization: every photograph needs a Connect consent id");
  if (images.some(i => !i.viewVerified)) gaps.push("views: every view label needs a person's verification");
  if (m.items.some(i => i.labels.some(l => new Set(l.labelledBy).size < REAL_WORLD_FLOOR.labellersPerAttribute))) gaps.push("labels: two independent labellers per attribute");
  for (const a of protocol.attributes.filter(x => x.sources.includes("image") && Array.isArray(x.values))) {
    const counts = new Map<string, number>();
    for (const l of m.items.flatMap(i => i.labels).filter(l => l.key === a.key)) counts.set(String(l.value), (counts.get(String(l.value)) ?? 0) + 1);
    const thin = (a.values as readonly string[]).filter(v => (counts.get(v) ?? 0) < REAL_WORLD_FLOOR.positivesPerAttributeValue);
    if (thin.length) gaps.push(`${a.key}: <${REAL_WORLD_FLOOR.positivesPerAttributeValue} labelled examples for ${thin.length}/${(a.values as readonly string[]).length} values`);
  }
  if (m.similarityPairs.length < REAL_WORLD_FLOOR.similarityPairs) gaps.push(`similarity: need ≥${REAL_WORLD_FLOOR.similarityPairs} human-judged pairs`);
  if (m.similarityPairs.some(p => new Set(p.judgedBy).size < REAL_WORLD_FLOOR.judgesPerPair)) gaps.push("similarity: two judges per pair");
  return { ready: gaps.length === 0, gaps };
}

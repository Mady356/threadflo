import { canonical, digest, MULTI_LABEL_ATTRIBUTES, type Dataset } from './dataset';
import type { Box } from '@/lib/visual-decomposition/contracts';

type RegionPrediction = {
  labels: readonly string[] | null;
  status: 'answered' | 'abstained' | 'unsupported' | 'failed';
  exactSetConfidence: number | null;
  predictedBox: Box | null;
  latencyMs: number | null;
  peakMemoryBytes: number | null;
  costUsd: number | null;
  corrected: boolean | null;
};

export type PairedRegionReview = {
  exampleId: string;
  reviewedBox: Box;
  labelsExhaustive: boolean;
  baseline: RegionPrediction;
  candidate: RegionPrediction;
  combined: RegionPrediction;
  disagreement: boolean;
};

function validBox(box: Box | null): box is Box {
  return Boolean(box && [box.x, box.y, box.width, box.height].every(Number.isFinite) &&
    box.x >= 0 && box.y >= 0 && box.width > 0 && box.height > 0 &&
    box.x + box.width <= 1.000001 && box.y + box.height <= 1.000001);
}

function iou(a: Box, b: Box) {
  const intersection = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) *
    Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  return Math.min(1, intersection / (a.width * a.height + b.width * b.height - intersection));
}

const mean = (values: number[]) => values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
const rate = (n: number, total: number) => total ? n / total : null;
const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every(value => b.includes(value));

/** Scores a frozen, exhaustively reviewed holdout. A missing/failed response remains in the denominator. */
export function evaluateRegionLabels(dataset: Dataset<string[]>, attribute: string, paired: readonly PairedRegionReview[]) {
  if (!MULTI_LABEL_ATTRIBUTES.some(a => a === attribute) || dataset.checksum !== digest(dataset.examples)) {
    throw Error('Expected a frozen multi-label region dataset');
  }
  const assignments = new Map<string, string>();
  for (const row of dataset.examples) {
    for (const key of [`group:${row.group}`, `design:${row.businessId}:${row.designId}`,
      `product:${row.businessId}:${row.productId}`, `image:${row.imageHash}`]) {
      if (assignments.has(key) && assignments.get(key) !== row.split) throw Error('Holdout leakage');
      assignments.set(key, row.split);
    }
  }
  const holdout = dataset.examples.filter(row => row.attribute === attribute && row.split === 'holdout');
  if (!holdout.length) throw Error('No eligible holdout');
  const byId = new Map(paired.map(row => [row.exampleId, row]));
  if (byId.size !== paired.length || byId.size !== holdout.length) throw Error('Expected one paired prediction per holdout example');
  const rows = holdout.map(truth => {
    const row = byId.get(truth.id);
    if (!row?.labelsExhaustive || !validBox(row.reviewedBox) || !truth.visualLabel?.visualEvidenceRegionId) {
      throw Error('Holdout needs exhaustive human labels and reviewed localization');
    }
    return { truth, row };
  });
  const classes = [...new Set(dataset.examples.filter(r => r.attribute === attribute).flatMap(r => r.value))].sort();
  function score(sample: typeof rows, model: 'baseline' | 'candidate' | 'combined') {
    const labels = classes.map(label => ({ label, tp: 0, fp: 0, fn: 0, tn: 0 }));
    const boxes: number[] = [], brier: number[] = [], latency: number[] = [], memory: number[] = [], costs: number[] = [];
    let answered = 0, abstained = 0, failures = 0, unsupported = 0, exact = 0, corrections = 0, reviewed = 0;
    for (const { truth, row } of sample) {
      const p = row[model];
      if ((p.status === 'answered') !== (p.labels !== null)) throw Error('Status and labels disagree');
      const proposed = p.labels ?? [];
      if (new Set(proposed).size !== proposed.length ||
          proposed.some(label => canonical(attribute, label) !== label || !classes.includes(label))) {
        throw Error('Invalid predicted label set');
      }
      const correct = p.status === 'answered' && sameSet(proposed, truth.value);
      if (p.status === 'answered') answered++;
      if (p.status === 'abstained') abstained++;
      if (p.status === 'failed') failures++;
      if (p.status === 'unsupported') unsupported++;
      if (correct) exact++;
      if (p.exactSetConfidence !== null) {
        if (p.status !== 'answered' || !Number.isFinite(p.exactSetConfidence) || p.exactSetConfidence < 0 || p.exactSetConfidence > 1) {
          throw Error('Invalid calibration score');
        }
        brier.push((p.exactSetConfidence - Number(correct)) ** 2);
      }
      if (p.predictedBox) {
        if (!validBox(p.predictedBox)) throw Error('Invalid predicted box');
        boxes.push(iou(p.predictedBox, row.reviewedBox));
      }
      for (const [value, sink] of [[p.latencyMs, latency], [p.peakMemoryBytes, memory], [p.costUsd, costs]] as const) {
        if (value === null) continue;
        if (!Number.isFinite(value) || value < 0) throw Error('Invalid runtime or cost');
        sink.push(value);
      }
      if (p.corrected !== null) { reviewed++; if (p.corrected) corrections++; }
      for (const c of labels) {
        const expected = truth.value.includes(c.label), present = proposed.includes(c.label);
        c[expected ? present ? 'tp' : 'fn' : present ? 'fp' : 'tn']++;
      }
    }
    const perClass = labels.map(c => ({ ...c, precision: rate(c.tp, c.tp + c.fp), recall: rate(c.tp, c.tp + c.fn),
      f1: rate(2 * c.tp, 2 * c.tp + c.fp + c.fn), accuracy: rate(c.tp + c.tn, sample.length) }));
    return { n: sample.length, perClass, macroF1: mean(perClass.flatMap(c => c.f1 === null ? [] : [c.f1])),
      exactSetAccuracy: rate(exact, sample.length), coverage: rate(answered, sample.length),
      abstention: rate(abstained, sample.length), failures, unsupported,
      calibration: { n: brier.length, brier: mean(brier) }, localization: { n: boxes.length, meanIoU: mean(boxes) },
      latency: { n: latency.length, meanMs: mean(latency) }, peakMemoryBytes: memory.length ? Math.max(...memory) : null,
      cost: { n: costs.length, meanUsd: mean(costs) }, correctionRate: rate(corrections, reviewed) };
  }
  const all = (sample: typeof rows) => ({
    baseline: score(sample, 'baseline'), candidate: score(sample, 'candidate'), combined: score(sample, 'combined'),
    disagreementRate: rate(sample.filter(r => r.row.disagreement).length, sample.length),
  });
  const conditions = [...new Set(rows.flatMap(r => r.truth.conditions))];
  return { attribute, datasetChecksum: dataset.checksum, ...all(rows),
    conditions: Object.fromEntries(conditions.map(condition => [condition, all(rows.filter(r => r.truth.conditions.includes(condition)))])) };
}

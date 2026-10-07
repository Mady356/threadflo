import type { KnowledgeClaim } from "@/lib/intelligence/knowledge";
import { SEMANTIC_VOCABULARY, type SemanticAttribute } from "@/lib/intelligence/semantic";
import {visualLabelEligible} from '@/lib/visual-decomposition/training-evidence';

export type TrainingExample = {
  id: string;
  businessId: string;
  productId: string;
  imageId: string | null;
  attribute: string;
  prediction: string | null;
  correctedValue: string;
  modelId: string | null;
  modelVersion: string | null;
  dataUse: "business_improvement";
  split: "train" | "eval" | "holdout";
  datasetVersion: string | null;
  claimId: string;
};

const TRAINABLE = new Set<string>(Object.keys(SEMANTIC_VOCABULARY));

function splitFor(productId: string): TrainingExample["split"] {
  let hash = 0;
  for (const char of productId) hash = (hash * 33 + char.charCodeAt(0)) >>> 0;
  const bucket = hash % 100;
  if (bucket < 70) return "train";
  if (bucket < 85) return "eval";
  return "holdout";
}

/** A skipped review, a model suggestion, or another business's row is not a label. */
export function trainingExampleFromClaim(claim: KnowledgeClaim, dataUse: "business_improvement" | "withheld" = "business_improvement"): TrainingExample | null {
  if (dataUse !== "business_improvement") return null;
  if (claim.sourceKind !== "verified_fact" || claim.verificationStatus !== "human_verified") return null;
  if(!claim.sourceImageId||!visualLabelEligible(claim.visualLabel,claim.sourceImageId,claim.validVisualRegionIds||[]))return null;
  if(claim.visualLabel?.attribute!==claim.attribute||claim.visualLabel.labelValue!==claim.value)return null;
  if (!TRAINABLE.has(claim.attribute) || !claim.value) return null;
  return {
    id: `train-${claim.id}`,
    businessId: claim.businessId,
    productId: claim.productId,
    imageId: claim.sourceImageId,
    attribute: claim.attribute,
    prediction: claim.originalPrediction,
    correctedValue: claim.value,
    modelId: claim.modelId,
    modelVersion: claim.modelVersion,
    dataUse,
    split: splitFor(claim.productId),
    datasetVersion: null,
    claimId: claim.id,
  };
}

export function freezeDataset(examples: TrainingExample[], version: string) {
  const byProduct = new Map<string, TrainingExample["split"]>();
  return examples.map((example) => {
    const existing = byProduct.get(example.productId);
    const split = existing || example.split;
    byProduct.set(example.productId, split);
    return { ...example, split, datasetVersion: version };
  });
}

export function attributeAccuracy(examples: TrainingExample[], predictions: Array<{ productId: string; attribute: string; value: string | null }>, split: TrainingExample["split"]) {
  const hold = examples.filter((example) => example.split === split);
  if (!hold.length) return null;
  let correct = 0;
  for (const example of hold) {
    const predicted = predictions.find((row) => row.productId === example.productId && row.attribute === example.attribute);
    if (predicted && predicted.value === example.correctedValue) correct += 1;
  }
  return correct / hold.length;
}

export type DatasetExport = {
  exported: boolean;
  reason: string;
  version: string | null;
  train: TrainingExample[];
  eval: TrainingExample[];
  holdout: TrainingExample[];
};

function productIds(rows: TrainingExample[]) {
  return new Set(rows.map((row) => row.productId));
}

/** One garment design stays in one split, and the three splits are separate collections. */
export function exportVerifiedCorrections(claims: KnowledgeClaim[], dataUse: "business_improvement" | "withheld", version: string, reservedDesigns: string[] = []): DatasetExport {
  if (dataUse !== "business_improvement") {
    return { exported: false, reason: "This business has not allowed its verified corrections to be exported.", version: null, train: [], eval: [], holdout: [] };
  }
  const examples = claims.map((claim) => trainingExampleFromClaim(claim, "business_improvement")).filter((example): example is TrainingExample => Boolean(example));
  const reserved = new Set(reservedDesigns.filter(Boolean));
  const frozen = freezeDataset(examples, version).map((example) => reserved.has(example.productId) ? { ...example, split: "holdout" as const } : example);
  const train = frozen.filter((example) => example.split === "train");
  const evaluation = frozen.filter((example) => example.split === "eval");
  const holdout = frozen.filter((example) => example.split === "holdout");
  const trainIds = productIds(train);
  const evalIds = productIds(evaluation);
  const holdIds = productIds(holdout);
  for (const id of Array.from(trainIds)) {
    if (evalIds.has(id) || holdIds.has(id)) throw new Error("A design was placed in more than one split.");
  }
  for (const id of Array.from(evalIds)) {
    if (holdIds.has(id)) throw new Error("A design was placed in more than one split.");
  }
  return {
    exported: true,
    reason: examples.length ? "Verified corrections were separated into train, evaluation, and holdout." : "No verified garment corrections are available to export.",
    version,
    train,
    eval: evaluation,
    holdout,
  };
}

export function canPromoteCheckpoint(baseline: number | null, candidate: number | null) {
  if (baseline == null || candidate == null) return { promote: false, reason: "Holdout accuracy is missing, so this checkpoint stays offline." };
  if (candidate > baseline) return { promote: true, reason: "Holdout accuracy is higher than the deployed baseline." };
  return { promote: false, reason: "Holdout accuracy did not beat the deployed baseline." };
}

export function isTrainableAttribute(attribute: string): attribute is SemanticAttribute {
  return TRAINABLE.has(attribute);
}

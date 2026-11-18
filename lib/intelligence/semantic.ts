/** Limited garment vocabulary. Values outside it are rejected, not stored as facts. */

export const SEMANTIC_MODEL_ID = "Qwen/Qwen2-VL-2B-Instruct";
export const SEMANTIC_MODEL_VERSION = "qwen2-vl-2b-instruct";
export const SEMANTIC_LICENSE = "Apache-2.0";

export const SEMANTIC_VOCABULARY = {
  category: ["Kurta", "Saree", "Dupatta", "Lehenga", "Blouse", "Fabric", "Other"],
  dominant_color: ["Olive green", "Green", "Blue", "Red", "Gold", "Ivory", "Black", "White", "Brown", "Grey", "Other"],
  secondary_color: ["Olive green", "Green", "Blue", "Red", "Gold", "Ivory", "Black", "White", "Brown", "Grey", "Other"],
  neckline: ["Stand collar", "Shirt collar", "Round neck", "V-neck", "Boat neck", "Other"],
  sleeve_type: ["Set-in", "Raglan", "Sleeveless", "Other"],
  sleeve_length: ["Full", "Three-quarter", "Half", "Short", "Sleeveless"],
  decorative_style: ["Plain", "Printed", "Embroidered", "Woven pattern", "Other"],
  border: ["None visible", "Along the lower edge", "Along the edges"],
  motif_category: ["Floral", "Geometric", "Paisley", "Figurative", "None visible"],
} as const;

export type SemanticAttribute = keyof typeof SEMANTIC_VOCABULARY;

export type SemanticProposal = {
  attribute: SemanticAttribute;
  value: string | null;
  confidence: number | null;
};

export type SemanticRejection = {
  attribute: SemanticAttribute;
  originalValue: string;
  reason: string;
};

export type SemanticReading = {
  mode?: 'VISUAL_ONLY';
  surfaceProposals?: import('@/lib/visual-decomposition/visual-only').SurfaceSemanticProposal[];
  status: "ready" | "unavailable" | "invalid";
  modelId: string;
  modelVersion: string;
  license: string;
  device: string | null;
  initMs: number | null;
  inferMs: number | null;
  cpuMs?: number | null;
  peakMemoryBytes?: number | null;
  error: string | null;
  modelOutput: string | null;
  proposals: SemanticProposal[];
  originalProposals: SemanticProposal[];
  rejections: SemanticRejection[];
};

const ATTRIBUTES = new Set(Object.keys(SEMANTIC_VOCABULARY));
const SLEEVE_LENGTHS = new Set(["Full", "Three-quarter", "Half", "Short"]);
const CONSTRUCTED_SLEEVES = new Set(["Set-in", "Raglan"]);
const NO_SLEEVE_OR_NECK = new Set(["Saree", "Dupatta", "Fabric"]);

function valueOf(proposals: SemanticProposal[], attribute: SemanticAttribute) {
  return proposals.find((proposal) => proposal.attribute === attribute)?.value || null;
}

/** In-vocabulary answers can still disagree. Those values stay on the rejection, and the suggestion becomes unknown. */
export function rejectSemanticContradictions(proposals: SemanticProposal[]): { proposals: SemanticProposal[]; rejections: SemanticRejection[] } {
  const rejected = new Map<SemanticAttribute, SemanticRejection>();
  const reject = (attribute: SemanticAttribute, reason: string) => {
    const originalValue = valueOf(proposals, attribute);
    if (!originalValue || rejected.has(attribute)) return;
    rejected.set(attribute, { attribute, originalValue, reason });
  };
  const sleeveType = valueOf(proposals, "sleeve_type");
  const sleeveLength = valueOf(proposals, "sleeve_length");
  if (sleeveType === "Sleeveless" && sleeveLength && SLEEVE_LENGTHS.has(sleeveLength)) {
    const reason = `The model said the sleeve is sleeveless and also ${sleeveLength.toLowerCase()}. Those cannot both be true, so both were left unknown.`;
    reject("sleeve_type", reason);
    reject("sleeve_length", reason);
  }
  if (sleeveLength === "Sleeveless" && sleeveType && CONSTRUCTED_SLEEVES.has(sleeveType)) {
    const reason = `The model said the sleeve is ${sleeveType.toLowerCase()} and also sleeveless. Those cannot both be true, so both were left unknown.`;
    reject("sleeve_type", reason);
    reject("sleeve_length", reason);
  }
  const category = valueOf(proposals, "category");
  if (category && NO_SLEEVE_OR_NECK.has(category)) {
    if (sleeveType) reject("sleeve_type", `A ${category.toLowerCase()} does not have a sleeve. The model said ${sleeveType}, and that suggestion was left unknown.`);
    if (sleeveLength) reject("sleeve_length", `A ${category.toLowerCase()} does not have a sleeve length. The model said ${sleeveLength}, and that suggestion was left unknown.`);
    const neckline = valueOf(proposals, "neckline");
    if (neckline) reject("neckline", `A ${category.toLowerCase()} does not have a neckline. The model said ${neckline}, and that suggestion was left unknown.`);
  }
  return {
    proposals: proposals.map((proposal) => rejected.has(proposal.attribute) ? { ...proposal, value: null } : proposal),
    rejections: Array.from(rejected.values()),
  };
}

export function validateSemanticPayload(payload: unknown): SemanticReading {
  const row = payload && typeof payload === "object" ? payload as Record<string, unknown> : {};
  const status = row.status === "ready" || row.status === "unavailable" || row.status === "invalid" ? row.status : "invalid";
  const raw = Array.isArray(row.proposals) ? row.proposals : [];
  const proposals: SemanticProposal[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const attribute = String((item as { attribute?: unknown }).attribute || "");
    if (!ATTRIBUTES.has(attribute)) continue;
    const key = attribute as SemanticAttribute;
    const value = (item as { value?: unknown }).value;
    const text = value == null || value === "" || String(value).toLowerCase() === "unknown" ? null : String(value);
    if (text && !SEMANTIC_VOCABULARY[key].includes(text as never)) continue;
    const confidence = (item as { confidence?: unknown }).confidence;
    proposals.push({ attribute: key, value: text, confidence: typeof confidence === "number" && confidence >= 0 && confidence <= 1 ? confidence : null });
  }
  const checked = rejectSemanticContradictions(proposals);
  const modelOutput = typeof row.modelOutput === "string" ? row.modelOutput.slice(0, 500) : null;
  const base = {
    modelId: String(row.modelId || SEMANTIC_MODEL_ID),
    modelVersion: String(row.modelVersion || SEMANTIC_MODEL_VERSION),
    license: SEMANTIC_LICENSE,
    device: typeof row.device === "string" ? row.device : null,
    initMs: typeof row.initMs === "number" ? row.initMs : null,
    inferMs: typeof row.inferMs === "number" ? row.inferMs : null,
    ...(typeof row.cpuMs === 'number' ? { cpuMs: row.cpuMs } : {}),
    ...(typeof row.peakMemoryBytes === 'number' ? { peakMemoryBytes: row.peakMemoryBytes } : {}),
    modelOutput,
    originalProposals: proposals,
    rejections: checked.rejections,
  };
  if (status === "ready" && raw.length && !proposals.length) {
    return { ...base, status: "invalid", error: "The model response did not match the garment vocabulary.", proposals: [] };
  }
  return {
    ...base,
    status,
    error: typeof row.error === "string" ? row.error : null,
    proposals: checked.proposals,
  };
}

export type SemanticClaimDraft = {
  attribute: string;
  value: string | null;
  sourceKind: "model_prediction" | "unknown";
  verificationStatus: "unreviewed" | "rejected";
  originalPrediction: string | null;
  rejectionReason: string | null;
  modelOutput: string | null;
};

export function semanticClaimDrafts(reading: SemanticReading): SemanticClaimDraft[] {
  const drafts: SemanticClaimDraft[] = [];
  for (const rejection of reading.rejections) {
    drafts.push({
      attribute: rejection.attribute,
      value: null,
      sourceKind: "model_prediction",
      verificationStatus: "rejected",
      originalPrediction: rejection.originalValue,
      rejectionReason: rejection.reason,
      modelOutput: reading.modelOutput,
    });
  }
  const rejected = new Set(reading.rejections.map((rejection) => rejection.attribute));
  for (const proposal of reading.proposals) {
    if (rejected.has(proposal.attribute)) continue;
    if (!proposal.value) {
      drafts.push({ attribute: proposal.attribute, value: null, sourceKind: "unknown", verificationStatus: "unreviewed", originalPrediction: null, rejectionReason: null, modelOutput: reading.modelOutput });
      continue;
    }
    drafts.push({ attribute: proposal.attribute, value: proposal.value, sourceKind: "model_prediction", verificationStatus: "unreviewed", originalPrediction: proposal.value, rejectionReason: null, modelOutput: reading.modelOutput });
  }
  return drafts;
}

export const PURCHASE_SUGGESTION_FIELDS = {
  category: "visualType",
  dominant_color: "visualColorName",
  neckline: "visualCollar",
  decorative_style: "visualDecoration",
} as const;

export function purchaseSuggestionsFromSemantic(reading: SemanticReading | null | undefined) {
  const patch: { visualType?: string; visualColorName?: string; visualCollar?: string; visualDecoration?: string } = {};
  if (!reading || reading.status !== "ready") return patch;
  for (const proposal of reading.proposals) {
    if (!proposal.value) continue;
    const field = PURCHASE_SUGGESTION_FIELDS[proposal.attribute as keyof typeof PURCHASE_SUGGESTION_FIELDS];
    if (field) patch[field] = proposal.value;
  }
  return patch;
}

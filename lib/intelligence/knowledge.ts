/**
 * Resolved product knowledge. Predictions, measurements, invoice extracts,
 * and human-verified facts stay as separate claims. Nothing is promoted
 * because a model returned JSON.
 */

export const SOURCE_KINDS = ["verified_fact", "model_prediction", "measured_observation", "document_extraction", "unknown"] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];
export const SCOPES = ["product", "variant", "supplier_spec", "batch"] as const;
export type KnowledgeScope = (typeof SCOPES)[number];
export type VerificationStatus = "unreviewed" | "human_verified" | "rejected";

export type KnowledgeClaim = {
  visualLabel?: import('@/lib/visual-decomposition/surface-contract').VisualLabel;
  validVisualRegionIds?: string[];
  id: string;
  businessId: string;
  productId: string;
  variantId: string | null;
  scope: KnowledgeScope;
  scopeKey: string | null;
  attribute: string;
  value: string | null;
  sourceKind: SourceKind;
  sourceRecordId: string | null;
  sourceImageId: string | null;
  modelId: string | null;
  modelVersion: string | null;
  preprocessingVersion: string | null;
  originalPrediction: string | null;
  modelOutput: string | null;
  rejectionReason: string | null;
  verificationStatus: VerificationStatus;
  createdAt: string;
  verifiedAt: string | null;
  verifiedBy: string | null;
};

export type ResolvedAttribute = {
  value: string | null;
  status: "verified" | "conflict" | "unknown";
  claimId: string | null;
  claims: KnowledgeClaim[];
};

export type ResolvedKnowledge = {
  businessId: string;
  productId: string;
  variantId: string | null;
  facts: Record<string, ResolvedAttribute>;
  predictions: KnowledgeClaim[];
  observations: KnowledgeClaim[];
  extractions: KnowledgeClaim[];
  conflicts: string[];
};

const FACT_SCOPES = new Set<KnowledgeScope>(["product", "variant", "supplier_spec"]);

export function assertBusiness(actorBusinessId: string, claimBusinessId: string) {
  if (!actorBusinessId || actorBusinessId !== claimBusinessId) {
    throw new Error("This product belongs to another business.");
  }
}

function applicable(claim: KnowledgeClaim, variantId: string | null) {
  if (claim.scope === "product") return true;
  if (claim.scope === "variant") return Boolean(variantId) && claim.variantId === variantId;
  if (claim.scope === "supplier_spec") return Boolean(claim.scopeKey);
  return false;
}

export function resolveKnowledge(claims: KnowledgeClaim[], businessId: string, productId: string, variantId: string | null = null): ResolvedKnowledge {
  const mine = claims.filter((claim) => {
    assertBusiness(businessId, claim.businessId);
    return claim.productId === productId;
  });
  const attributes = new Set(mine.filter((claim) => (claim.sourceKind === "unknown") || (claim.sourceKind === "verified_fact" && claim.verificationStatus === "human_verified" && applicable(claim, variantId))).map((claim) => claim.attribute));
  const facts: Record<string, ResolvedAttribute> = {};
  const conflicts: string[] = [];
  for (const attribute of Array.from(attributes)) {
    const verified = mine.filter((claim) => claim.attribute === attribute && claim.sourceKind === "verified_fact" && claim.verificationStatus === "human_verified" && FACT_SCOPES.has(claim.scope) && applicable(claim, variantId));
    const variantFacts = verified.filter((claim) => claim.scope === "variant");
    const productFacts = verified.filter((claim) => claim.scope === "product");
    const supplier = verified.filter((claim) => claim.scope === "supplier_spec");
    const chosen = variantFacts.length ? variantFacts : productFacts.length ? productFacts : supplier;
    const values = new Set(chosen.map((claim) => claim.value));
    if (values.size > 1) {
      conflicts.push(attribute);
      facts[attribute] = { value: null, status: "conflict", claimId: null, claims: chosen };
      continue;
    }
    if (chosen.length) {
      const latest = [...chosen].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
      facts[attribute] = { value: latest.value, status: "verified", claimId: latest.id, claims: chosen };
      continue;
    }
    facts[attribute] = { value: null, status: "unknown", claimId: null, claims: mine.filter((claim) => claim.attribute === attribute && claim.sourceKind === "unknown") };
  }
  return {
    businessId,
    productId,
    variantId,
    facts,
    predictions: mine.filter((claim) => claim.sourceKind === "model_prediction"),
    observations: mine.filter((claim) => claim.sourceKind === "measured_observation"),
    extractions: mine.filter((claim) => claim.sourceKind === "document_extraction"),
    conflicts,
  };
}

export function factValue(resolved: ResolvedKnowledge, attribute: string): string | null {
  const fact = resolved.facts[attribute];
  return fact?.status === "verified" ? fact.value : null;
}

/** A missing photograph must not discard the verified value or the original suggestion. */
export function imageCorrectionOutcome(imageRequested: boolean, imageAvailable: boolean) {
  if (imageRequested && !imageAvailable) {
    return {
      status: 409,
      imageLinked: false,
      error: "The photograph is not available, so this correction was saved without the image. The original suggestion is still stored.",
    };
  }
  return { status: 200, imageLinked: imageRequested && imageAvailable, error: null as string | null };
}

export function predictionValue(resolved: ResolvedKnowledge, attribute: string): KnowledgeClaim | null {
  return resolved.predictions.filter((claim) => claim.attribute === attribute && claim.verificationStatus !== "rejected" && claim.value).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] || null;
}

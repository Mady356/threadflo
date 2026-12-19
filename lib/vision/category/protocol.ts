/**
 * Versioned visual protocols. A category is data, not a code branch.
 * Nothing here writes a database, calls a model or accepts an attribute.
 */
export const PROTOCOL_SCHEMA = "threadflo.visual-protocol.v1" as const;

export type EvidenceSource = "image" | "merchant_metadata" | "supplier_metadata" | "physical_inspection";
export type ViewDef = { id: string; required: boolean; purpose: string };
export type RegionDef = { id: string; kind: "whole" | "component" | "decoration" | "surface"; specialists: string[] };
export type AttributeDef = {
  key: string;
  /** Controlled vocabulary, "palette" for colour, or "presence" for a yes/no observation. */
  values: readonly string[] | "palette" | "presence" | "structured";
  selection?: "single" | "multiple";
  /** Sources that may establish the value. Image evidence counts only when "image" is listed. */
  sources: readonly EvidenceSource[];
  /** Any one of these stored views can support image evidence. Empty means not observable from photographs. */
  views: readonly string[];
  region: string | null;
  /**
   * Agent 3's field in the protocol's attribute schema (product or variant level) that a person may promote this into.
   * Null keeps it vision-only. For an image-observable vocabulary, valueMap must cover every value; null means not promotable.
   */
  productAttribute: { level: "product" | "variant"; key: string; valueMap?: Readonly<Record<string, string | number | null>> } | null;
  note: string;
};
export type EmbeddingStrategy = {
  modelId: string;
  modelVersion: string;
  preprocessing: string;
  dimension: number;
  levels: readonly ("image" | "region")[];
  /** Vectors from different categories are never compared, even with the same model. */
  comparableAcrossCategories: false;
};
export type VisualProtocol = {
  schema: typeof PROTOCOL_SCHEMA;
  category: string;
  protocolId: string;
  version: string;
  status: "active" | "provisional";
  /** Agent 3's category extension schema id on the product, e.g. apparel.saree.v1. */
  productAttributeSchemaId: string;
  views: readonly ViewDef[];
  regions: readonly RegionDef[];
  /** Analysis task -> views that may be cited as evidence for it. */
  tasks: Readonly<Record<string, readonly string[]>>;
  attributes: readonly AttributeDef[];
  /** Attributes deliberately out of scope, with the reason. */
  excluded: readonly { key: string; reason: string }[];
  embedding: EmbeddingStrategy;
  verification: { attributesAcceptedAutomatically: false; reviewerRoles: readonly string[]; independentReviewForEvaluation: boolean };
  evaluation: { status: "not_evaluated" | "synthetic_only" | "engineering_evaluated"; manifestSchema: string; requiredMetrics: readonly string[] };
};

const ID = /^[a-z][a-z0-9_.-]{0,63}$/;
/** Agent 3's products.attribute_schema_id format (lib/products/attribute-schemas.ts, proposed P01). */
export const ATTRIBUTE_SCHEMA_ID = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+\.v[0-9]+$/;

/** Returns every problem; an empty list means the protocol is internally consistent. */
export function protocolProblems(p: VisualProtocol): string[] {
  const problems: string[] = [];
  const views = new Set(p.views.map(v => v.id));
  const regions = new Set(p.regions.map(r => r.id));
  if (p.schema !== PROTOCOL_SCHEMA) problems.push("schema");
  for (const [field, value] of [["category", p.category], ["protocolId", p.protocolId]] as const) if (!ID.test(value)) problems.push(`${field}_invalid`);
  if (!ATTRIBUTE_SCHEMA_ID.test(p.productAttributeSchemaId)) problems.push("productAttributeSchemaId_invalid");
  if (!/^\d+\.\d+\.\d+$/.test(p.version)) problems.push("version_invalid");
  if (views.size !== p.views.length) problems.push("duplicate_view");
  if (regions.size !== p.regions.length) problems.push("duplicate_region");
  if (!p.views.some(v => v.required)) problems.push("no_required_view");
  for (const [task, cited] of Object.entries(p.tasks)) for (const v of cited) if (!views.has(v)) problems.push(`task_${task}_unknown_view_${v}`);
  const keys = new Set<string>();
  for (const a of p.attributes) {
    if (keys.has(a.key)) problems.push(`duplicate_attribute_${a.key}`);
    keys.add(a.key);
    if (a.sources.length === 0) problems.push(`attribute_${a.key}_no_source`);
    if (a.views.some(v => !views.has(v))) problems.push(`attribute_${a.key}_unknown_view`);
    // Image evidence needs at least one view; a view list without the image source would be silently unused.
    if (a.sources.includes("image") !== a.views.length > 0) problems.push(`attribute_${a.key}_image_views_mismatch`);
    if (a.region && !regions.has(a.region)) problems.push(`attribute_${a.key}_unknown_region`);
    if (Array.isArray(a.values) && a.values.length === 0) problems.push(`attribute_${a.key}_empty_vocabulary`);
    const target = a.productAttribute;
    if (target && a.sources.includes("image") && Array.isArray(a.values) && !a.values.every(v => target.valueMap && v in target.valueMap)) problems.push(`attribute_${a.key}_unmapped_values`);
    if (target?.valueMap && Object.keys(target.valueMap).some(v => !Array.isArray(a.values) || !a.values.includes(v))) problems.push(`attribute_${a.key}_map_outside_vocabulary`);
  }
  for (const e of p.excluded) if (keys.has(e.key)) problems.push(`excluded_attribute_defined_${e.key}`);
  if (p.embedding.comparableAcrossCategories !== false) problems.push("cross_category_embeddings");
  if (p.verification.attributesAcceptedAutomatically !== false) problems.push("automatic_acceptance");
  return problems;
}

export class ProtocolRegistry {
  private readonly byKey = new Map<string, VisualProtocol>();
  register(p: VisualProtocol) {
    const problems = protocolProblems(p);
    if (problems.length) throw new Error(`protocol_invalid:${p.protocolId}:${problems.join(",")}`);
    const key = `${p.protocolId}@${p.version}`;
    if (this.byKey.has(key)) throw new Error(`protocol_version_exists:${key}`);
    this.byKey.set(key, p);
    return this;
  }
  /** Exact version, or the latest registered version of the protocol id. */
  get(protocolId: string, version?: string): VisualProtocol | null {
    if (version) return this.byKey.get(`${protocolId}@${version}`) ?? null;
    const all = [...this.byKey.values()].filter(p => p.protocolId === protocolId);
    return all.sort((a, b) => compareVersion(b.version, a.version))[0] ?? null;
  }
  /** Protocols for a product's attribute_schema_id. This is the lookup key; `category` is a label. */
  forSchema(attributeSchemaId: string) {
    return [...this.byKey.values()].filter(p => p.productAttributeSchemaId === attributeSchemaId);
  }
  list() {
    return [...this.byKey.values()];
  }
}

function compareVersion(a: string, b: string) {
  const [x, y] = [a.split(".").map(Number), b.split(".").map(Number)];
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}

/** A stored photograph the protocol can cite. View claims from a classifier stay unverified. */
export type ViewEvidence = { view: string; sha256: string; viewVerified: boolean; usable: boolean };
export type MetadataEvidence = { key: string; source: Exclude<EvidenceSource, "image">; value: unknown };

export type AttributeStanding =
  | "image_supported" // a usable photograph of an applicable view exists; a model may propose a value for review
  | "image_supported_unverified_view" // as above, but the view itself is an unreviewed classification
  | "metadata_provided" // merchant, supplier or inspection metadata supplies it; images do not
  | "insufficient_image_evidence" // observable in principle, but no usable applicable view
  | "requires_metadata"; // not observable from photographs under this protocol

export type AttributeApplicability = { key: string; standing: AttributeStanding; supportingViews: string[]; missingViews: string[]; metadataSource: MetadataEvidence["source"] | null };

export function missingRequiredViews(p: VisualProtocol, evidence: ViewEvidence[]) {
  return p.views.filter(v => v.required && !evidence.some(e => e.view === v.id && e.usable && e.sha256.length > 0)).map(v => v.id);
}

/** Decides what evidence could support each attribute. It never produces a value. */
export function attributeApplicability(p: VisualProtocol, views: ViewEvidence[], metadata: MetadataEvidence[] = []): AttributeApplicability[] {
  return p.attributes.map(a => {
    const meta = metadata.find(m => m.key === a.key && a.sources.includes(m.source) && m.value !== null && m.value !== undefined && m.value !== "");
    const usable = a.sources.includes("image") ? views.filter(e => e.usable && e.sha256.length > 0 && a.views.includes(e.view)) : [];
    const supportingViews = [...new Set(usable.map(e => e.view))];
    const missingViews = a.views.filter(v => !supportingViews.includes(v));
    const standing: AttributeStanding = meta ? "metadata_provided"
      : !a.sources.includes("image") ? "requires_metadata"
      : usable.length === 0 ? "insufficient_image_evidence"
      : usable.some(e => e.viewVerified) ? "image_supported" : "image_supported_unverified_view";
    return { key: a.key, standing, supportingViews, missingViews, metadataSource: meta?.source ?? null };
  });
}

export type ModelAttributeOutput = { key: string; value: unknown; confidence: number | null; citedViews: string[]; modelId: string; modelVersion: string };
export type GuardedObservation = {
  key: string;
  status: "proposed" | "abstained";
  value: unknown;
  /** Kept as the model reported it, labelled uncalibrated. Null after abstention. */
  confidence: number | null;
  confidenceCalibrated: false;
  reason: string | null;
  attributeAccepted: false;
  requiresHumanReview: true;
};

/**
 * The guard between a model and the product record. A model value survives only when
 * the protocol says photographs can show the attribute and the model cited an applicable, stored view.
 * Everything else becomes an explicit abstention with no value and no confidence.
 */
export function guardModelOutput(p: VisualProtocol, applicability: AttributeApplicability[], output: ModelAttributeOutput): GuardedObservation {
  const abstain = (reason: string): GuardedObservation => ({ key: output.key, status: "abstained", value: null, confidence: null, confidenceCalibrated: false, reason, attributeAccepted: false, requiresHumanReview: true });
  const def = p.attributes.find(a => a.key === output.key);
  if (!def) return abstain("unknown_attribute");
  const app = applicability.find(a => a.key === output.key);
  if (!app || app.standing === "requires_metadata") return abstain("not_observable_from_images");
  if (app.standing === "insufficient_image_evidence") return abstain("insufficient_image_evidence");
  if (app.standing === "metadata_provided") return abstain("metadata_already_provided");
  const cited = output.citedViews.filter(v => app.supportingViews.includes(v));
  if (cited.length === 0) return abstain("cited_view_not_applicable");
  if (Array.isArray(def.values) && (def.selection==='multiple'
    ? !Array.isArray(output.value)||!output.value.length||output.value.some(v=>!def.values.includes(v))
    : !def.values.includes(output.value as string))) return abstain("value_outside_vocabulary");
  if (def.values === "presence" && typeof output.value !== "boolean") return abstain("value_outside_vocabulary");
  if (def.values === "palette" && !(Array.isArray(output.value) && output.value.length > 0 && output.value.every(v => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v)))) return abstain("value_outside_vocabulary");
  const confidence = typeof output.confidence === "number" && output.confidence >= 0 && output.confidence <= 1 ? output.confidence : null;
  return { key: output.key, status: "proposed", value: output.value, confidence, confidenceCalibrated: false, reason: app.standing === "image_supported_unverified_view" ? "view_classification_unverified" : null, attributeAccepted: false, requiresHumanReview: true };
}

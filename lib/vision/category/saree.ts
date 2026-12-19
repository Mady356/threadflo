import { CAPTURE_PROTOCOLS, TASK_EVIDENCE } from "@/lib/vision/capture-session";
import { REGION_KINDS } from "@/lib/vision/region-geometry";
import { PROMOTABLE, promotableValues } from "@/lib/vision/motif-promotion";
import { DINO_MODEL, DINO_PREPROCESS, DINO_VERSION } from "@/lib/visual-decomposition/pretrained";
import { PROTOCOL_SCHEMA, type VisualProtocol } from "./protocol";

const legacy = CAPTURE_PROTOCOLS["saree-v1"];

const PURPOSE: Record<string, string> = {
  overview: "Whole garment; primary evidence for whole layout. A complete frame does not prove the saree is unfolded.",
  body_detail: "Body surface for palette and motif.",
  border_detail: "Border band geometry.",
  pallu_detail: "Pallu; supports whole layout, not its own task.",
  motif_detail: "Optional close-up for motif similarity.",
};

/**
 * The existing saree protocol, read from the live capture-session and region constants rather than restated,
 * so the registry cannot drift from the pipeline. protocolId stays "saree-v1": that is the value stored in
 * vision_capture_sessions.protocol, so every existing session resolves to this entry.
 */
export const SAREE_V1: VisualProtocol = {
  schema: PROTOCOL_SCHEMA,
  category: "apparel.saree",
  protocolId: "saree-v1",
  version: "1.0.0",
  status: "active",
  productAttributeSchemaId: "apparel.saree.v1",
  views: [
    ...legacy.required.map(id => ({ id, required: true, purpose: PURPOSE[id] })),
    ...legacy.optional.map(id => ({ id, required: false, purpose: PURPOSE[id] })),
  ],
  // Region specialists today run masked CIELAB colour and DINOv2 features on any region; motif ranking on motif regions.
  // Pattern and border geometry report "unsupported" (region-specialists.ts) and are not listed as specialists.
  regions: REGION_KINDS.map(id => ({ id, kind: id === "motif" ? "decoration" as const : "component" as const, specialists: id === "motif" ? ["photographic_colour", "dinov2_region_feature", "motif_similarity"] : ["photographic_colour", "dinov2_region_feature"] })),
  tasks: TASK_EVIDENCE["saree-v1"],
  // Only what Phase 6B already lets a person promote. Nothing else is a saree vision attribute today.
  attributes: PROMOTABLE.map(key => ({
    key,
    values: promotableValues(key),
    sources: ["image"] as const,
    views: ["motif_detail", "body_detail", "border_detail", "pallu_detail"],
    region: null,
    // Promoted into the Product Passport (clothing profile) by Phase 6B, not into products.attributes,
    // so it has no Agent 3 schema field. apparel.saree.v1 (fabric, work, occasion, length, colour) is untouched.
    productAttribute: null,
    note: "Promoted by a person from an effective motif link into the Product Passport (Phase 6B). Never applied by a model.",
  })),
  excluded: [
    { key: "motif.layout", reason: "Arrangement varies by region and cut, not by the drawing (motif-promotion.ts)." },
    { key: "colour", reason: "Physical fabric colour needs calibration; photographic colour stays an observation." },
    { key: "work.technique", reason: "Appearance is not technique." },
    { key: "fibre", reason: "Supplier specification, not visible." },
  ],
  embedding: { modelId: DINO_MODEL, modelVersion: DINO_VERSION, preprocessing: DINO_PREPROCESS, dimension: 384, levels: ["image", "region"], comparableAcrossCategories: false },
  verification: { attributesAcceptedAutomatically: false, reviewerRoles: ["owner", "admin", "manager"], independentReviewForEvaluation: true },
  // Phase 7: real-garment evaluation not run; pilot NO-GO. Synthetic results are engineering checks only.
  evaluation: { status: "synthetic_only", manifestSchema: "threadflo.eval-dataset.v1", requiredMetrics: ["recall_at_1", "recall_at_5", "false_matches", "novel_abstention", "coverage"] },
};

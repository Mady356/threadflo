import { DINO_MODEL, DINO_PREPROCESS, DINO_VERSION } from "@/lib/visual-decomposition/pretrained";
import { PROTOCOL_SCHEMA, type AttributeDef, type VisualProtocol } from "./protocol";

/**
 * PROVISIONAL. Drafted from the audit taxonomy (post-consolidation/06 §3) without merchant photographs.
 * Review against real, authorized catalogue images before any value is shown to a merchant.
 *
 * Only "front" is required: an ordinary ecommerce listing usually has a front shot, and the attributes
 * a front shot cannot support are reported as insufficient evidence instead of demanding more photographs.
 */
const SHAPE = ["front", "side"] as const;
const ALL_EXTERIOR = ["front", "side", "rear", "top", "detail"] as const;

const attr = (a: Omit<AttributeDef, "productAttribute"> & { productAttribute?: AttributeDef["productAttribute"] }): AttributeDef => ({ productAttribute: null, ...a });

export const CAP_V0: VisualProtocol = {
  schema: PROTOCOL_SCHEMA,
  category: "headwear.cap",
  protocolId: "cap-v0",
  version: "0.1.0",
  status: "provisional",
  productAttributeSchemaId: "headwear.cap.v1",
  views: [
    { id: "front", required: true, purpose: "Standard listing photograph. Silhouette, front decoration, colours." },
    { id: "side", required: false, purpose: "Crown profile, visor shape and curve, mesh back." },
    { id: "rear", required: false, purpose: "Closure type, rear decoration, mesh back." },
    { id: "top", required: false, purpose: "Panel seams and button; panel count when visible." },
    { id: "interior", required: false, purpose: "Sweatband, care label, under-visor. Labels are metadata, not identity." },
    { id: "detail", required: false, purpose: "Close-up of decoration for technique and decoration similarity." },
  ],
  regions: [
    { id: "whole", kind: "whole", specialists: ["sam_segmentation", "photographic_colour", "dinov2_image_feature"] },
    { id: "crown", kind: "component", specialists: ["photographic_colour", "dinov2_region_feature"] },
    { id: "visor", kind: "component", specialists: ["photographic_colour", "dinov2_region_feature"] },
    { id: "closure", kind: "component", specialists: ["dinov2_region_feature"] },
    { id: "decoration", kind: "decoration", specialists: ["photographic_colour", "dinov2_region_feature", "decoration_similarity"] },
    { id: "interior", kind: "surface", specialists: [] },
  ],
  tasks: {
    whole_product: ["front"],
    palette: ["front", "side", "rear"],
    shape_similarity: [...SHAPE],
    decoration_similarity: ["detail", "front", "side", "rear"],
  },
  attributes: [
    attr({ key: "cap.silhouette", values: ["baseball", "snapback", "trucker", "dad_cap", "fitted", "five_panel", "bucket", "beanie", "visor", "other"], sources: ["image", "merchant_metadata"], views: SHAPE, region: "whole", note: "Snapback vs fitted is a closure distinction; front-only images can confuse them. headwear.cap.v1 has no style field yet, so this stays vision-only." }),
    attr({ key: "cap.crown.profile", values: ["high", "mid", "low"], sources: ["image", "supplier_metadata"], views: ["side"], region: "crown", note: "Needs a side view; a front shot foreshortens height." }),
    attr({ key: "cap.crown.structure", values: ["structured", "unstructured"], sources: ["image", "supplier_metadata"], views: ["side", "front"], region: "crown", note: "Buckram is inferred from shape only; supplier metadata wins." }),
    attr({ key: "cap.panel_count", values: ["5", "6", "7", "8", "other"], sources: ["image", "supplier_metadata"], views: ["top", "rear"], region: "crown", productAttribute: { level: "product", key: "panels", valueMap: { "5": 5, "6": 6, "7": 7, "8": 8, other: null } }, note: "Seams are often hidden; supplier metadata preferred." }),
    attr({ key: "cap.visor.shape", values: ["curved", "flat", "pre_curved", "none"], sources: ["image"], views: ["side"], region: "visor", note: "Front shots cannot distinguish curve depth reliably." }),
    attr({ key: "cap.closure", values: ["snapback", "strapback_fabric", "strapback_leather", "hook_and_loop", "buckle", "fitted_elastic", "none"], sources: ["image", "merchant_metadata", "supplier_metadata"], views: ["rear"], region: "closure", // Agent 3 vocabulary: snapback, strapback, velcro, fitted, elastic. Vision cannot tell fitted from elastic from a rear photo; buckle and none have no target yet.
      productAttribute: { level: "product", key: "closure", valueMap: { snapback: "snapback", strapback_fabric: "strapback", strapback_leather: "strapback", hook_and_loop: "velcro", buckle: null, fitted_elastic: null, none: null } }, note: "Visible only from the rear." }),
    attr({ key: "cap.colour.primary", values: "palette", sources: ["image"], views: ["front", "side", "rear"], region: "crown", note: "Photographic colour. Merchant colour names stay variant options." }),
    attr({ key: "cap.colour.secondary", values: "palette", sources: ["image"], views: ["front", "side", "rear"], region: "visor", note: "Two-tone caps only; absence is not a value." }),
    attr({ key: "cap.mesh_back", values: "presence", sources: ["image", "supplier_metadata"], views: ["side", "rear"], region: "crown", note: "The one material signal photographs show well." }),
    attr({ key: "cap.decoration.presence", values: "presence", sources: ["image"], views: ALL_EXTERIOR, region: "decoration", note: "Unseen sides stay unknown; a plain front does not mean an undecorated cap." }),
    attr({ key: "cap.decoration.placement", values: ["front", "left_side", "right_side", "rear", "visor", "multiple"], sources: ["image"], views: ALL_EXTERIOR, region: "decoration", note: "Only placements on photographed sides." }),
    attr({ key: "cap.decoration.technique", values: ["flat_embroidery", "puff_embroidery", "print", "patch_woven", "patch_leather", "rubber_pvc", "other"], sources: ["image", "supplier_metadata"], views: ["detail"], region: "decoration", note: "Needs a close-up; flat vs 3D puff is unreliable from a listing shot." }),
    attr({ key: "cap.logo.presence", values: "presence", sources: ["image"], views: ALL_EXTERIOR, region: "decoration", note: "Presence only. Brand identity is excluded." }),
    attr({ key: "cap.material", values: ["cotton_twill", "polyester", "mesh", "wool", "corduroy", "denim", "nylon", "acrylic_knit", "other"], sources: ["supplier_metadata", "merchant_metadata", "physical_inspection"], views: [], region: null, productAttribute: { level: "product", key: "material" }, note: "Not from photographs. Mesh back is a separate visible attribute." }),
    attr({ key: "cap.size", values: ["one_size_adjustable", "s_m", "m_l", "l_xl", "fitted_numeric", "other"], sources: ["merchant_metadata", "supplier_metadata"], views: [], region: null, productAttribute: { level: "variant", key: "size" }, note: "Variant option owned by Agent 3." }),
    attr({ key: "cap.fit", values: ["adjustable", "stretch_fit", "fitted"], sources: ["merchant_metadata", "supplier_metadata"], views: [], region: null, note: "Rear closure can suggest it; the merchant states it." }),
  ],
  excluded: [
    { key: "cap.brand_identity", reason: "Logo presence is visual; the brand is a commercial and IP claim that needs a person." },
    { key: "cap.licensed_team", reason: "Licensing cannot be established from a photograph." },
    { key: "cap.authenticity", reason: "Out of scope for visual similarity." },
  ],
  embedding: { modelId: DINO_MODEL, modelVersion: DINO_VERSION, preprocessing: DINO_PREPROCESS, dimension: 384, levels: ["image", "region"], comparableAcrossCategories: false },
  verification: { attributesAcceptedAutomatically: false, reviewerRoles: ["owner", "admin", "manager"], independentReviewForEvaluation: true },
  evaluation: { status: "not_evaluated", manifestSchema: "threadflo.category-eval-manifest.v1", requiredMetrics: ["image_coverage", "segmentation_iou", "retrieval_recall_at_5", "attribute_accuracy_on_answered", "abstention_rate", "fabricated_answers", "latency_p95", "compute_seconds", "review_items_per_product"] },
};

/* Generated from canonical Smart Capture v1 JSON Schema. Do not edit. */

/**
 * This interface was referenced by `ClothingProfile`'s JSON-Schema
 * via the `definition` "id".
 */
export type Id = string;
/**
 * This interface was referenced by `ClothingProfile`'s JSON-Schema
 * via the `definition` "text".
 */
export type Text = string;
/**
 * This interface was referenced by `ClothingProfile`'s JSON-Schema
 * via the `definition` "evidence".
 */
export type Evidence =
  | {
      evidence_id: Id;
      kind: "image_region";
      asset_id: Id;
      page_number: number | null;
      bbox: Bbox | null;
      description: Text;
    }
  | {
      evidence_id: Id;
      kind: "document_text";
      asset_id: Id;
      page_number: number | null;
      bbox: Bbox | null;
      quote: Text;
    }
  | {
      evidence_id: Id;
      kind: "record_field";
      record_type: Id;
      record_id: Id;
      record_version: Id;
      field_path: Text;
      raw_value: Text;
    }
  | {
      evidence_id: Id;
      kind: "staff_note";
      actor_user_id: Id;
      note: Text;
      at: Timestamp;
    }
  | {
      evidence_id: Id;
      kind: "measurement";
      actor_user_id: Id;
      method: "tape" | "ruler" | "scale" | "calibrated_image" | "other";
      asset_id: Id | null;
      note: Text;
      at: Timestamp;
    };
/**
 * This interface was referenced by `ClothingProfile`'s JSON-Schema
 * via the `definition` "timestamp".
 */
export type Timestamp = string;
/**
 * This interface was referenced by `ClothingProfile`'s JSON-Schema
 * via the `definition` "observation".
 */
export type Observation =
  | (ObservationBase & {
      attribute_key?: "package.relationship";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "colour.primary";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "colour.secondary";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "colour.shade_label";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "colour.relationship_to_body";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "pattern.family";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "motif.family";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "motif.layout";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "motif.density";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "surface.sheen";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "surface.texture";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "surface.sheerness";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "work.appearance";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "work.technique";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "edge.finish";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "border.visual_width";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "saree.form";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "materials.fibre_composition";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "materials.fabric_name";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "materials.structure";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "trade.style_names";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "provenance.origin";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "provenance.loom_method";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "provenance.zari_composition";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "provenance.certification_text";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "dimensions.length";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "dimensions.width";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "dimensions.border_width";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "dimensions.weight";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "size.label";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "size.system";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "construction.stitching_status";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "silhouette.cut";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "neckline.shape";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "collar.type";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "sleeve.length";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "sleeve.style";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "closure.type";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "styling.occasions";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "care.instructions";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.headwear_type";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.style";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.crown.structure";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.crown.profile";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.crown.shape";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.panel_count";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.visor.shape";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.visor.length";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.back.construction";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.closure";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.eyelets";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.top_button";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.construction.details";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.sweatband";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.colour.primary";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.colour.secondary";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.colour.crown";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.colour.visor";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.colour.artwork";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.colour.distribution";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.colour.contrast";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.colour.saturation";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.colour.palette";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.pattern";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.texture";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.finish";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.decoration.presence";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.decoration.type";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.decoration.technique";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.decoration.placement";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.decoration.coverage";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.decoration.typography";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.decoration.visible_text";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.decoration.text_treatment";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.decoration.composition";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.decoration.complexity";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.decoration.theme";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.decoration.branding_prominence";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.decoration.instances";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.aesthetic.styles";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.aesthetic.mood";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.aesthetic.design_language";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.aesthetic.density";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.aesthetic.styling";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.material.composition";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.material.name";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.size.label";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.fit";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.head_circumference_cm";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.brand";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.collection";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.manufacturer";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.country_of_origin";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.official_colourway";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.performance";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.care";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.dimensions_cm";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "cap.certifications";
      [k: string]: unknown;
    });

/**
 * Sparse observations plus explicit user review events. The server owns identity, evidence registry, producer identity and review. This JSON contract is not a suggested DB table layout.
 */
export interface ClothingProfile {
  schema_version: "1.0.0";
  vocabulary_version: "1.0.0";
  profile_id: Id;
  revision: number;
  subject: {
    organisation_id: Id;
    item_id: Id;
    scope: "design" | "variant" | "lot" | "piece";
    variant_id: Id | null;
    lot_id: Id | null;
    piece_id: Id | null;
  };
  catalogue_kind:
    | "saree"
    | "dupatta"
    | "kurta"
    | "kurta_set"
    | "blouse"
    | "lehenga"
    | "lehenga_set"
    | "dress"
    | "bottom"
    | "jacket"
    | "fabric"
    | "outfit_set"
    | "unknown"
    | "cap";
  /**
   * @minItems 1
   */
  components: [Component, ...Component[]];
  /**
   * Explicit gallery selection. Omitted for legacy role-based selection. Originals and their evidence are never removed.
   */
  photo_selection?: {
    active_ids: Id[];
    main_id: Id | null;
  };
  /**
   * @minItems 0
   */
  assets: Asset[];
  /**
   * @minItems 0
   */
  evidence: Evidence[];
  /**
   * @minItems 0
   */
  analysis_runs: Run[];
  /**
   * @minItems 0
   */
  observations: Observation[];
  /**
   * @minItems 0
   */
  review_events: Decision[];
  /**
   * @maxItems 1000
   */
  visual_evidence?: {
    run_id: string;
    asset_id: string;
    pipeline_version: "surface-v1";
    source_image_id: string;
    surface_ids: string[];
  }[];
  /**
   * @maxItems 10000
   */
  visual_label_reviews?: {
    id: string;
    observation_id: string;
    asset_id: string;
    region_id: string | null;
    run_id: string;
    state: "KNOWN" | "UNKNOWN" | "NOT_VISIBLE" | "NOT_APPLICABLE" | "UNLABELED";
    label_source: "human_visual_review" | "product_metadata" | "image_text";
    actor_id: string;
    at: string;
  }[];
  cap_design_matches?: CapDesignMatch[];
  cap_design_reviews?: CapDesignReview[];
}
/**
 * This interface was referenced by `ClothingProfile`'s JSON-Schema
 * via the `definition` "component".
 */
export interface Component {
  component_id: Id;
  category:
    "saree" | "dupatta" | "kurta" | "blouse" | "lehenga" | "dress" | "bottom" | "jacket" | "fabric" | "unknown" | "cap";
  role: "primary" | "associated";
  label: Text;
  /**
   * @minItems 0
   */
  region_slots: {
    region_id: Id;
    kind:
      | "back"
      | "blouse_piece_section"
      | "body"
      | "border"
      | "collar"
      | "cuff"
      | "end_panel"
      | "front"
      | "hem"
      | "lining"
      | "neckline"
      | "pallu"
      | "panel"
      | "placket"
      | "selvedge"
      | "sleeve"
      | "surface"
      | "waistband"
      | "yoke"
      | "rear"
      | "side"
      | "top"
      | "crown"
      | "visor"
      | "closure"
      | "decoration"
      | "interior";
    label: Text;
  }[];
}
/**
 * This interface was referenced by `ClothingProfile`'s JSON-Schema
 * via the `definition` "asset".
 */
export interface Asset {
  asset_id: Id;
  kind: "image" | "document";
  origin: "store_capture" | "store_upload" | "supplier" | "manufacturer" | "customer" | "legacy_import";
  /**
   * @minItems 1
   */
  roles: [
    (
      | "overview"
      | "body_detail"
      | "border_detail"
      | "pallu"
      | "front"
      | "back"
      | "neckline_detail"
      | "sleeve_detail"
      | "hem_detail"
      | "blouse_piece"
      | "label"
      | "material_detail"
      | "measurement_reference"
      | "invoice"
      | "other"
      | "side"
      | "rear"
      | "top"
      | "interior"
      | "detail"
    ),
    ...(
      | "overview"
      | "body_detail"
      | "border_detail"
      | "pallu"
      | "front"
      | "back"
      | "neckline_detail"
      | "sleeve_detail"
      | "hem_detail"
      | "blouse_piece"
      | "label"
      | "material_detail"
      | "measurement_reference"
      | "invoice"
      | "other"
      | "side"
      | "rear"
      | "top"
      | "interior"
      | "detail"
    )[]
  ];
  /**
   * @minItems 0
   */
  component_ids: Id[];
  asset_version: Id;
}
/**
 * This interface was referenced by `ClothingProfile`'s JSON-Schema
 * via the `definition` "bbox".
 */
export interface Bbox {
  x: number;
  y: number;
  width: number;
  height: number;
}
/**
 * This interface was referenced by `ClothingProfile`'s JSON-Schema
 * via the `definition` "run".
 */
export interface Run {
  run_id: Id;
  /**
   * @minItems 1
   */
  asset_ids: [Id, ...Id[]];
  model_version: Id;
  prompt_version: Id;
  pipeline_version: Id;
  status: "queued" | "running" | "partial" | "completed" | "failed" | "cancelled";
  created_at: Timestamp;
}
/**
 * This interface was referenced by `ClothingProfile`'s JSON-Schema
 * via the `definition` "observation_base".
 */
export interface ObservationBase {
  observation_id: Id;
  target: Target;
  attribute_key:
    | "package.relationship"
    | "colour.primary"
    | "colour.secondary"
    | "colour.shade_label"
    | "colour.relationship_to_body"
    | "pattern.family"
    | "motif.family"
    | "motif.layout"
    | "motif.density"
    | "surface.sheen"
    | "surface.texture"
    | "surface.sheerness"
    | "work.appearance"
    | "work.technique"
    | "edge.finish"
    | "border.visual_width"
    | "saree.form"
    | "materials.fibre_composition"
    | "materials.fabric_name"
    | "materials.structure"
    | "trade.style_names"
    | "provenance.origin"
    | "provenance.loom_method"
    | "provenance.zari_composition"
    | "provenance.certification_text"
    | "dimensions.length"
    | "dimensions.width"
    | "dimensions.border_width"
    | "dimensions.weight"
    | "size.label"
    | "size.system"
    | "construction.stitching_status"
    | "silhouette.cut"
    | "neckline.shape"
    | "collar.type"
    | "sleeve.length"
    | "sleeve.style"
    | "closure.type"
    | "styling.occasions"
    | "care.instructions"
    | "cap.headwear_type"
    | "cap.style"
    | "cap.crown.structure"
    | "cap.crown.profile"
    | "cap.crown.shape"
    | "cap.panel_count"
    | "cap.visor.shape"
    | "cap.visor.length"
    | "cap.back.construction"
    | "cap.closure"
    | "cap.eyelets"
    | "cap.top_button"
    | "cap.construction.details"
    | "cap.sweatband"
    | "cap.colour.primary"
    | "cap.colour.secondary"
    | "cap.colour.crown"
    | "cap.colour.visor"
    | "cap.colour.artwork"
    | "cap.colour.distribution"
    | "cap.colour.contrast"
    | "cap.colour.saturation"
    | "cap.colour.palette"
    | "cap.pattern"
    | "cap.texture"
    | "cap.finish"
    | "cap.decoration.presence"
    | "cap.decoration.type"
    | "cap.decoration.technique"
    | "cap.decoration.placement"
    | "cap.decoration.coverage"
    | "cap.decoration.typography"
    | "cap.decoration.visible_text"
    | "cap.decoration.text_treatment"
    | "cap.decoration.composition"
    | "cap.decoration.complexity"
    | "cap.decoration.theme"
    | "cap.decoration.branding_prominence"
    | "cap.decoration.instances"
    | "cap.aesthetic.styles"
    | "cap.aesthetic.mood"
    | "cap.aesthetic.design_language"
    | "cap.aesthetic.density"
    | "cap.aesthetic.styling"
    | "cap.material.composition"
    | "cap.material.name"
    | "cap.size.label"
    | "cap.fit"
    | "cap.head_circumference_cm"
    | "cap.brand"
    | "cap.collection"
    | "cap.manufacturer"
    | "cap.country_of_origin"
    | "cap.official_colourway"
    | "cap.performance"
    | "cap.care"
    | "cap.dimensions_cm"
    | "cap.certifications";
  availability: "value" | "unknown" | "not_visible" | "not_applicable";
  value: unknown;
  basis:
    | "visual_inference"
    | "staff_observed"
    | "supplier_declared"
    | "manufacturer_declared"
    | "label_declared"
    | "measured"
    | "merchandiser_tagged"
    | "legacy_imported"
    | "unestablished";
  /**
   * @minItems 0
   */
  evidence_ids: Id[];
  confidence_band: ("low" | "medium" | "high") | null;
  producer: Producer;
  run_id: Id | null;
  created_at: Timestamp;
  raw_text: Text | null;
  supersedes_observation_id: Id | null;
  classification?: {
    taxonomy_id: string;
    taxonomy_version: string;
    question_version: string;
    knowledge_kind: "observable" | "calculated" | "inferred" | "supplied";
    ownership: "product" | "variant" | "photograph";
    confidence: number | null;
    confidence_calibrated: false;
    /**
     * @minItems 1
     */
    source_sha256s: [string, ...string[]];
    view_labels_verified: boolean;
    provider_request_ids: string[];
    status_reason: string | null;
    source_derivations?: {
      parent_sha256: string;
      derived_sha256: string;
      bbox: Bbox | null;
      recipe: string;
    }[];
  };
}
/**
 * This interface was referenced by `ClothingProfile`'s JSON-Schema
 * via the `definition` "target".
 */
export interface Target {
  component_id: Id;
  region_id: Id | null;
}
/**
 * This interface was referenced by `ClothingProfile`'s JSON-Schema
 * via the `definition` "producer".
 */
export interface Producer {
  kind: "model" | "user" | "import";
  actor_id: Id;
}
/**
 * This interface was referenced by `ClothingProfile`'s JSON-Schema
 * via the `definition` "decision".
 */
export interface Decision {
  decision_id: Id;
  sequence: number;
  action: "accept" | "reject" | "clear";
  target: Target;
  attribute_key:
    | "package.relationship"
    | "colour.primary"
    | "colour.secondary"
    | "colour.shade_label"
    | "colour.relationship_to_body"
    | "pattern.family"
    | "motif.family"
    | "motif.layout"
    | "motif.density"
    | "surface.sheen"
    | "surface.texture"
    | "surface.sheerness"
    | "work.appearance"
    | "work.technique"
    | "edge.finish"
    | "border.visual_width"
    | "saree.form"
    | "materials.fibre_composition"
    | "materials.fabric_name"
    | "materials.structure"
    | "trade.style_names"
    | "provenance.origin"
    | "provenance.loom_method"
    | "provenance.zari_composition"
    | "provenance.certification_text"
    | "dimensions.length"
    | "dimensions.width"
    | "dimensions.border_width"
    | "dimensions.weight"
    | "size.label"
    | "size.system"
    | "construction.stitching_status"
    | "silhouette.cut"
    | "neckline.shape"
    | "collar.type"
    | "sleeve.length"
    | "sleeve.style"
    | "closure.type"
    | "styling.occasions"
    | "care.instructions"
    | "cap.headwear_type"
    | "cap.style"
    | "cap.crown.structure"
    | "cap.crown.profile"
    | "cap.crown.shape"
    | "cap.panel_count"
    | "cap.visor.shape"
    | "cap.visor.length"
    | "cap.back.construction"
    | "cap.closure"
    | "cap.eyelets"
    | "cap.top_button"
    | "cap.construction.details"
    | "cap.sweatband"
    | "cap.colour.primary"
    | "cap.colour.secondary"
    | "cap.colour.crown"
    | "cap.colour.visor"
    | "cap.colour.artwork"
    | "cap.colour.distribution"
    | "cap.colour.contrast"
    | "cap.colour.saturation"
    | "cap.colour.palette"
    | "cap.pattern"
    | "cap.texture"
    | "cap.finish"
    | "cap.decoration.presence"
    | "cap.decoration.type"
    | "cap.decoration.technique"
    | "cap.decoration.placement"
    | "cap.decoration.coverage"
    | "cap.decoration.typography"
    | "cap.decoration.visible_text"
    | "cap.decoration.text_treatment"
    | "cap.decoration.composition"
    | "cap.decoration.complexity"
    | "cap.decoration.theme"
    | "cap.decoration.branding_prominence"
    | "cap.decoration.instances"
    | "cap.aesthetic.styles"
    | "cap.aesthetic.mood"
    | "cap.aesthetic.design_language"
    | "cap.aesthetic.density"
    | "cap.aesthetic.styling"
    | "cap.material.composition"
    | "cap.material.name"
    | "cap.size.label"
    | "cap.fit"
    | "cap.head_circumference_cm"
    | "cap.brand"
    | "cap.collection"
    | "cap.manufacturer"
    | "cap.country_of_origin"
    | "cap.official_colourway"
    | "cap.performance"
    | "cap.care"
    | "cap.dimensions_cm"
    | "cap.certifications";
  observation_id: Id | null;
  actor_user_id: Id;
  at: Timestamp;
}
/**
 * This interface was referenced by `ClothingProfile`'s JSON-Schema
 * via the `definition` "cap_design_match".
 */
export interface CapDesignMatch {
  run_id: Id;
  asset_id: Id;
  source_sha256: string;
  protocol: Id;
  gallery_version: Id;
  created_at: Timestamp;
  outcome: "suggested" | "manual_review" | "processing_error";
  suggested_product_id: Id | null;
  /**
   * @maxItems 5
   */
  candidates:
    | []
    | [CapCandidate]
    | [CapCandidate, CapCandidate]
    | [CapCandidate, CapCandidate, CapCandidate]
    | [CapCandidate, CapCandidate, CapCandidate, CapCandidate]
    | [CapCandidate, CapCandidate, CapCandidate, CapCandidate, CapCandidate];
}
/**
 * This interface was referenced by `ClothingProfile`'s JSON-Schema
 * via the `definition` "cap_candidate".
 */
export interface CapCandidate {
  product_id: Id;
  asset_id: Id;
  reference_sha256: string;
  title: Text;
  similarity: number;
  answer: "same_design" | "different_design" | "insufficient_visible_evidence" | "provider_error" | "unassessed";
  confidence: number | null;
  model: Id | null;
  http_status: number | null;
  input_tokens: number | null;
  output_tokens: number | null;
}
/**
 * This interface was referenced by `ClothingProfile`'s JSON-Schema
 * via the `definition` "cap_design_review".
 */
export interface CapDesignReview {
  run_id: Id;
  asset_id: Id;
  operation_id: Id;
  actor_user_id: Id;
  reviewed_at: Timestamp;
  product_id: Id | null;
}
/**
 * This interface was referenced by `ClothingProfile`'s JSON-Schema
 * via the `definition` "length".
 */
export interface Length {
  amount: number;
  unit: "mm" | "cm" | "m" | "inch" | "yard";
}
/**
 * This interface was referenced by `ClothingProfile`'s JSON-Schema
 * via the `definition` "weight".
 */
export interface Weight {
  amount: number;
  unit: "g" | "kg";
}
/**
 * This interface was referenced by `ClothingProfile`'s JSON-Schema
 * via the `definition` "composition".
 */
export interface Composition {
  /**
   * @minItems 1
   */
  constituents: [
    {
      fibre:
        | "silk"
        | "cotton"
        | "linen"
        | "wool"
        | "viscose"
        | "modal"
        | "lyocell"
        | "polyester"
        | "nylon"
        | "elastane"
        | "acrylic"
        | "other";
      percentage: number | null;
    },
    ...{
      fibre:
        | "silk"
        | "cotton"
        | "linen"
        | "wool"
        | "viscose"
        | "modal"
        | "lyocell"
        | "polyester"
        | "nylon"
        | "elastane"
        | "acrylic"
        | "other";
      percentage: number | null;
    }[]
  ];
  percentages_complete: boolean;
}

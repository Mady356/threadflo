/* Generated from canonical Smart Capture v1 JSON Schema. Do not edit. */

/**
 * This interface was referenced by `VisualProposal`'s JSON-Schema
 * via the `definition` "id".
 */
export type Id = string;
/**
 * This interface was referenced by `VisualProposal`'s JSON-Schema
 * via the `definition` "text".
 */
export type Text = string;
/**
 * This interface was referenced by `VisualProposal`'s JSON-Schema
 * via the `definition` "observation".
 */
export type Observation =
  | (ObservationBase & {
      attribute_key?: "colour.primary";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "colour.secondary";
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
      attribute_key?: "edge.finish";
      [k: string]: unknown;
    })
  | (ObservationBase & {
      attribute_key?: "border.visual_width";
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
    });
/**
 * This interface was referenced by `VisualProposal`'s JSON-Schema
 * via the `definition` "timestamp".
 */
export type Timestamp = string;

export interface VisualProposal {
  schema_version: "1.0.0";
  category_suggestion: {
    category:
      | "saree"
      | "dupatta"
      | "kurta"
      | "blouse"
      | "lehenga"
      | "dress"
      | "bottom"
      | "jacket"
      | "fabric"
      | "unknown"
      | "cap";
    /**
     * @minItems 1
     */
    evidence_ids: [Id, ...Id[]];
    confidence_band: ("low" | "medium" | "high") | null;
  } | null;
  /**
   * @minItems 0
   */
  evidence: ImageEvidence[];
  /**
   * @minItems 0
   */
  observations: Observation[];
  /**
   * @minItems 0
   */
  requested_views: {
    target: Target;
    role:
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
      | "material_detail";
    reason: Text;
  }[];
}
/**
 * This interface was referenced by `VisualProposal`'s JSON-Schema
 * via the `definition` "image_evidence".
 */
export interface ImageEvidence {
  evidence_id: Id;
  kind: "image_region";
  asset_id: Id;
  page_number: number | null;
  bbox: Bbox | null;
  description: Text;
}
/**
 * This interface was referenced by `VisualProposal`'s JSON-Schema
 * via the `definition` "bbox".
 */
export interface Bbox {
  x: number;
  y: number;
  width: number;
  height: number;
}
/**
 * This interface was referenced by `VisualProposal`'s JSON-Schema
 * via the `definition` "observation_base".
 */
export interface ObservationBase {
  target: Target;
  attribute_key:
    | "colour.primary"
    | "colour.secondary"
    | "colour.relationship_to_body"
    | "pattern.family"
    | "motif.family"
    | "motif.layout"
    | "motif.density"
    | "surface.sheen"
    | "surface.texture"
    | "surface.sheerness"
    | "work.appearance"
    | "edge.finish"
    | "border.visual_width"
    | "silhouette.cut"
    | "neckline.shape"
    | "collar.type"
    | "sleeve.length"
    | "sleeve.style"
    | "closure.type"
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
  /**
   * @minItems 0
   */
  evidence_ids: Id[];
  confidence_band: ("low" | "medium" | "high") | null;
  raw_text: Text | null;
}
/**
 * This interface was referenced by `VisualProposal`'s JSON-Schema
 * via the `definition` "target".
 */
export interface Target {
  component_id: Id;
  region_id: Id | null;
}
/**
 * This interface was referenced by `VisualProposal`'s JSON-Schema
 * via the `definition` "length".
 */
export interface Length {
  amount: number;
  unit: "mm" | "cm" | "m" | "inch" | "yard";
}
/**
 * This interface was referenced by `VisualProposal`'s JSON-Schema
 * via the `definition` "weight".
 */
export interface Weight {
  amount: number;
  unit: "g" | "kg";
}
/**
 * This interface was referenced by `VisualProposal`'s JSON-Schema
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

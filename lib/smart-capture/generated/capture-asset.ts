/* Generated from canonical Smart Capture v1 JSON Schema. Do not edit. */

/**
 * This interface was referenced by `CaptureAsset`'s JSON-Schema
 * via the `definition` "id".
 */
export type Id = string;
/**
 * This interface was referenced by `CaptureAsset`'s JSON-Schema
 * via the `definition` "timestamp".
 */
export type Timestamp = string;
/**
 * This interface was referenced by `CaptureAsset`'s JSON-Schema
 * via the `definition` "text".
 */
export type Text = string;

export interface CaptureAsset {
  schema_version: "1.0.0";
  asset_id: Id;
  organisation_id: Id;
  mode: "invoice" | "product";
  origin: "camera" | "upload" | "supplier" | "manufacturer" | "legacy_import";
  original: File;
  original_page_count: number | null;
  created_at: Timestamp;
  created_by_user_id: Id;
  /**
   * @minItems 0
   */
  derivatives: Derivative[];
  /**
   * @minItems 0
   */
  quality_findings: {
    task: "invoice_readability" | "garment_visibility" | "catalogue_presentation";
    issue:
      | "blur"
      | "clipped_content"
      | "perspective"
      | "reflection"
      | "shadow"
      | "underexposure"
      | "overexposure"
      | "low_detail"
      | "occlusion"
      | "multiple_garments"
      | "possible_wrong_variant"
      | "background_mask_error";
    severity: "info" | "warning" | "blocking_for_analysis";
    bbox: Bbox | null;
    message: Text;
  }[];
}
/**
 * This interface was referenced by `CaptureAsset`'s JSON-Schema
 * via the `definition` "file".
 */
export interface File {
  storage_key: Id;
  sha256: string;
  byte_size: number;
  mime_type: Id;
  width_px: number | null;
  height_px: number | null;
}
/**
 * This interface was referenced by `CaptureAsset`'s JSON-Schema
 * via the `definition` "derivative".
 */
export interface Derivative {
  derivative_id: Id;
  purpose: "oriented_source" | "document_scan" | "analysis" | "catalogue" | "thumbnail" | "evidence_crop";
  file: File;
  /**
   * @minItems 0
   */
  operations: (
    | "orientation"
    | "crop"
    | "perspective"
    | "deskew"
    | "resize"
    | "conservative_contrast"
    | "background_mask"
    | "colour_space_conversion"
    | "nonlinear_dewarp"
  )[];
  pipeline_version: Id;
  map_to_oriented_source: Mapping;
}
/**
 * This interface was referenced by `CaptureAsset`'s JSON-Schema
 * via the `definition` "mapping".
 */
export interface Mapping {
  kind: "identity" | "homography" | "dense_map" | "unavailable";
  matrix3x3: number[] | null;
  map_storage_key: Id | null;
  source_page_number: number | null;
  note: Text;
}
/**
 * This interface was referenced by `CaptureAsset`'s JSON-Schema
 * via the `definition` "bbox".
 */
export interface Bbox {
  x: number;
  y: number;
  width: number;
  height: number;
}

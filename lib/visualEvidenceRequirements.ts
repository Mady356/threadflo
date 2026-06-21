import type * as T from "@/lib/os-types";
import { normalizedProductType } from "@/lib/designDna";

export type VisualEvidenceRequirement = {
  id: string;
  label: string;
  typedMediaType: T.ProductMediaType;
  evidenceRole: string;
  requiredFor: "partial" | "strong" | "customer";
};

const commonTexture: VisualEvidenceRequirement = {
  id: "texture_close_up",
  label: "Texture close-up",
  typedMediaType: "texture_detail",
  evidenceRole: "texture_close_up",
  requiredFor: "strong",
};

export const getRequiredVisualEvidence = (productType: string): VisualEvidenceRequirement[] => {
  const type = normalizedProductType(productType);
  if (type === "Saree") {
    return [
      { id: "full_unfolded_photo", label: "Full unfolded saree photo", typedMediaType: "full_unfolded_photo", evidenceRole: "full_unfolded_photo", requiredFor: "strong" },
      { id: "border_close_up", label: "Border close-up", typedMediaType: "border_detail", evidenceRole: "border_close_up", requiredFor: "strong" },
      { id: "pallu_close_up", label: "Pallu close-up", typedMediaType: "pallu_detail", evidenceRole: "pallu_close_up", requiredFor: "strong" },
      { id: "body_motif_close_up", label: "Body / motif close-up", typedMediaType: "embroidery_detail", evidenceRole: "body_motif_close_up", requiredFor: "partial" },
      commonTexture,
      { id: "blouse_photo", label: "Blouse photo if included", typedMediaType: "blouse_detail", evidenceRole: "blouse_photo", requiredFor: "partial" },
    ];
  }
  if (type === "Lehenga" || type === "Ghagra Set") {
    return [
      { id: "full_set_photo", label: "Full set photo", typedMediaType: "full_set_photo", evidenceRole: "full_set_photo", requiredFor: "strong" },
      { id: "skirt_front", label: "Skirt front photo", typedMediaType: "skirt_front", evidenceRole: "skirt_front", requiredFor: "strong" },
      { id: "blouse_front", label: "Blouse front photo", typedMediaType: "blouse_front", evidenceRole: "blouse_front", requiredFor: "strong" },
      { id: "blouse_back", label: "Blouse back photo", typedMediaType: "blouse_back", evidenceRole: "blouse_back", requiredFor: "partial" },
      { id: "dupatta_detail", label: "Dupatta full/detail photo", typedMediaType: "dupatta_detail", evidenceRole: "dupatta_detail", requiredFor: "strong" },
      { id: "embroidery_close_up", label: "Embroidery close-up", typedMediaType: "embroidery_detail", evidenceRole: "embroidery_close_up", requiredFor: "strong" },
      { id: "border_panel_detail", label: "Border / panel detail", typedMediaType: "border_detail", evidenceRole: "border_panel_detail", requiredFor: "partial" },
      commonTexture,
    ];
  }
  if (type === "Fabric") {
    return [
      { id: "full_fabric_spread", label: "Full fabric spread", typedMediaType: "full_unfolded_photo", evidenceRole: "full_fabric_spread", requiredFor: "strong" },
      { id: "repeat_pattern", label: "Repeat pattern photo", typedMediaType: "repeat_pattern", evidenceRole: "repeat_pattern", requiredFor: "strong" },
      { id: "border_if_applicable", label: "Border photo if applicable", typedMediaType: "border_detail", evidenceRole: "border_if_applicable", requiredFor: "partial" },
      commonTexture,
      { id: "colour_reference", label: "Colour reference photo", typedMediaType: "colour_reference", evidenceRole: "colour_reference", requiredFor: "strong" },
    ];
  }
  if (type === "Suit") {
    return [
      { id: "full_suit_photo", label: "Full suit photo", typedMediaType: "full_set_photo", evidenceRole: "full_suit_photo", requiredFor: "strong" },
      { id: "kurta_front", label: "Kurta front", typedMediaType: "full_unfolded_photo", evidenceRole: "kurta_front", requiredFor: "strong" },
      { id: "dupatta_detail", label: "Dupatta detail if applicable", typedMediaType: "dupatta_detail", evidenceRole: "dupatta_detail", requiredFor: "partial" },
      { id: "bottom_detail", label: "Bottom detail if applicable", typedMediaType: "component_crop", evidenceRole: "bottom_detail", requiredFor: "partial" },
      { id: "neckline_sleeve_detail", label: "Neckline / sleeve detail", typedMediaType: "component_crop", evidenceRole: "neckline_sleeve_detail", requiredFor: "partial" },
      { id: "embroidery_print_close_up", label: "Embroidery / print close-up", typedMediaType: "embroidery_detail", evidenceRole: "embroidery_print_close_up", requiredFor: "strong" },
      commonTexture,
    ];
  }
  return [
    { id: "full_product_photo", label: "Full product photo", typedMediaType: "full_set_photo", evidenceRole: "full_product_photo", requiredFor: "strong" },
    commonTexture,
    { id: "detail_photo", label: "Important detail photo", typedMediaType: "component_crop", evidenceRole: "detail_photo", requiredFor: "partial" },
  ];
};

export const evidenceStatusFor = (requirement: VisualEvidenceRequirement, media: T.ProductMedia[]) => {
  const matching = media.filter((item) => item.evidence_role === requirement.evidenceRole || item.typed_media_type === requirement.typedMediaType);
  if (!matching.length) return { status: "missing" as const, media: [] };
  if (matching.some((item) => item.approval_status === "approved" || item.catalogue_approved)) return { status: "approved" as const, media: matching };
  if (matching.some((item) => item.approval_status === "rejected")) return { status: "rejected" as const, media: matching };
  if (matching.some((item) => item.approval_status === "needs_review")) return { status: "needs_review" as const, media: matching };
  return { status: "uploaded" as const, media: matching };
};


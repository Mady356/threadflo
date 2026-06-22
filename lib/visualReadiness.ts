import type * as T from "@/lib/os-types";
import { attributeValue, normalizedProductType } from "@/lib/visualFingerprint";
import { getCustomerFacingProductImage } from "@/lib/customerFacingImages";
import { evidenceStatusFor, getRequiredVisualEvidence } from "@/lib/visualEvidenceRequirements";

export type VisualFingerprintReadiness = {
  designCompletionPercent: number;
  designCompletion: "empty" | "draft" | "partial" | "mostly_complete" | "approved";
  visualEvidenceLevel: "none" | "weak" | "partial" | "strong" | "approved";
  catalogueReadiness: "not_started" | "photo_needed" | "pending_review" | "approved" | "rejected";
  customerFacingStatus: "hidden" | "needs_photo" | "needs_review" | "ready" | "approved";
  designGroundingStatus: "not_ready" | "described_only" | "partially_grounded" | "strongly_grounded" | "ready_for_review" | "approved_for_customer_facing";
  aiPreviewReadiness: "not_ready" | "described_only" | "partially_grounded" | "strongly_grounded" | "ready_for_review" | "approved_for_customer_facing";
  customerFacingReadiness: "hidden" | "needs_photo" | "needs_review" | "ready" | "approved";
  completedRequirements: string[];
  missingRequirements: string[];
  warnings: string[];
};

type Input = {
  product: T.Product;
  currentVersion: T.ProductVersion | null;
  attributes: T.ProductVisualAttribute[];
  components: T.ProductVisualComponent[];
  media: T.ProductMedia[];
  inventoryUnits: T.InventoryUnit[];
  qcRecords: T.QCRecord[];
};

export const getVisualFingerprintReadiness = ({ product, currentVersion, attributes, components, media, inventoryUnits, qcRecords }: Input): VisualFingerprintReadiness => {
  const completedRequirements: string[] = [];
  const missingRequirements: string[] = [];
  const warnings: string[] = [];
  const productType = attributeValue(attributes, "product_type", normalizedProductType(`${product.product_type} ${product.category} ${product.title}`));
  const requirements = getRequiredVisualEvidence(productType);
  const evidenceRows = requirements.map((requirement) => ({ requirement, result: evidenceStatusFor(requirement, media) }));
  const approvedEvidence = evidenceRows.filter((row) => row.result.status === "approved");
  const uploadedEvidence = evidenceRows.filter((row) => row.result.status !== "missing");
  const manualKeys = [
    "product_type",
    "category",
    "occasion",
    "fabric_type",
    "texture",
    "drape",
    "colour_family",
    "primary_colour",
    "work_type",
    "motif_type",
    "placement",
    "customer_facing_name",
  ];
  const filledManual = manualKeys.filter((key) => attributeValue(attributes, key, key === "category" ? product.category : ""));
  const hasProductType = Boolean(attributeValue(attributes, "product_type", normalizedProductType(`${product.product_type} ${product.category} ${product.title}`)));
  const hasCategory = Boolean(attributeValue(attributes, "category", product.category));
  const hasCoreColour = Boolean(attributeValue(attributes, "colour_family") || attributeValue(attributes, "primary_colour") || product.color_note);
  const hasCoreFabric = Boolean(attributeValue(attributes, "fabric_type") || product.product_type?.toLowerCase().includes("fabric"));
  const hasCoreWork = Boolean(attributeValue(attributes, "work_type") || attributeValue(attributes, "motif_type"));
  const coreVisualDescriptionComplete = hasProductType && hasCategory && hasCoreColour && hasCoreFabric && hasCoreWork;
  filledManual.forEach((key) => completedRequirements.push(key.replaceAll("_", " ")));
  manualKeys.filter((key) => !filledManual.includes(key)).slice(0, 6).forEach((key) => missingRequirements.push(key.replaceAll("_", " ")));
  evidenceRows.forEach((row) => {
    if (row.result.status === "approved" || row.result.status === "uploaded" || row.result.status === "needs_review") completedRequirements.push(row.requirement.label);
    else missingRequirements.push(row.requirement.label);
  });
  if (components.length) completedRequirements.push("Component breakdown");
  else missingRequirements.push("Component breakdown");

  const manualScore = Math.min(filledManual.length / manualKeys.length, 1) * 45;
  const evidenceScore = requirements.length ? Math.min((uploadedEvidence.length + approvedEvidence.length) / (requirements.length * 2), 1) * 35 : 0;
  const componentScore = Math.min(components.length / 3, 1) * 10;
  const approvalScore = attributes.some((item) => item.approved) || components.some((item) => item.approved) ? 10 : 0;
  const designCompletionPercent = Math.round(manualScore + evidenceScore + componentScore + approvalScore);
  const designCompletion: VisualFingerprintReadiness["designCompletion"] =
    designCompletionPercent === 0 ? "empty" :
    designCompletionPercent < 35 ? "draft" :
    designCompletionPercent < 70 ? "partial" :
    designCompletionPercent < 95 ? "mostly_complete" :
    "approved";

  const visualEvidenceLevel: VisualFingerprintReadiness["visualEvidenceLevel"] =
    approvedEvidence.length === requirements.length && requirements.length > 0 ? "approved" :
    requirements.filter((row) => row.requiredFor === "strong").every((requirement) => evidenceRows.find((row) => row.requirement.id === requirement.id)?.result.status === "approved") ? "strong" :
    uploadedEvidence.length >= Math.max(2, Math.ceil(requirements.length * 0.35)) ? "partial" :
    uploadedEvidence.length > 0 ? "weak" :
    "none";

  const hasManualDescription = filledManual.length >= 3;
  const hasApprovedCatalogue = getCustomerFacingProductImage(media).status === "available";
  const strongRequirementsApproved = requirements
    .filter((requirement) => requirement.requiredFor === "strong")
    .every((requirement) => evidenceRows.find((row) => row.requirement.id === requirement.id)?.result.status === "approved");
  let designGroundingStatus: VisualFingerprintReadiness["designGroundingStatus"] = "not_ready";
  if (hasApprovedCatalogue) designGroundingStatus = "approved_for_customer_facing";
  else if (coreVisualDescriptionComplete && visualEvidenceLevel === "approved") designGroundingStatus = "ready_for_review";
  else if (coreVisualDescriptionComplete && strongRequirementsApproved) designGroundingStatus = "strongly_grounded";
  else if (hasManualDescription && visualEvidenceLevel === "partial") designGroundingStatus = "partially_grounded";
  else if (hasManualDescription) designGroundingStatus = "described_only";

  const hasPrice = inventoryUnits.some((unit) => unit.product_id === product.id && Number(unit.selling_price || 0) > 0);
  const hasStock = inventoryUnits.some((unit) => unit.product_id === product.id && unit.quantity > 0 && unit.status !== "sold");
  const hasOpenQc = qcRecords.some((record) => record.product_id === product.id && record.resolution_status === "open");
  const readyForSale = ["ready", "active", "ready_for_sale"].includes(product.status) || currentVersion?.stage === "ready_for_sale";
  const imageState = getCustomerFacingProductImage(media);
  const hasCatalogueCandidate = media.some((item) => ["final_catalogue_photo", "catalogue_candidate", "ai_preview"].includes(item.typed_media_type || ""));
  const catalogueReadiness: VisualFingerprintReadiness["catalogueReadiness"] =
    imageState.status === "available" ? "approved" :
    imageState.status === "pending_review" ? "pending_review" :
    imageState.status === "rejected" ? "rejected" :
    hasCatalogueCandidate ? "pending_review" :
    hasManualDescription || readyForSale ? "photo_needed" :
    "not_started";
  let customerFacingReadiness: VisualFingerprintReadiness["customerFacingReadiness"] = "hidden";
  if (!readyForSale || hasOpenQc || product.status === "sold") customerFacingReadiness = "hidden";
  else if (imageState.status === "photo_needed" || imageState.status === "rejected") customerFacingReadiness = "needs_photo";
  else if (imageState.status === "pending_review") customerFacingReadiness = "needs_review";
  else if (hasPrice && hasStock) customerFacingReadiness = "approved";
  else customerFacingReadiness = "needs_review";

  if (hasManualDescription && visualEvidenceLevel === "none") warnings.push("Manual details are filled, but visual evidence is missing.");
  if (hasManualDescription && !coreVisualDescriptionComplete) warnings.push("Core colour, fabric, and work fields are needed before strong grounding.");
  if (uploadedEvidence.length && approvedEvidence.length < uploadedEvidence.length) warnings.push("Some visual evidence still needs approval.");
  if (imageState.status !== "available") warnings.push("Operational photos are internal until a catalogue photo or future preview is approved.");
  if (hasOpenQc) warnings.push("Unresolved QC issue blocks customer-facing readiness.");
  if (!hasPrice) warnings.push("Selling price is missing.");

  return {
    designCompletionPercent,
    designCompletion,
    visualEvidenceLevel,
    catalogueReadiness,
    customerFacingStatus: customerFacingReadiness,
    designGroundingStatus,
    aiPreviewReadiness: designGroundingStatus,
    customerFacingReadiness,
    completedRequirements: Array.from(new Set(completedRequirements)).slice(0, 10),
    missingRequirements: Array.from(new Set(missingRequirements)).slice(0, 12),
    warnings,
  };
};

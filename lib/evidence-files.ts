import type * as T from "@/lib/os-types";
import type { EvidenceApprovalStatus, EvidenceFile, EvidenceType } from "@/lib/os-foundation-types";
import { getCustomerFacingProductImage } from "@/lib/customerFacingImages";

const CUSTOMER_FACING_TYPES = new Set<EvidenceType>(["catalogue_photo", "catalogue_candidate"]);

const mediaPurposeToEvidenceType = (purpose?: T.MediaPurpose | null, typed?: T.ProductMediaType | null): EvidenceType => {
  if (typed === "final_catalogue_photo") return "catalogue_photo";
  if (typed === "catalogue_candidate" || typed === "ai_preview") return "catalogue_candidate";
  if (purpose === "invoice") return "supplier_invoice";
  if (purpose === "inward_photo") return "intake_photo";
  if (purpose === "job_issue") return "job_issue_slip";
  if (purpose === "job_receive") return "job_receive_photo";
  if (purpose === "alteration") return "alteration_photo";
  if (typed === "qc_photo") return "qc_photo";
  return "other";
};

const approvalFromMedia = (media: T.ProductMedia): EvidenceApprovalStatus => {
  if (media.approval_status === "approved" || media.catalogue_approved) return "approved";
  if (media.approval_status === "rejected") return "rejected";
  return "pending";
};

export function productMediaToEvidenceFile(media: T.ProductMedia, businessId: string): EvidenceFile {
  const evidenceType = mediaPurposeToEvidenceType(media.purpose, media.typed_media_type);
  const customerVisible = Boolean(
    media.customer_facing
    || media.catalogue_approved
    || CUSTOMER_FACING_TYPES.has(evidenceType),
  ) && approvalFromMedia(media) === "approved";

  return {
    id: media.id,
    business_id: businessId,
    file_url: media.media_url,
    file_name: media.caption || null,
    file_type: media.media_type,
    mime_type: media.media_type,
    linked_record_type: media.related_record_type || "product_media",
    linked_record_id: media.related_record_id || media.product_id || media.id,
    linked_product_passport_id: media.product_id || null,
    uploaded_by_user_id: media.uploaded_by,
    uploaded_at: media.uploaded_at,
    evidence_type: evidenceType,
    approval_status: approvalFromMedia(media),
    customer_visible: customerVisible,
    notes: media.notes || null,
  };
}

export function getEvidenceForRecord(evidenceFiles: EvidenceFile[], recordType: string, recordId: string) {
  return evidenceFiles.filter((file) => file.linked_record_type === recordType && file.linked_record_id === recordId);
}

export function getEvidenceForProduct(evidenceFiles: EvidenceFile[], productPassportId: string) {
  return evidenceFiles.filter((file) => file.linked_product_passport_id === productPassportId);
}

export function getCustomerFacingProductImageFromEvidence(evidenceFiles: EvidenceFile[]) {
  const media = evidenceFiles
    .filter((file) => file.customer_visible && file.approval_status === "approved" && CUSTOMER_FACING_TYPES.has(file.evidence_type))
    .map((file) => ({
      id: file.id,
      product_id: file.linked_product_passport_id,
      media_type: "image" as const,
      media_url: file.file_url,
      purpose: "catalog" as T.MediaPurpose,
      typed_media_type: file.evidence_type === "catalogue_photo" ? "final_catalogue_photo" as T.ProductMediaType : "catalogue_candidate" as T.ProductMediaType,
      approval_status: "approved" as const,
      customer_facing: true,
      catalogue_approved: true,
      uploaded_by: file.uploaded_by_user_id || "system",
      uploaded_at: file.uploaded_at,
      notes: file.notes || "",
    }));
  return getCustomerFacingProductImage(media);
}

export function evidenceFromProductMedia(media: T.ProductMedia[], businessId: string) {
  return media.map((row) => productMediaToEvidenceFile(row, businessId));
}

export function isCustomerFacingEvidence(file: EvidenceFile) {
  return file.customer_visible && file.approval_status === "approved" && CUSTOMER_FACING_TYPES.has(file.evidence_type);
}

import type * as T from "@/lib/os-types";

export type CustomerFacingImageResult = {
  imageUrl: string | null;
  status: "available" | "photo_needed" | "pending_review" | "rejected";
  reason: string;
  media: T.ProductMedia | null;
};

const approvedCustomerPhoto = (item: T.ProductMedia) =>
  (item.approval_status === "approved" || item.catalogue_approved) &&
  (item.customer_facing || item.catalogue_approved);

export const getCustomerFacingProductImage = (media: T.ProductMedia[]): CustomerFacingImageResult => {
  const orderedTypes: T.ProductMediaType[] = ["final_catalogue_photo", "catalogue_candidate", "ai_preview"];
  for (const type of orderedTypes) {
    const found = media.find((item) => item.typed_media_type === type && approvedCustomerPhoto(item));
    if (found) {
      return { imageUrl: found.media_url, status: "available", reason: "Approved customer-facing image", media: found };
    }
  }
  const pending = media.find((item) => ["final_catalogue_photo", "catalogue_candidate", "ai_preview"].includes(item.typed_media_type || "") && item.approval_status !== "rejected");
  if (pending) return { imageUrl: null, status: "pending_review", reason: "Catalogue image needs review", media: pending };
  const rejected = media.find((item) => ["final_catalogue_photo", "catalogue_candidate", "ai_preview"].includes(item.typed_media_type || "") && item.approval_status === "rejected");
  if (rejected) return { imageUrl: null, status: "rejected", reason: "Catalogue image was rejected", media: rejected };
  return { imageUrl: null, status: "photo_needed", reason: "Catalogue photo needed", media: null };
};

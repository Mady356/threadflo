import type { PurchasePhoto } from "@/lib/threadflo/purchase-photo-outbox";
import type { CapturePurpose } from "./photo-quality";
export function isDesignDetail(row: Pick<PurchasePhoto, "productPhoto">) {
  return row.productPhoto?.capturePurpose === "design_detail";
}
/** Existing generic role; this does not identify a border, material or component. */
export function captureRole(
  purpose: CapturePurpose,
  overviewRole = "overview",
) {
  return purpose === "design_detail" ? "material_detail" : overviewRole;
}

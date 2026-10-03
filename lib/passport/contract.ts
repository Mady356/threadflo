import type { PassportData } from "./shared";
import { validateProductKnowledge } from "./resolved";
import { validateProductMedia } from "./media";

/** Lightweight response validation. Full vocabulary validation stays server-side. */
export function validatePassportData(value: unknown): PassportData {
  const v = value as PassportData;
  if (
    !v ||
    !v.product ||
    typeof v.product.id !== "string" ||
    typeof v.product.title !== "string" ||
    typeof v.product.entity !== "string" ||
    typeof v.canEdit !== "boolean" ||
    !Array.isArray(v.profiles)
  )
    throw Error("Product response is unavailable. Retry loading the product.");
  for (const p of v.profiles)
    if (
      typeof p.id !== "string" ||
      !["design", "variant", "lot", "piece"].includes(p.scope)
    )
      throw Error("Invalid product scope");
  if (
    v.profile &&
    (!v.profiles.some((p) => p.id === v.profile!.profile_id) ||
      !Number.isInteger(v.profile.revision) ||
      v.profile.subject.item_id !== v.product.id ||
      !Array.isArray(v.profile.observations) ||
      !Array.isArray(v.profile.review_events))
  )
    throw Error("Product profile scope mismatch");
  if (v.gallery) validateProductMedia(v.gallery);
  if (v.knowledge) {
    validateProductKnowledge(v.knowledge);
    if (v.knowledge.scope && v.knowledge.scope.item_id !== v.product.id)
      throw Error("Knowledge belongs to another product");
  }
  if (
    v.analysis &&
    (typeof v.analysis.id !== "string" ||
      typeof v.analysis.status !== "string" ||
      !Number.isInteger(v.analysis.revision))
  )
    throw Error("Invalid analysis state");
  return v;
}

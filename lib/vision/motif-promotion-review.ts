import { randomUUID } from "node:crypto";
import { applyPassportReview, type PassportEdit } from "@/lib/server/passport-review";
import { acceptedProjection, targetKey, validateTarget, type ClothingProfile } from "@/lib/smart-capture/validation";
import type { Target } from "@/lib/smart-capture/generated/clothing-profile";
import { PROMOTABLE, promotableValues, promotionTarget, type Promotion } from "@/lib/vision/motif-promotion";

// Server-side Passport operations for Phase 6B. Every write is built by the existing applyPassportReview, unmodified.

export class PromotionInputError extends Error {}

/** Checks the human-chosen field and value against the vocabulary, the profile's component/region, and the full Passport validation. */
export function validatePromotion(profile: ClothingProfile, target: Target, attribute: string, value: unknown, actor: string) {
  if (!(PROMOTABLE as readonly string[]).includes(attribute)) throw new PromotionInputError("This attribute cannot be promoted from motif evidence.");
  const allowed = promotableValues(attribute);
  if (!Array.isArray(value) || !value.length || value.length > 12 || new Set(value).size !== value.length || !value.every(item => typeof item === "string" && allowed.includes(item)))
    throw new PromotionInputError("Choose values from the existing vocabulary for this attribute.");
  if (!target || typeof target.component_id !== "string" || !target.component_id || (target.region_id !== null && typeof target.region_id !== "string"))
    throw new PromotionInputError("Choose the garment part and region this value applies to.");
  try {
    validateTarget(profile, target, attribute, true);
    // Dry run of the real Passport review on the current document: the same validation the eventual write will face.
    applyPassportReview(profile, { operationId: randomUUID(), revision: profile.revision, edits: [promotionEdit(target, attribute, value, "dry run")] }, actor, new Date().toISOString());
  } catch (error) {
    throw new PromotionInputError(error instanceof Error ? error.message : "The value does not fit this Passport profile.");
  }
}

export function promotionEdit(target: Target, attribute: string, value: unknown, note: string): PassportEdit {
  return { action: "set", target, attribute, value, availability: "value", basis: "staff_observed", note };
}

export function currentAccepted(profile: ClothingProfile, target: Target, attribute: string) {
  const observation = acceptedProjection(profile).get(targetKey(target, attribute));
  return observation ? { observationId: observation.observation_id, value: observation.value } : null;
}

/** The approval's Passport review: one staff-observed value accepted by the approver, keyed to the promotion so a retry replays. */
export function promotionReview(profile: ClothingProfile, promotion: Promotion, actor: string, at: string) {
  const note = `Promoted from reviewed motif evidence. Promotion ${promotion.id}; Phase 6A decision ${promotion.link_decision_id}; motif identity ${promotion.identity_id}; requested by ${promotion.requested_by}. Value chosen by people from the vocabulary; not a model result.`;
  return applyPassportReview(profile, { operationId: promotion.id, revision: profile.revision, edits: [promotionEdit(promotionTarget(promotion), promotion.attribute_key, promotion.proposed_value, note)] }, actor, at);
}

/** A compensating Passport review that restores the value accepted before the promotion, or clears the field if there was none.
 *  Refused once anything else has changed the field: that needs a person to reconcile it in the Passport. */
export function reversalReview(profile: ClothingProfile, promotion: Promotion, appliedObservationId: string, actor: string, at: string, operationId = randomUUID()) {
  const target = promotionTarget(promotion);
  if (currentAccepted(profile, target, promotion.attribute_key)?.observationId !== appliedObservationId)
    throw new PromotionInputError("This field changed after the promotion. Reconcile it in the Passport instead of reversing.");
  const prior = promotion.prior_observation_id && profile.observations.some(item => item.observation_id === promotion.prior_observation_id) ? promotion.prior_observation_id : null;
  const edit: PassportEdit = prior ? { action: "accept", target, attribute: promotion.attribute_key, observationId: prior } : { action: "clear", target, attribute: promotion.attribute_key };
  return { operationId, ...applyPassportReview(profile, { operationId, revision: profile.revision, edits: [edit] }, actor, at) };
}

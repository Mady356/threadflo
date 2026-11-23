import vocabulary from "@/lib/smart-capture/contracts/clothing-vocabulary.v1.json";
import type { Target } from "@/lib/smart-capture/generated/clothing-profile";

// Phase 6B: a person promotes a schema-valid Product Passport value from an effective Phase 6A product link. Values are chosen by people
// from the existing vocabulary; the motif identity UUID and its working name are never values. Application goes through applyPassportReview
// (see motif-promotion-review.ts). This file is safe to import in the browser.

export function motifPromotionEnabled() {
  return process.env.THREADFLO_MOTIF_ATTRIBUTE_PROMOTION === "1";
}

// Phase 6B reads Phase 4 identities and Phase 6A links, so it is usable only when all three flags are on.
export function motifPromotionAvailable() {
  return motifPromotionEnabled() && process.env.THREADFLO_MOTIF_COMMERCE === "1" && process.env.THREADFLO_MOTIF_IDENTITIES === "1";
}
// Visual pattern and motif-shape fields that accept a staff_observed basis and apply to every garment category and region.
// Not promotable: motif.layout and motif.density (arrangement and density vary by garment region and cut, not by the drawing), work.*
// (appearance is not technique), colour (needs calibration), dimensions, fibre, supplier specifications, prices and stock settings.
export const PROMOTABLE = ["motif.family", "pattern.family"] as const;
export type PromotableAttribute = (typeof PROMOTABLE)[number];

export function promotableValues(attribute: string) {
  const definition = vocabulary.attributes.find(item => item.key === attribute);
  return ((definition?.values || []) as string[]).filter(value => value !== "other");
}

export type PromotionEvent = {
  id: string; sequence: number; state: "requested" | "approved" | "rejected" | "applied" | "stale" | "reversed"; reason: string | null;
  actor_id: string; actor_role: string; profile_revision_before: number | null; profile_revision_after: number | null;
  passport_operation_id: string | null; observation_id: string | null; created_at: string;
};
export type Promotion = {
  id: string; entity_id: string; product_id: string; profile_id: string; link_decision_id: string; identity_id: string; association_id: string; reference_id: string;
  evidence: Record<string, unknown>; target_component_id: string; target_region_id: string | null; attribute_key: PromotableAttribute; proposed_value: string[];
  prior_observation_id: string | null; prior_value: unknown; profile_revision: number; requested_by: string; requested_role: string; rationale: string; requested_at: string;
  events: PromotionEvent[]; link_check: string; profile_revision_now: number | null;
  // The observation the Passport accepts today for this exact profile, part, region and attribute (server-derived with acceptedProjection).
  // null: nothing accepted; undefined: the profile could not be read, so an applied value cannot be confirmed.
  accepted_observation_now?: string | null;
};

export type PromotionStatus = "requested" | "rejected" | "stale" | "applied" | "needs_review" | "superseded" | "reversed";

/** The recorded state, plus what has changed since: a pending request whose evidence or Passport moved on is stale (approval records it);
 *  an applied value that a person later replaced or cleared is superseded; an applied value still accepted but whose evidence is no
 *  longer valid needs review. Nothing is ever restored or removed automatically. */
export function promotionStatus(promotion: Promotion): { status: PromotionStatus; reason: string | null } {
  const latest = promotion.events.at(-1);
  if (!latest) return { status: "stale", reason: "history_missing" };
  if (latest.state === "requested") {
    if (promotion.link_check !== "eligible") return { status: "stale", reason: promotion.link_check };
    if (promotion.profile_revision_now !== promotion.profile_revision) return { status: "stale", reason: "passport_changed" };
    return { status: "requested", reason: null };
  }
  if (latest.state === "applied") {
    // Only this field matters: unrelated Passport revisions leave the promoted observation accepted.
    if (promotion.accepted_observation_now === undefined) return { status: "needs_review", reason: "passport_unavailable" };
    if (promotion.accepted_observation_now !== latest.observation_id) return { status: "superseded", reason: promotion.accepted_observation_now === null ? "cleared_since_promotion" : "changed_since_promotion" };
    if (promotion.link_check !== "eligible") return { status: "needs_review", reason: promotion.link_check };
    return { status: "applied", reason: null };
  }
  if (latest.state === "approved") return { status: "stale", reason: "history_incomplete" };
  return { status: latest.state, reason: latest.state === "stale" || latest.state === "rejected" ? latest.reason : null };
}

export function promotionTarget(promotion: Pick<Promotion, "target_component_id" | "target_region_id">): Target {
  return { component_id: promotion.target_component_id, region_id: promotion.target_region_id };
}


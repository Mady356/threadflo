import { PROMOTABLE, promotableValues, promotionStatus, type Promotion, type PromotionEvent } from "@/lib/vision/motif-promotion";

// Clearly synthetic: no business product, Passport or reviewer. Statuses come from the real promotionStatus.
const event = (sequence: number, state: PromotionEvent["state"], actor_role: string, reason: string | null, at: string): PromotionEvent => ({
  id: `synthetic-event-${sequence}-${state}`, sequence, state, reason, actor_id: `synthetic-${actor_role}`, actor_role, profile_revision_before: 3, profile_revision_after: state === "applied" ? 4 : null,
  passport_operation_id: null, observation_id: state === "applied" ? "synthetic-observation" : null, created_at: at,
});

export function syntheticPromotionView(productId: string) {
  const base = { entity_id: "synthetic-branch", product_id: productId, profile_id: "synthetic-profile", link_decision_id: "d1", identity_id: "y", association_id: "by", reference_id: "b", evidence: {}, requested_by: "synthetic-purchase", requested_role: "purchase", link_check: "eligible", profile_revision_now: 4 };
  const applied = (id: string, component: string, region: string, attribute: Promotion["attribute_key"], value: string[], observation: string, patch: Partial<Promotion>): Promotion => ({
    ...base, id, target_component_id: component, target_region_id: region, attribute_key: attribute, proposed_value: value, prior_observation_id: null, prior_value: null, profile_revision: 3,
    rationale: "Same peacock drawing", requested_at: "2026-01-03T10:00:00.000Z", accepted_observation_now: observation,
    events: [event(1, "requested", "purchase", "Same peacock drawing", "2026-01-03T10:00:00.000Z"), event(2, "approved", "manager", "Checked the crop against the saree", "2026-01-03T12:00:00.000Z"), { ...event(3, "applied", "manager", null, "2026-01-03T12:00:00.000Z"), observation_id: observation }],
    ...patch,
  });
  // product-1: applied and still accepted, plus a request waiting for review. product-2: a person later replaced the promoted value.
  // product-3 (its Phase 6A link now needs review): an applied value whose evidence changed, still accepted, flagged for review.
  const byProduct: Record<string, Promotion[]> = {
    "product-1": [
      applied("synthetic-promotion-1", "saree", "body", "motif.family", ["bird"], "synthetic-observation", {}),
      { ...base, id: "synthetic-promotion-2", target_component_id: "saree", target_region_id: "pallu", attribute_key: "pattern.family", proposed_value: ["figurative"], prior_observation_id: "synthetic-prior", prior_value: ["floral"], profile_revision: 4, rationale: "Peacocks repeat across the pallu", requested_at: "2026-01-04T09:00:00.000Z",
        events: [event(1, "requested", "purchase", "Peacocks repeat across the pallu", "2026-01-04T09:00:00.000Z")] },
    ],
    "product-2": [applied("synthetic-promotion-3", "saree", "body", "motif.family", ["bird"], "synthetic-promoted-2", { accepted_observation_now: "synthetic-later-human-value" })],
    "product-3": [applied("synthetic-promotion-4", "saree", "border_1", "pattern.family", ["figurative"], "synthetic-promoted-3", { link_check: "evidence_ineligible" })],
  };
  const promotions = (byProduct[productId] || []).map(promotion => ({ ...promotion, product_id: productId }));
  return {
    entityId: "synthetic-branch",
    profiles: [{
      id: "synthetic-profile", line: "main", revision: 4, subject: { scope: "variant", variant: "synthetic-maroon", lot: null, piece: null },
      components: [{ component_id: "saree", category: "saree", role: "primary", regions: [{ region_id: "body", kind: "body" }, { region_id: "border_1", kind: "border" }, { region_id: "pallu", kind: "pallu" }] }],
      accepted: [{ componentId: "saree", regionId: "body", attribute: "motif.family", observationId: "synthetic-observation", value: ["bird"] }, { componentId: "saree", regionId: "pallu", attribute: "pattern.family", observationId: "synthetic-prior", value: ["floral"] }],
    }],
    promotions: promotions.map(promotion => ({ ...promotion, derived: promotionStatus(promotion) })),
    attributes: PROMOTABLE.map(key => ({ key, values: promotableValues(key) })),
    viewer: { userId: "synthetic-reviewer", canRequest: true, canReview: true },
  };
}

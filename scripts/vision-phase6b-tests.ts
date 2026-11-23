import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { passportFixture } from "./passport-tests";
import { acceptedProjection, targetKey } from "../lib/smart-capture/validation";
import { applyPassportReview } from "../lib/server/passport-review";
import { PROMOTABLE, motifPromotionEnabled, promotableValues, promotionStatus, type Promotion } from "../lib/vision/motif-promotion";
import { PromotionInputError, currentAccepted, promotionReview, reversalReview, validatePromotion } from "../lib/vision/motif-promotion-review";

const body = { component_id: "saree", region_id: "body" };
const promotion = (patch: Partial<Promotion> = {}): Promotion => ({
  id: "70000000-0000-4000-8000-000000000001", entity_id: "e", product_id: "p", profile_id: "40000000-0000-4000-8000-000000000007", link_decision_id: "d", identity_id: "i",
  association_id: "a", reference_id: "r", evidence: {}, target_component_id: "saree", target_region_id: "body", attribute_key: "motif.family", proposed_value: ["bird"],
  prior_observation_id: null, prior_value: null, profile_revision: 1, requested_by: "requester", requested_role: "purchase", rationale: "Same drawing", requested_at: "2026-11-01T00:00:00Z",
  events: [{ id: "ev1", sequence: 1, state: "requested", reason: "Same drawing", actor_id: "requester", actor_role: "purchase", profile_revision_before: 1, profile_revision_after: null, passport_operation_id: null, observation_id: null, created_at: "2026-11-01T00:00:00Z" }],
  link_check: "eligible", profile_revision_now: 1, ...patch,
});

async function main() {
  delete process.env.THREADFLO_MOTIF_ATTRIBUTE_PROMOTION;
  process.env.THREADFLO_MOTIF_COMMERCE = "1";
  assert.equal(motifPromotionEnabled(), false);
  delete process.env.THREADFLO_MOTIF_COMMERCE;
  console.log("PASS Phase 6B flag is off by default and separate from the Phase 6A flag");

  assert.deepEqual([...PROMOTABLE], ["motif.family", "pattern.family"]);
  assert.equal(promotableValues("motif.family").includes("other"), false);
  assert.ok(promotableValues("motif.family").includes("bird") && promotableValues("pattern.family").includes("figurative"));
  const profile = passportFixture();
  validatePromotion(profile, body, "motif.family", ["bird", "floral"], "reviewer");
  validatePromotion(profile, { component_id: "saree", region_id: null }, "pattern.family", ["stripes"], "reviewer");
  const refused: [object, string, unknown][] = [
    [body, "colour.primary", ["red"]], [body, "motif.layout", ["grid"]], [body, "work.technique", ["embroidery"]], [body, "materials.fibre_composition", ["silk"]],
    [body, "motif.family", ["70000000-0000-4000-8000-000000000099"]], [body, "motif.family", ["Synthetic peacock"]], [body, "motif.family", ["other"]], [body, "motif.family", []],
    [body, "motif.family", ["bird", "bird"]], [body, "motif.family", "bird"], [body, "pattern.family", ["solid", "floral"]],
    [{ component_id: "saree", region_id: "sleeve" }, "motif.family", ["bird"]], [{ component_id: "blouse", region_id: null }, "motif.family", ["bird"]], [{ component_id: "", region_id: null }, "motif.family", ["bird"]],
  ];
  for (const [target, attribute, value] of refused) assert.throws(() => validatePromotion(profile, target as never, attribute, value, "reviewer"), PromotionInputError, `${attribute} ${JSON.stringify(value)} ${JSON.stringify(target)}`);
  console.log("PASS only vocabulary values for motif.family and pattern.family on a real component and region of the profile pass; UUIDs, names, other fields and invalid combinations are refused");

  const applied = promotionReview(profile, promotion(), "reviewer", "2026-11-02T00:00:00Z");
  const observation = acceptedProjection(applied.document).get(targetKey(body, "motif.family"))!;
  assert.deepEqual([observation.value, observation.basis, observation.producer.kind, observation.producer.actor_id, applied.document.revision], [["bird"], "staff_observed", "user", "reviewer", profile.revision + 1]);
  assert.ok(applied.document.review_events.at(-1)!.decision_id.startsWith("passport:70000000-0000-4000-8000-000000000001:"));
  assert.throws(() => promotionReview(applied.document, promotion(), "reviewer", "2026-11-03T00:00:00Z"), /different choices/, "an applied promotion's Passport operation can never be applied again on a later revision");
  assert.throws(() => promotionReview(applied.document, promotion({ proposed_value: ["leaf"] }), "reviewer", "2026-11-03T00:00:00Z"), /different choices/);
  const reversed = reversalReview(applied.document, promotion(), observation.observation_id, "manager", "2026-11-04T00:00:00Z");
  assert.equal(currentAccepted(reversed.document, body, "motif.family"), null, "no prior value: the field is cleared");
  const humanAccepted = applyPassportReview(profile, { operationId: "70000000-0000-4000-8000-000000000002", revision: profile.revision, edits: [{ action: "accept", target: body, attribute: "motif.family", observationId: "obs_motif" }] }, "manager", "2026-11-01T12:00:00Z").document;
  const withPrior = promotionReview(humanAccepted, promotion({ prior_observation_id: "obs_motif" }), "reviewer", "2026-11-02T00:00:00Z").document;
  const promotedId = currentAccepted(withPrior, body, "motif.family")!.observationId;
  assert.equal(currentAccepted(reversalReview(withPrior, promotion({ prior_observation_id: "obs_motif" }), promotedId, "manager", "2026-11-04T00:00:00Z").document, body, "motif.family")!.observationId, "obs_motif");
  const changed = applyPassportReview(withPrior, { operationId: "70000000-0000-4000-8000-000000000003", revision: withPrior.revision, edits: [{ action: "accept", target: body, attribute: "motif.family", observationId: "obs_motif" }] }, "manager", "2026-11-05T00:00:00Z").document;
  assert.throws(() => reversalReview(changed, promotion({ prior_observation_id: "obs_motif" }), promotedId, "manager", "2026-11-06T00:00:00Z"), /Reconcile it in the Passport/);
  console.log("PASS approval and reversal are ordinary Passport reviews: staff-observed, attributable, replay-safe, and reversal refuses a field that changed since");

  const event = (state: Promotion["events"][number]["state"], reason: string | null = null, observation_id: string | null = null) => ({ ...promotion().events[0], id: state, sequence: 2, state, reason, observation_id });
  const appliedEvents = [...promotion().events, event("applied", null, "obs-promoted")];
  assert.deepEqual(promotionStatus(promotion()), { status: "requested", reason: null });
  assert.deepEqual(promotionStatus(promotion({ profile_revision_now: 2 })), { status: "stale", reason: "passport_changed" });
  assert.deepEqual(promotionStatus(promotion({ link_check: "link_needs_review" })), { status: "stale", reason: "link_needs_review" });
  assert.deepEqual(promotionStatus(promotion({ events: appliedEvents, profile_revision_now: 7, accepted_observation_now: "obs-promoted" })), { status: "applied", reason: null }, "unrelated Passport revisions do not matter");
  assert.deepEqual(promotionStatus(promotion({ events: appliedEvents, accepted_observation_now: "obs-later" })), { status: "superseded", reason: "changed_since_promotion" });
  assert.deepEqual(promotionStatus(promotion({ events: appliedEvents, accepted_observation_now: null })), { status: "superseded", reason: "cleared_since_promotion" });
  assert.deepEqual(promotionStatus(promotion({ events: appliedEvents, accepted_observation_now: "obs-promoted", link_check: "evidence_ineligible" })), { status: "needs_review", reason: "evidence_ineligible" });
  assert.deepEqual(promotionStatus(promotion({ events: appliedEvents, accepted_observation_now: "obs-later", link_check: "evidence_ineligible" })), { status: "superseded", reason: "changed_since_promotion" }, "a value people already replaced is not reported as applied");
  assert.deepEqual(promotionStatus(promotion({ events: appliedEvents })), { status: "needs_review", reason: "passport_unavailable" }, "an unreadable Passport never confirms an applied value");
  assert.deepEqual(promotionStatus(promotion({ events: [...promotion().events, event("rejected", "Not the same")] })), { status: "rejected", reason: "Not the same" });
  assert.deepEqual(promotionStatus(promotion({ events: [...promotion().events, event("reversed", "Wrong")], link_check: "evidence_ineligible" })), { status: "reversed", reason: null });
  // The same field through the real Passport projection: an unrelated edit keeps it, a replacement or a clear supersedes it.
  const promotedNow = currentAccepted(applied.document, body, "motif.family")!.observationId;
  const unrelated = applyPassportReview(applied.document, { operationId: "70000000-0000-4000-8000-000000000004", revision: applied.document.revision, edits: [{ action: "accept", target: { component_id: "saree", region_id: "pallu" }, attribute: "pattern.family", observationId: "obs_pallu" }] }, "manager", "2026-11-05T00:00:00Z").document;
  const replaced = applyPassportReview(applied.document, { operationId: "70000000-0000-4000-8000-000000000005", revision: applied.document.revision, edits: [{ action: "accept", target: body, attribute: "motif.family", observationId: "obs_motif" }] }, "manager", "2026-11-05T00:00:00Z").document;
  const cleared = applyPassportReview(applied.document, { operationId: "70000000-0000-4000-8000-000000000006", revision: applied.document.revision, edits: [{ action: "clear", target: body, attribute: "motif.family" }] }, "manager", "2026-11-05T00:00:00Z").document;
  const statusAfter = (document: typeof unrelated) => promotionStatus(promotion({ events: [...promotion().events, event("applied", null, promotedNow)], profile_revision_now: document.revision, accepted_observation_now: currentAccepted(document, body, "motif.family")?.observationId ?? null })).status;
  assert.deepEqual([statusAfter(unrelated), statusAfter(replaced), statusAfter(cleared)], ["applied", "superseded", "superseded"]);
  console.log("PASS status follows the Passport's accepted value: unrelated edits keep it applied, a replacement or clear supersedes it, and stale evidence on a still-accepted value needs review");

  const files = ["../lib/vision/motif-promotion.ts", "../lib/vision/motif-promotion-review.ts", "../lib/server/motif-promotions.ts", "../app/api/vision/motif-promotions/route.ts", "../components/vision/motif-promotion/MotifPromotion.tsx"];
  for (const file of files) {
    const source = await readFile(new URL(file, import.meta.url), "utf8");
    assert.equal(/\.(insert|update|upsert|delete)\(/.test(source), false, file);
    assert.equal(/from\(["'](products|sale_entries|sales_\w+|inventory_\w+|purchase_\w+|tally\w*|product_knowledge\w*)/.test(source), false, file);
    assert.equal(/cosine|similarity\s*[:=]|kind:\s*["']model/i.test(source), false, file);
    assert.equal(/save_clothing_profile/.test(source), false, `${file} must not save a Passport outside the transactional promotion function`);
  }
  const server = await readFile(new URL("../lib/server/motif-promotions.ts", import.meta.url), "utf8");
  assert.deepEqual([...new Set([...server.matchAll(/rpc\("([a-z_]+)"/g)].map(match => match[1]))].sort(), ["decide_motif_attribute_promotion", "read_motif_attribute_promotions", "request_motif_attribute_promotion"]);
  assert.ok(server.includes("passportProfile(") && server.includes("passportAccess("), "authorization reuses the Passport's own access checks");
  const sql = (await readFile(new URL("../supabase/migrations/113_vision_attribute_promotions.sql", import.meta.url), "utf8")).replace(/^\s*--.*$/gm, "");
  assert.equal(/\b(insert into|update|delete from)\s+(public\.)?(products|sale_entries|sales_\w+|inventory_\w+|purchase_\w+|tally\w*|clothing_profiles|vision_product_motif_decisions)\b/i.test(sql), false);
  assert.ok(sql.includes("public.save_clothing_profile(p_business, h.profile_id, h.profile_revision, doc)"), "the Passport is written only through the existing revision-checked save");
  console.log("PASS the Phase 6B code path writes Passports only through applyPassportReview and save_clothing_profile, with no operational write and no model acceptance");
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});

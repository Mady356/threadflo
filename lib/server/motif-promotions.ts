import { AuthError } from "./auth";
import { passportDatabase } from "./passport-database";
import { passportAccess, passportProfile } from "./shared-passport";
import type { OperationalActor } from "./operational/authz";
import { validateProfile } from "@/lib/smart-capture/validation";
import { PROMOTABLE, motifPromotionAvailable, promotableValues, promotionStatus, promotionTarget, type Promotion } from "@/lib/vision/motif-promotion";
import { PromotionInputError, currentAccepted, promotionReview, reversalReview, validatePromotion } from "@/lib/vision/motif-promotion-review";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REQUESTERS = ["owner", "admin", "manager", "staff", "purchase"];
const GOVERNORS = ["owner", "admin", "manager"];

function enabled() {
  // Phase 6B reads Phase 4 identities and Phase 6A links, so all three must be on.
  if (!motifPromotionAvailable()) throw new AuthError("Motif attribute promotion is not enabled.", 404);
}

function fail(error: { message?: string } | null) {
  if (!error) return;
  const message = error.message || "";
  const ineligible = /promotion_ineligible:([a-z_]+)/.exec(message);
  if (ineligible) throw new AuthError(`The product link no longer supports a promotion (${ineligible[1].replace(/_/g, " ")}).`, 409);
  if (/promotion_denied/.test(message)) throw new AuthError("Your role cannot make this promotion decision.", 403);
  if (/promotion_self_review/.test(message)) throw new AuthError("Someone other than the requester must review this promotion.", 403);
  if (/promotion_not_independent/.test(message)) throw new AuthError("The person who approved the product link cannot also approve this promotion.", 403);
  if (/promotion_open/.test(message)) throw new AuthError("A request for this field is already waiting for review.", 409);
  if (/promotion_reconcile/.test(message)) throw new AuthError("This field changed after the promotion. Reconcile it in the Passport instead of reversing.", 409);
  if (/promotion_conflict|idempotency_conflict|duplicate key/.test(message)) throw new AuthError("This promotion or Passport changed after you opened it. Reload and review again.", 409);
  if (/promotion_scope/.test(message)) throw new AuthError("This promotion or profile is outside your branch.", 404);
  if (/promotion_value|promotion_input|promotion_document/.test(message)) throw new AuthError("Invalid promotion request.", 400);
  throw new AuthError("Promotions could not be read or saved.", 503);
}

async function rpc(name: string, args: Record<string, unknown>) {
  const { data, error } = await passportDatabase().rpc(name, args);
  fail(error);
  return data;
}

function text(value: unknown, max: number) {
  return typeof value === "string" && value.trim() && value.length <= max ? value.trim() : null;
}

async function readPromotion(actor: OperationalActor, entityId: string, promotionId: string) {
  const rows = await rpc("read_motif_attribute_promotions", { p_business: actor.businessId, p_group: actor.businessGroupId, p_actor: actor.userId, p_role: actor.role, p_entity: entityId, p_product: null, p_promotion: promotionId }) as Promotion[];
  if (!rows[0]) throw new AuthError("This promotion is outside your branch.", 404);
  return rows[0];
}

// entityId may be empty when opened from the Product Passport: the product's current branch is used.
export async function readMotifPromotions(actor: OperationalActor, query: { entityId: string; productId: string }) {
  enabled();
  if ((query.entityId && !UUID.test(query.entityId)) || !UUID.test(query.productId)) throw new AuthError("Open a branch and a product first.", 400);
  const { product, canEdit } = await passportAccess(actor, query.productId);
  if (query.entityId && product.current_entity_id !== query.entityId) throw new AuthError("This product is now held by another branch. Promote it from that branch.", 409);
  query = { ...query, entityId: product.current_entity_id };
  const documents = new Map<string, ReturnType<typeof validateProfile>>();
  const rows = await passportDatabase().from("clothing_profiles").select("id,line_id,revision,document")
    .eq("business_id", actor.businessId).eq("entity_id", query.entityId).eq("target_type", "product").eq("target_id", query.productId).order("id").limit(101);
  if (rows.error) throw new AuthError("Passport profiles could not be read.", 503);
  if ((rows.data || []).length > 100) throw new AuthError("Too many scoped profiles for this product.", 409);
  const profiles = (rows.data || []).map((row: { id: string; line_id: string; revision: number; document: unknown }) => {
    const profile = validateProfile(row.document);
    documents.set(row.id, profile);
    const components = profile.components.map(component => ({ component_id: component.component_id, category: component.category, role: component.role, regions: component.region_slots.map(region => ({ region_id: region.region_id, kind: region.kind })) }));
    const accepted = components.flatMap(component => [null, ...component.regions.map(region => region.region_id)].flatMap(regionId => PROMOTABLE.map(attribute => {
      const current = currentAccepted(profile, { component_id: component.component_id, region_id: regionId }, attribute);
      return current ? { componentId: component.component_id, regionId, attribute, ...current } : null;
    }))).filter(Boolean);
    return { id: row.id, line: row.line_id, revision: row.revision, subject: { scope: profile.subject.scope, variant: profile.subject.variant_id, lot: profile.subject.lot_id, piece: profile.subject.piece_id }, components, accepted };
  });
  const promotions = (await rpc("read_motif_attribute_promotions", { p_business: actor.businessId, p_group: actor.businessGroupId, p_actor: actor.userId, p_role: actor.role, p_entity: query.entityId, p_product: query.productId, p_promotion: null }) as Promotion[])
    .map(promotion => {
      const document = documents.get(promotion.profile_id);
      const accepted_observation_now = document ? currentAccepted(document, promotionTarget(promotion), promotion.attribute_key)?.observationId ?? null : undefined;
      return { ...promotion, accepted_observation_now, derived: promotionStatus({ ...promotion, accepted_observation_now }) };
    });
  return {
    entityId: query.entityId,
    profiles,
    promotions,
    attributes: PROMOTABLE.map(key => ({ key, values: promotableValues(key) })),
    viewer: { userId: actor.userId, canRequest: canEdit && REQUESTERS.includes(actor.role), canReview: canEdit && GOVERNORS.includes(actor.role) },
  };
}

export async function requestMotifPromotion(actor: OperationalActor, body: Record<string, unknown>) {
  enabled();
  const entityId = String(body.entityId || ""), productId = String(body.productId || ""), profileId = String(body.profileId || ""), decisionId = String(body.decisionId || "");
  const key = String(body.idempotencyKey || ""), rationale = text(body.rationale, 280), target = body.target as { componentId?: unknown; regionId?: unknown } | undefined;
  if (![entityId, productId, profileId, decisionId].every(value => UUID.test(value)) || key.length < 8 || key.length > 160 || !rationale || !target || typeof target.componentId !== "string" || (target.regionId !== null && typeof target.regionId !== "string"))
    throw new AuthError("Invalid promotion request. Choose a profile, a garment part and a reason.", 400);
  const { product, row, profile, canEdit } = await passportProfile(actor, productId, profileId);
  if (!canEdit || !REQUESTERS.includes(actor.role)) throw new AuthError("Product attribute changes are not permitted for your role in this branch.", 403);
  if (product.current_entity_id !== entityId) throw new AuthError("This product is now held by another branch.", 409);
  if (row.revision !== profile.revision) throw new AuthError("This Passport profile is inconsistent. Reload it.", 409);
  const passportTarget = { component_id: target.componentId, region_id: (target.regionId as string | null) || null };
  try {
    validatePromotion(profile, passportTarget, String(body.attribute), body.value, actor.userId);
  } catch (error) {
    if (error instanceof PromotionInputError) throw new AuthError(error.message, 400);
    throw error;
  }
  // The current value comes from the stored profile at the pinned revision, never from the client.
  const prior = currentAccepted(profile, passportTarget, String(body.attribute));
  return rpc("request_motif_attribute_promotion", {
    p_business: actor.businessId, p_group: actor.businessGroupId, p_actor: actor.userId, p_role: actor.role, p_entity: entityId, p_key: key,
    p_input: { decisionId, productId, profileId, profileRevision: row.revision, componentId: passportTarget.component_id, regionId: passportTarget.region_id, attribute: body.attribute, value: body.value, priorObservationId: prior?.observationId || null, priorValue: prior?.value ?? null, rationale },
  });
}

export async function decideMotifPromotion(actor: OperationalActor, body: Record<string, unknown>) {
  enabled();
  const entityId = String(body.entityId || ""), promotionId = String(body.promotionId || ""), expectedEventId = String(body.expectedEventId || ""), action = String(body.action || "");
  const key = String(body.idempotencyKey || ""), rationale = text(body.rationale, 280);
  if (![entityId, promotionId, expectedEventId].every(value => UUID.test(value)) || !["approve", "reject", "reverse"].includes(action) || key.length < 8 || key.length > 160 || !rationale)
    throw new AuthError("Invalid promotion decision. A reason is required.", 400);
  const promotion = await readPromotion(actor, entityId, promotionId);
  const { product, canEdit } = await passportAccess(actor, promotion.product_id);
  if (!canEdit || !GOVERNORS.includes(actor.role)) throw new AuthError("Only an owner, admin or manager with item editing rights in this branch can review promotions.", 403);
  const input: Record<string, unknown> = { promotionId, action, expectedEventId, rationale };
  const at = new Date().toISOString();
  if (action === "approve" && product.current_entity_id === promotion.entity_id) {
    const { row, profile } = await passportProfile(actor, promotion.product_id, promotion.profile_id);
    // On a changed Passport no document is built; the database records the request as stale instead of applying it.
    if (row.revision === promotion.profile_revision && profile.revision === row.revision) input.document = promotionReview(profile, promotion, actor.userId, at).document;
  }
  const applied = promotion.events.at(-1);
  // Anything else is either a replay (the database returns the saved result) or a conflict (the database refuses it).
  if (action === "reverse" && applied?.state === "applied" && applied.observation_id) {
    const { row, profile } = await passportProfile(actor, promotion.product_id, promotion.profile_id);
    try {
      const reversal = reversalReview(profile, promotion, applied.observation_id, actor.userId, at);
      Object.assign(input, { document: reversal.document, operationId: reversal.operationId, documentRevision: row.revision });
    } catch (error) {
      if (error instanceof PromotionInputError) throw new AuthError(error.message, 409);
      throw error;
    }
  }
  return rpc("decide_motif_attribute_promotion", { p_business: actor.businessId, p_group: actor.businessGroupId, p_actor: actor.userId, p_role: actor.role, p_entity: entityId, p_key: key, p_input: input });
}

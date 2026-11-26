import assert from "node:assert/strict";

// Integration audit: every Vision server entry point refuses with 404 before touching the database unless its own flag and the flags of
// the phases it reads are on. No backend is configured here, so a gate that let a call through would fail differently (not 404).
const FLAGS = ["THREADFLO_GUIDED_CAPTURE", "THREADFLO_REGION_SPECIALISTS", "THREADFLO_MOTIF_GALLERY", "THREADFLO_MOTIF_IDENTITIES", "THREADFLO_VISION_EVALUATION", "THREADFLO_MOTIF_COMMERCE", "THREADFLO_MOTIF_ATTRIBUTE_PROMOTION"] as const;
const UUID = "00000000-0000-4000-8000-000000000001";
const actor = { userId: UUID, businessId: UUID, businessGroupId: UUID, role: "owner", isDemo: true } as never;

function only(...on: (typeof FLAGS)[number][]) {
  for (const flag of FLAGS) delete process.env[flag];
  for (const flag of on) process.env[flag] = "1";
}
async function gated(name: string, call: () => Promise<unknown>) {
  await assert.rejects(call(), (error: { status?: number; message?: string }) => { assert.equal(error.status, 404, `${name}: ${error.message}`); return true; }, name);
}

async function main() {
  for (const key of ["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "THREADFLO_PASSPORT_TEST_DATABASE_URL"]) delete process.env[key];
  const sessions = await import("../lib/server/vision-capture-session");
  const regions = await import("../lib/server/vision-regions");
  const specialists = await import("../lib/server/region-specialists");
  const gallery = await import("../lib/server/motif-gallery");
  const identities = await import("../lib/server/motif-identities");
  const commerce = await import("../lib/server/motif-commerce");
  const promotions = await import("../lib/server/motif-promotions");
  const evaluation = await import("../lib/server/verified-evaluation");

  only();
  for (const flag of FLAGS) assert.equal(process.env[flag], undefined);
  const capture = { entity: UUID, mode: "product", targetType: "draft", targetId: "draft-1", idempotencyKey: "flag-test-key" } as never;
  await gated("open session", () => sessions.openSession(actor, capture));
  await gated("session status", () => sessions.sessionStatus(actor, UUID));
  await gated("attach", () => sessions.attachSessionAsset(actor, UUID, 1, UUID, "overview"));
  await gated("submit", () => sessions.submitSession(actor, UUID, 1));
  await gated("review", () => sessions.reviewSession(actor, UUID, 1, "reviewed", [] as never));
  await gated("abandon", () => sessions.abandonSession(actor, UUID, 1));
  await gated("regions", () => regions.listRegions(actor, UUID));
  await gated("specialists", () => specialists.listSpecialistEvidence(actor, UUID));
  await gated("gallery", () => gallery.listMotifGallery(actor, UUID));
  await gated("revoke crop", () => gallery.revokeMotifReference(actor, { referenceId: UUID }));
  await gated("identities", () => identities.readMotifIdentities(actor, UUID));
  await gated("commerce", () => commerce.readMotifCommerce(actor, { entityId: UUID, identityId: UUID, from: "2026-01-01", to: "2026-01-31" }));
  await gated("promotion", () => promotions.readMotifPromotions(actor, { entityId: UUID, productId: UUID }));
  await gated("evaluation", () => evaluation.evaluateVerifiedManifest(actor, UUID, "manifest"));
  console.log("PASS with every flag at its default (unset), all Vision server entry points refuse with 404, including the Phase 1 session API");

  // Partial configurations: a phase stays closed while a phase it reads is off.
  only("THREADFLO_REGION_SPECIALISTS", "THREADFLO_MOTIF_GALLERY", "THREADFLO_MOTIF_IDENTITIES", "THREADFLO_VISION_EVALUATION", "THREADFLO_MOTIF_COMMERCE", "THREADFLO_MOTIF_ATTRIBUTE_PROMOTION");
  await gated("session without guided capture", () => sessions.openSession(actor, capture));
  await gated("submit without guided capture", () => sessions.submitSession(actor, UUID, 1));
  only("THREADFLO_MOTIF_COMMERCE");
  await gated("commerce read without identities", () => commerce.readMotifCommerce(actor, { entityId: UUID, identityId: UUID, from: "2026-01-01", to: "2026-01-31" }));
  await gated("link decision without identities", () => commerce.decideProductMotifLink(actor, { entityId: UUID, idempotencyKey: "flag-test-key", state: "proposed", productId: UUID, identityId: UUID, associationId: UUID }));
  only("THREADFLO_MOTIF_ATTRIBUTE_PROMOTION", "THREADFLO_MOTIF_COMMERCE");
  await gated("promotion without identities", () => promotions.requestMotifPromotion(actor, {}));
  only("THREADFLO_MOTIF_ATTRIBUTE_PROMOTION", "THREADFLO_MOTIF_IDENTITIES");
  await gated("promotion without commerce", () => promotions.decideMotifPromotion(actor, {}));
  only("THREADFLO_VISION_EVALUATION");
  await gated("evaluation without identities", () => evaluation.evaluateVerifiedManifest(actor, UUID, "manifest"));
  console.log("PASS partial configurations stay closed: sessions need guided capture, commerce and its link decisions need identities, promotion needs identities and commerce, and evaluation needs identities");
  only();
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});

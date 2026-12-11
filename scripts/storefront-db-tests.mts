/** Persistence/isolation tests use a labelled verifier double; the separate browser suite is the task oracle. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { startCluster, PLATFORM, migrationFiles, migrationText } from "./security-pg17-harness";
import { seedStorefront, owner, entity, otherEntity, foreign, salesperson } from "./storefront-setup";
import { seedPhase1, branch as passportBranch, product as passportProduct, profileId, fixtureId } from "./intelligence-phase1-fixture";
import { readStorefrontProductEvidence } from "../lib/server/storefront-product-evidence";
import type { VerificationReport } from "../lib/intelligence/storefront/types";
import type { EvaluationRunner } from "../lib/server/storefront";

const active = await startCluster("threadflo_intelligence_redesign_test");
if (typeof active === "string") throw new Error(active);
process.env.THREADFLO_INTELLIGENCE_TEST_DATABASE_URL = `postgresql://postgres@127.0.0.1:${active.port}/threadflo_intelligence_redesign_test`;
process.env.THREADFLO_STOREFRONT_FIXTURES = "1";
const { intelligenceLocalDB, closeIntelligenceDB } = await import("../lib/server/intelligence-database");
const { investigateStorefront, storefrontChoices, storefrontDetail, reviewStorefront, verifyStorefront, storefrontPreview } = await import("../lib/server/storefront");
const db = intelligenceLocalDB()!;
const results: { name: string; passed: boolean }[] = [];
const test = async (name: string, work: () => Promise<void>) => { await work(); results.push({ name, passed: true }); console.log(`PASS ${name}`); };
const fakeVerifier: EvaluationRunner = async ({ plan, bundle }): Promise<VerificationReport> => ({
  schemaVersion: 1, evaluatedAt: new Date().toISOString(), evidenceFingerprint: plan.evidenceFingerprint,
  originalVersion: plan.original.version, proposedVersion: plan.proposed?.version ?? null,
  original: ["desktop", "mobile"].map(viewport => ({ viewport: viewport as "desktop" | "mobile", version: "original", taskCompleted: false, interactions: 1,
    actions: [{ action: "database verifier double", target: "local fixture", visibleText: "Synthetic verification double; no browser exercised", pageState: bundle.revision, success: true }],
    checks: [{ key: "page_content", label: "Storage verifier double only", passed: true, detail: "Actual browser content is checked separately." }], durationMs: 1 })),
  proposed: plan.proposed ? ["desktop", "mobile"].map(viewport => ({ viewport: viewport as "desktop" | "mobile", version: "proposed", taskCompleted: true, interactions: 1,
    actions: [], checks: [], durationMs: 1 })) : [],
  checks: [{ key: "database-double", label: "Storage test double only", passed: true, detail: "Browser correctness is checked by the independent inspection suite." }],
  passed: true, commercialImpact: "not_measured", remainingUncertainty: ["This storage test deliberately does not run a browser."],
});
const input = (pageId = "fit-measured-product", objective = "Can a shopper determine whether this cap fits a 60 cm head?") => ({ pageId, objective, requestId: randomUUID(), entryPoint: "shopping_task" });
const rejectStatus = (status: number) => (error: unknown) => (error as { status?: number }).status === status;
try {
  await active.client.query(PLATFORM);
  for (const file of await migrationFiles(true)) await active.client.query(await migrationText(file));
  await seedStorefront(db);
  await seedPhase1(db);
  const originalCatalogue = await storefrontChoices(owner, entity);
  assert.equal(originalCatalogue.pages.length, 11);
  const before = await db.query("select (select count(*) from products) products,(select count(*) from inventory_units) units,(select count(*) from sale_entries) sales");
  let investigation: Awaited<ReturnType<typeof storefrontDetail>>;

  await test("Actual shared Passport reader preserves reviewed source evidence without inventing measurements", async () => {
    const result = await readStorefrontProductEvidence(owner, { entity: passportBranch, productId: passportProduct,
      variantId: fixtureId(11), colourwayId: fixtureId(12), profileId });
    assert.equal(result.native.product.bundle.profile?.revision, 7);
    assert.equal(result.measurements.status, "missing");
    assert.equal(result.availability.value, null); assert.equal(result.price.minor, null);
    await assert.rejects(readStorefrontProductEvidence(owner, { entity, productId: passportProduct, variantId: fixtureId(11), colourwayId: fixtureId(12), profileId }), rejectStatus(403));
  });

  await test("Durable same-request/content deduplication under concurrent calls", async () => {
    const request = input();
    const [a, b] = await Promise.all([investigateStorefront(owner, entity, request, fakeVerifier), investigateStorefront(owner, entity, request, fakeVerifier)]);
    assert.equal(a.id, b.id);
    investigation = await storefrontDetail(owner, entity, a.id);
    assert.equal(investigation.status, "ready");
    assert.ok(investigation.plan.proposed);
    assert.deepEqual(investigation.history.map(e => e.event), ["investigation_started", "original_observed", "verified"]);
    const repeated = await investigateStorefront(owner, entity, { ...request, requestId: randomUUID() }, fakeVerifier);
    assert.equal(repeated.id, investigation.id);
    assert.equal(repeated.revision, investigation.revision);
    await assert.rejects(investigateStorefront(owner, entity, { ...request, objective: "Find an adjustable cap" }, fakeVerifier), rejectStatus(409));
  });
  await test("Business/store/role isolation and fresh permission checks", async () => {
    await assert.rejects(storefrontChoices(foreign, entity), rejectStatus(403));
    await assert.rejects(storefrontDetail(owner, otherEntity, investigation.id), rejectStatus(404));
    await assert.rejects(storefrontChoices(salesperson, entity), rejectStatus(403));
    await db.query("insert into entity_access(user_id,company_entity_id,permissions) values($1,$2,'{\"view\":false}')", [owner.userId, entity]);
    await assert.rejects(reviewStorefront(owner, entity, { id: investigation.id, revision: investigation.revision, decision: "accept", requestId: randomUUID() }), rejectStatus(403));
    await db.query("delete from entity_access where user_id=$1 and company_entity_id=$2", [owner.userId, entity]);
    const tx = await db.connect();
    try { await tx.query("begin"); await tx.query("set local role authenticated"); await assert.rejects(tx.query("select * from storefront_fixture.investigations"), { code: "42501" }); }
    finally { await tx.query("rollback"); tx.release(); }
  });
  await test("Optimistic review concurrency, exact replay and original restoration", async () => {
    const command = { id: investigation.id, revision: investigation.revision, decision: "accept", requestId: randomUUID() };
    const commands = [command, { ...command, requestId: randomUUID() }];
    const concurrent = await Promise.allSettled(commands.map(entry => reviewStorefront(owner, entity, entry)));
    assert.equal(concurrent.filter(r => r.status === "fulfilled").length, 1);
    const accepted = await reviewStorefront(owner, entity, commands[concurrent.findIndex(result => result.status === "fulfilled")]);
    assert.equal(accepted.status, "accepted"); assert.equal(accepted.activeVersion, "proposed");
    const afterReplay = await storefrontDetail(owner, entity, investigation.id);
    assert.equal(afterReplay.revision, accepted.revision);
    const restored = await reviewStorefront(owner, entity, { id: accepted.id, revision: accepted.revision, decision: "restore", requestId: randomUUID() });
    assert.equal(restored.status, "restored"); assert.equal(restored.activeVersion, "original");
    assert.deepEqual(await storefrontPreview(owner, entity, accepted.id, "original"), investigation.plan.original);
    assert.equal((await db.query("select count(*)::int n from intelligence_audit where record_id=$1", [accepted.id])).rows[0].n, 2);
    await assert.rejects(db.query("update storefront_fixture.events set event='rewritten' where investigation_id=$1", [accepted.id]), /append only/);
  });
  await test("Read-only inspection persists observations without an editable proposal", async () => {
    const result = await investigateStorefront(owner, entity, { ...input(), readOnly: true }, fakeVerifier);
    assert.equal(result.readOnly, true); assert.equal(result.plan.proposed, null); assert.deepEqual(result.plan.operations, []);
    await assert.rejects(reviewStorefront(owner, entity, { id: result.id, revision: result.revision, decision: "accept", requestId: randomUUID() }), rejectStatus(409));
  });
  await test("An old inspection cannot overwrite a concurrent rejection or acceptance", async () => {
    for (const decision of ["reject", "accept"] as const) {
      let entered!: () => void, release!: () => void;
      const started = new Promise<void>(resolve => { entered = resolve; });
      const barrier = new Promise<void>(resolve => { release = resolve; });
      const request = input("fit-measured-product", `Can a shopper determine whether this cap fits a 60 cm head? Concurrent ${decision} review.`);
      const running = investigateStorefront(owner, entity, request, async options => { entered(); await barrier; return fakeVerifier(options); });
      await started;
      const { rows: [receipt] } = await db.query("select investigation_id from storefront_fixture.receipts where business_id=$1 and entity_id=$2 and request_id=$3", [owner.businessId, entity, request.requestId]);
      let current = await storefrontDetail(owner, entity, receipt.investigation_id);
      if (decision === "accept") current = await verifyStorefront(owner, entity, current.id, fakeVerifier);
      const reviewed = await reviewStorefront(owner, entity, { id: current.id, revision: current.revision, decision, requestId: randomUUID() });
      release();
      await assert.rejects(running, rejectStatus(409));
      const retained = await storefrontDetail(owner, entity, current.id);
      assert.equal(retained.status, decision === "accept" ? "accepted" : "rejected");
      assert.equal(retained.revision, reviewed.revision);
      assert.equal(retained.history.at(-1)?.event, `preview_${decision}`);
      assert.ok(!retained.history.some(event => event.event === "inspection_interrupted"));
    }
  });
  await test("Evidence changes make a preview stale while retaining its original source snapshot", async () => {
    const detail = await investigateStorefront(owner, entity, input("discovery-mobile-collection", "Find an adjustable cap available to purchase on mobile"), fakeVerifier);
    assert.ok(detail.plan.proposed);
    await db.query("update storefront_fixture.catalogues set bundle=jsonb_set(bundle,'{revision}','\"new evidence revision\"') where business_id=$1 and entity_id=$2 and page_id=$3", [owner.businessId, entity, detail.pageId]);
    const stale = await storefrontDetail(owner, entity, detail.id);
    assert.equal(stale.stale, true); assert.equal(stale.evidenceRevision, detail.evidenceRevision);
    assert.equal(stale.currentEvidenceRevision, "new evidence revision");
    await assert.rejects(reviewStorefront(owner, entity, { id: detail.id, revision: detail.revision, decision: "accept", requestId: randomUUID() }), rejectStatus(409));
    await assert.rejects(verifyStorefront(owner, entity, detail.id, fakeVerifier), rejectStatus(409));
  });
  await test("Interrupted browser work resumes the same durable investigation", async () => {
    const failed = await investigateStorefront(owner, entity, input("fit-untrusted-text-product", "Can a shopper determine whether this cap fits a 60 cm head?"), async () => { throw new Error("Synthetic browser stop"); });
    assert.equal(failed.status, "failed"); assert.equal(failed.plan.proposed, null);
    assert.ok(failed.history.some(e => e.event === "inspection_interrupted"));
    const resumed = await verifyStorefront(owner, entity, failed.id, fakeVerifier);
    assert.equal(resumed.id, failed.id); assert.equal(resumed.status, "ready"); assert.ok(resumed.plan.proposed);
  });
  await test("Evidence changing during inspection cannot release a proposed page", async () => {
    const pageId = "fit-storefront-conflict-product";
    const result = await investigateStorefront(owner, entity, input(pageId), async options => {
      await db.query("update storefront_fixture.catalogues set bundle=jsonb_set(bundle,'{revision}','\"changed while inspecting\"') where business_id=$1 and entity_id=$2 and page_id=$3", [owner.businessId, entity, pageId]);
      return fakeVerifier(options);
    }).catch(error => { assert.equal(error.status, 409); return null; });
    assert.equal(result, null);
  });
  await test("Rejected/revision-requested records preserve feedback and no operational records change", async () => {
    const revise = await investigateStorefront(owner, entity, input("fit-already-visible-product"), fakeVerifier);
    const revised = await reviewStorefront(owner, entity, { id: revise.id, revision: revise.revision, decision: "revise", reason: "Keep the existing information close to the purchase controls", requestId: randomUUID() });
    assert.equal(revised.status, "revision_requested"); assert.ok(revised.history.at(-1)?.reason);
    const rejected = await reviewStorefront(owner, entity, { id: revised.id, revision: revised.revision, decision: "reject", requestId: randomUUID() });
    assert.equal(rejected.status, "rejected");
    const after = await db.query("select (select count(*) from products) products,(select count(*) from inventory_units) units,(select count(*) from sale_entries) sales");
    assert.deepEqual(after.rows, before.rows);
  });
  const output = join(tmpdir(), "threadflo-storefront-evidence"); await mkdir(output, { recursive: true });
  await writeFile(join(output, "database-results.json"), JSON.stringify({ synthetic: true, verifier: "explicit deterministic storage-test double; independent browser evidence is separate", results }, null, 2));
  console.log(`${results.length}/${results.length} Storefront persistence/isolation checks passed`);
} finally { await closeIntelligenceDB(); await active.stop(); }

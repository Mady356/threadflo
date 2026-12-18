/**
 * External Intelligence storage against the isolated loopback PostgreSQL fixture:
 * replay, merchant isolation, review persistence and the agent read interface.
 *   node scripts/external-intelligence-local-db.mjs
 *   THREADFLO_INTELLIGENCE_TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55441/threadflo_intelligence_20261001 \
 *     node --import tsx --test scripts/external-intelligence-db.test.ts
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { closeIntelligenceDB, intelligenceLocalDB } from "../lib/server/intelligence-database";
import { createInvestigation, ExternalIntelligenceError, importRun, investigationView, listInvestigations, recordReview, reviewedFindings } from "../lib/server/external-intelligence/store";
import { LOCAL_USERS } from "../lib/server/external-intelligence/access";
import { applySchema, fixture, MERCHANTS, resetFixture } from "./external-intelligence-seed";

const op = { userId: LOCAL_USERS.operator };
const rejects = async (work: Promise<unknown>, status: number, pattern?: RegExp) => {
  await assert.rejects(work, (e: unknown) => {
    assert.ok(e instanceof ExternalIntelligenceError, String(e));
    assert.equal(e.status, status, e.message);
    if (pattern) assert.match(e.message, pattern);
    return true;
  });
};
const open = (merchant = MERCHANTS.demo.id, evidence_class = "synthetic_demo") =>
  createInvestigation(op, { business_id: merchant, decision: "Which buyer question, if any, should this merchant answer better on a cap product page?", product_scope: [{ label: "Classic cotton cap" }], evidence_class });

before(async () => {
  assert.ok(intelligenceLocalDB(), "loopback fixture database required");
  await applySchema();
  await resetFixture();
});
after(async () => {
  await resetFixture();
  await closeIntelligenceDB();
});

test("replaying a run is a no-op and never inflates counts", async () => {
  const inv = await open();
  const file = fixture("fit-question-worth-testing");
  assert.equal((await importRun(op, inv.id, file)).status, "imported");
  const before = await investigationView(inv.id);
  assert.equal((await importRun(op, inv.id, structuredClone(file))).status, "already_imported");
  const [a, b] = await Promise.all([importRun(op, inv.id, file), importRun(op, inv.id, file)]);
  assert.deepEqual([a.status, b.status], ["already_imported", "already_imported"]);
  const afterView = await investigationView(inv.id);
  assert.equal(afterView.runs.length, 1);
  assert.deepEqual(afterView.analysis.totals, before.analysis.totals);
  assert.equal(afterView.analysis.themes[0].buyerVoices.length, 2);
});

test("concurrent first imports of one run store it once", async () => {
  const inv = await open();
  const file = fixture("dismissed-after-dedup");
  const results = await Promise.all([1, 2, 3, 4].map(() => importRun(op, inv.id, structuredClone(file))));
  assert.equal(results.filter((r) => r.status === "imported").length, 1);
  assert.equal((await investigationView(inv.id)).runs.length, 1);
});

test("reusing a run id for different content is refused", async () => {
  const inv = await open();
  const file = fixture("fit-question-worth-testing");
  await importRun(op, inv.id, file);
  file.evidence.pop();
  await rejects(importRun(op, inv.id, file), 409, /different content/);
});

test("synthetic and observed evidence never share an investigation", async () => {
  const observed = await open(MERCHANTS.demo.id, "observed");
  await rejects(importRun(op, observed.id, fixture("fit-question-worth-testing")), 409, /synthetic demo/);
  const synthetic = await open();
  const realish = { ...fixture("fit-question-worth-testing"), evidence_class: "observed" };
  await rejects(importRun(op, synthetic.id, realish), 409, /observed/);
});

test("invalid files report each problem", async () => {
  const inv = await open();
  await assert.rejects(importRun(op, inv.id, { schema: "nope" }), (e: unknown) => e instanceof ExternalIntelligenceError && e.status === 422 && (e.details?.length ?? 0) >= 3);
});

test("reviews persist, latest verdict per finding is current, and a test needs a measure", async () => {
  const inv = await open();
  await importRun(op, inv.id, fixture("fit-question-worth-testing"));
  await rejects(recordReview(op, inv.id, { theme: "fit", verdict: "propose_test", reason: "Two buyers ask; page silent." }), 400, /Outcome measure/);
  await rejects(recordReview(op, inv.id, { theme: "made_up", verdict: "dismiss", reason: "nope" }), 404);
  await rejects(recordReview(op, inv.id, { verdict: "approve", reason: "nope" }), 400);
  await recordReview(op, inv.id, { theme: "fit", verdict: "investigate", reason: "Check the Reddit post date first." });
  await recordReview(op, inv.id, { theme: "fit", verdict: "propose_test", reason: "Two independent buyers ask about head size; the verified page omits it.", proposed_measure: "Fit-related inquiries per 100 product-page visits", comparison: "Classic cotton cap with a verified head-size range vs its current page" });
  const view = await investigationView(inv.id);
  assert.equal(view.reviews.length, 2);
  assert.equal(view.current.length, 1);
  assert.equal(view.current[0].verdict, "propose_test");
  assert.equal(view.current[0].analysis_outcome, "supports_test");
});

test("merchant isolation: findings and investigations stay with their merchant", async () => {
  await resetFixture();
  const a = await open(MERCHANTS.demo.id);
  const b = await open(MERCHANTS.other.id);
  await importRun(op, a.id, fixture("fit-question-worth-testing"));
  await importRun(op, b.id, fixture("dismissed-after-dedup"));
  await recordReview(op, a.id, { theme: "fit", verdict: "propose_test", reason: "Two buyers; verified gap.", proposed_measure: "Fit-related inquiries per 100 product-page visits" });
  await recordReview(op, b.id, { theme: "colour_fastness", verdict: "dismiss", reason: "Four mentions are one voice after deduplication." });
  const fa = await reviewedFindings(MERCHANTS.demo.id);
  const fb = await reviewedFindings(MERCHANTS.other.id);
  assert.deepEqual(fa.map((f) => f.merchant.business_id), [MERCHANTS.demo.id]);
  assert.deepEqual(fb.map((f) => f.merchant.business_id), [MERCHANTS.other.id]);
  assert.ok(!JSON.stringify(fa).includes("colour_fastness"));
  assert.ok(!JSON.stringify(fb).includes("rahul_k") && !JSON.stringify(fb).includes("cap-buying-guide"));
  assert.deepEqual((await listInvestigations(MERCHANTS.other.id)).map((i) => i.id), [b.id]);
  // A run row filed under another merchant is never read into this investigation.
  const db = intelligenceLocalDB()!;
  await db.query("update external_intelligence_runs set business_id = $1 where investigation_id = $2", [MERCHANTS.other.id, a.id]);
  assert.equal((await investigationView(a.id)).runs.length, 0);
  await rejects(reviewedFindings("not-a-uuid"), 400);
});

test("read interface: reviewed finding, evidence references, limitations, measure; impact unmeasured", async () => {
  await resetFixture();
  const inv = await open();
  await importRun(op, inv.id, fixture("fit-question-worth-testing"));
  assert.deepEqual(await reviewedFindings(MERCHANTS.demo.id), [], "unreviewed analysis is not exposed");
  await recordReview(op, inv.id, { theme: "fit", verdict: "propose_test", reason: "Two buyers; verified gap.", proposed_measure: "Fit-related inquiries per 100 product-page visits", comparison: "One SKU vs current page" });
  const [f] = await reviewedFindings(MERCHANTS.demo.id);
  assert.equal(f.decision, inv.decision);
  assert.equal(f.evidence_class, "synthetic_demo");
  assert.deepEqual(f.finding.verdict, "propose_test");
  assert.equal(f.finding.rule_outcome, "supports_test");
  assert.equal(f.commercial_impact, "unmeasured");
  assert.deepEqual(f.proposed_measure, { measure: "Fit-related inquiries per 100 product-page visits", comparison: "One SKU vs current page" });
  assert.equal(f.evidence.length, 3, "two supporting voices and one contrary voice");
  assert.ok(f.evidence.every((e) => e.url.startsWith("https://example.com/synthetic/")));
  assert.ok(f.limitations.some((l) => /Synthetic/.test(l)));
  assert.ok(!("listing_copy" in f) && !JSON.stringify(f).includes("preview"));
});

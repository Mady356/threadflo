import assert from "node:assert/strict";
import sharp from "sharp";
import { readFile } from "node:fs/promises";
import { baselineRelationship, selectRule } from "../lib/vision/jev-experiment/baseline";
import { compareImages, jevCallsAllowed, parseJevResponse } from "../lib/vision/jev-experiment/client";
import { assertManifest, splitPairs } from "../lib/vision/jev-experiment/dataset";
import { eligibility, acceptPhoto, REAL_PHOTOS } from "../lib/vision/jev-experiment/collection";
import { featureAgreement } from "../lib/vision/jev-experiment/features";
import { measure } from "../lib/vision/jev-experiment/metrics";
import { reviewPage } from "../lib/vision/jev-experiment/review-page";
import { runExperiment } from "../lib/vision/jev-experiment/experiment";
import { FIXTURE_EVIDENCE, FIXTURE_MANIFEST } from "../lib/vision/jev-experiment/fixture";
import { hybridMatch } from "../lib/vision/jev-experiment/hybrid";
import { ImageConstraintError, prepareImage } from "../lib/vision/jev-experiment/prepare";
import { MODEL_ID, PROMPT_VERSION } from "../lib/vision/jev-experiment/prompts";
import { disagreements, resetReview, reveal, storePrediction, submitLabel } from "../lib/vision/jev-experiment/review";
import { OPERATIONAL_EFFECT } from "../lib/vision/jev-experiment/taxonomy";

const passed: string[] = [];
const ok = (name: string) => { passed.push(name); console.log(`  ✓ ${name}`); };

async function main() {
  const tiny = await sharp({ create: { width: 100, height: 80, channels: 3, background: { r: 180, g: 40, b: 40 } } }).png().toBuffer();
  const prepared = await prepareImage(tiny);
  assert.ok(prepared.width >= 280 && prepared.height >= 280 && prepared.width <= 1568 && prepared.height <= 1568);
  const wide = await sharp({ create: { width: 2000, height: 1000, channels: 3, background: "white" } }).jpeg().toBuffer();
  const shrunk = await prepareImage(wide);
  assert.ok(Math.max(shrunk.width, shrunk.height) <= 1568);
  const turned = await sharp({ create: { width: 120, height: 400, channels: 3, background: "navy" } }).jpeg().withMetadata({ orientation: 6 }).toBuffer();
  const upright = await prepareImage(turned);
  assert.ok(upright.width >= upright.height);
  await assert.rejects(prepareImage(Buffer.from("not-an-image")), ImageConstraintError);
  await assert.rejects(prepareImage(await sharp({ create: { width: 32, height: 32, channels: 3, background: "red" } }).gif().toBuffer()), ImageConstraintError);
  ok("image format, orientation and size constraints");

  const previous = { experiment: process.env.THREADFLO_JEV_EXPERIMENT, key: process.env.TYPESAFE_API_KEY };
  delete process.env.THREADFLO_JEV_EXPERIMENT;
  delete process.env.TYPESAFE_API_KEY;
  let calls = 0;
  const blocked = await compareImages({ left: prepared, right: prepared, requestedChange: null, businessId: "fixture-business", authorizedExternalProcessing: true }, { fetchImpl: (async () => { calls += 1; return new Response("{}"); }) as typeof fetch });
  assert.equal(calls, 0);
  assert.equal(blocked.relationship, "insufficient_evidence");
  assert.equal(jevCallsAllowed(true), false);
  process.env.THREADFLO_JEV_EXPERIMENT = "1";
  process.env.TYPESAFE_API_KEY = "test-key";
  const unauthorized = await compareImages({ left: prepared, right: prepared, requestedChange: null, businessId: "fixture-business", authorizedExternalProcessing: false }, { fetchImpl: (async () => { calls += 1; return new Response("{}"); }) as typeof fetch });
  assert.equal(calls, 0);
  assert.match(unauthorized.error || "", /not authorized/);
  const payload = { model: "jev-1.14.0", usage: { input_tokens: 1000, output_tokens: 20 }, answers: {
    same_category: { type: "noul", noul: 0.9 }, motifs_match: { type: "noul", noul: 0.2 }, embroidery_placement: { type: "noul", noul: 0.4 }, neckline: { type: "noul", noul: 0.5 },
    colours_different: { type: "noul", noul: 0.1 }, requested_modification_visible: { type: "noul", noul: 0.1 }, enough_evidence: { type: "noul", noul: 0.2 },
    relationship: { type: "choice", choice: "exact_visual_design", confidence: 0.99, probabilities: { exact_visual_design: 0.99 } },
    motif_present: { type: "noul", noul: 0.1 }, motif_box: { type: "box", box: { top: 0.1, bottom: 0.4, left: 0.2, right: 0.5 }, confidence: 0.9 },
  } };
  const parsed = parseJevResponse(payload, 12);
  assert.equal(parsed.relationship, "insufficient_evidence");
  assert.equal(parsed.box, null);
  assert.equal(parsed.modelReported, MODEL_ID);
  assert.equal(parsed.promptVersion, PROMPT_VERSION);
  assert.ok(Math.abs(parsed.costUsd - 1000 * 0.042 / 1_000_000) < 1e-12);
  const live = await compareImages({ left: prepared, right: prepared, requestedChange: "no change", businessId: "fixture-business", authorizedExternalProcessing: true }, { fetchImpl: (async () => new Response(JSON.stringify({ ...payload, answers: { ...payload.answers, enough_evidence: { type: "noul", noul: 0.8 }, relationship: { type: "choice", choice: "different_design", confidence: 0.7 } } }), { status: 200 })) as typeof fetch });
  assert.equal(live.relationship, "different_design");
  const limited = await compareImages({ left: prepared, right: prepared, requestedChange: null, businessId: "fixture-business", authorizedExternalProcessing: true }, { spentUsd: 2, maxUsd: 1, fetchImpl: (async () => { calls += 1; return new Response("{}"); }) as typeof fetch });
  assert.equal(calls, 0);
  assert.match(limited.error || "", /cost limit/);
  const failed = await compareImages({ left: prepared, right: prepared, requestedChange: null, businessId: "fixture-business", authorizedExternalProcessing: true }, { fetchImpl: (async () => new Response("no", { status: 503, headers: { "retry-after": "0" } })) as typeof fetch });
  assert.match(failed.error || "", /503/);
  process.env.THREADFLO_JEV_EXPERIMENT = previous.experiment;
  process.env.TYPESAFE_API_KEY = previous.key;
  ok("provider validation, mocked responses, abstention, box independence and cost limit");

  const report = runExperiment(FIXTURE_MANIFEST, FIXTURE_EVIDENCE);
  assert.equal(report.operationalEffect, OPERATIONAL_EFFECT);
  assert.equal(report.providerEvaluation, "blocked");
  assert.equal(report.holdout.baseline.eligiblePairs, 2);
  assert.equal(report.holdout.baseline.exact.recall.correct, 1);
  assert.equal(report.holdout.baseline.exact.recall.denominator, 1);
  assert.equal(report.holdout.jev.pairAccuracy.overall.correct, 1);
  assert.equal(report.holdout.jev.pairAccuracy.overall.denominator, 2);
  assert.equal(report.holdout.jev.pairAccuracy.answered.correct, 1);
  assert.equal(report.holdout.jev.pairAccuracy.answered.denominator, 1);
  assert.equal(report.holdout.jev.differentRejection.overall.correct, 0);
  assert.equal(report.holdout.jev.differentRejection.overall.denominator, 1);
  assert.equal(report.holdout.hybrid.retrieval.top1.correct, 0);
  assert.equal(report.holdout.hybrid.retrieval.top5.correct, 1);
  assert.equal(report.holdout.hybrid.retrieval.top5.denominator, 1);
  assert.equal(report.holdout.hybrid.rerankGivenRetrieval.correct, 1);
  assert.equal(report.holdout.hybrid.endToEnd.correct, 1);
  assert.equal(report.holdout.hybrid.endToEnd.denominator, 2);
  assert.equal(report.holdout.hybrid.abstentions, 1);
  const refused = measure([{ predicted: "insufficient_evidence", truth: "exact_visual_design", abstained: true, relevantCandidateId: "right", retrievedIds: ["wrong"], verifiedId: null }]);
  assert.equal(refused.pairAccuracy.overall.correct, 0);
  assert.equal(refused.endToEnd.correct, 0);
  const rejected = measure([{ predicted: "different_design", truth: "different_design", relevantCandidateId: null, retrievedIds: ["lookalike"], verifiedId: null, nearMatch: true }]);
  assert.equal(rejected.nearMatchRejection.overall.correct, 1);
  assert.equal(rejected.retrieval.top1.denominator, 0);
  assert.equal(rejected.endToEnd.correct, 1);
  const hybrid = hybridMatch(FIXTURE_EVIDENCE[3].candidates!, FIXTURE_EVIDENCE[3].candidateJudgments!);
  assert.equal(hybrid.verifiedId, "hold-a2");
  assert.equal(hybrid.retrieved[0].id, "lookalike");
  assert.equal(hybridMatch([{ id: "only", designFamilyId: "x", evidence: { whole: 0.99, structure: 0.2, palette: 0.2, comparable: true } }], { only: { relationship: "different_design" } }).noReliableMatch, true);
  ok("fixture holdout separates retrieval from verification and records no provider accuracy");

  assert.throws(() => assertManifest({ ...FIXTURE_MANIFEST, pairs: [...FIXTURE_MANIFEST.pairs, { id: "leak", leftId: "dev-a1", rightId: "dev-a2", queryFamilyId: "hold-exact", truth: "exact_visual_design", reviewer: "fixture", unassessable: false }] }), /leaks/);
  const split = splitPairs(FIXTURE_MANIFEST);
  assert.equal(split.development.length, 3);
  assert.equal(split.holdout.length, 2);
  assert.throws(() => assertManifest({ ...FIXTURE_MANIFEST, photos: FIXTURE_MANIFEST.photos.map((photo) => photo.id === "hold-b2" ? { ...photo, businessId: "other-business" } : photo) }), /tenants/);
  ok("design-family split and tenant isolation");

  resetReview();
  storePrediction("p", { relationship: "exact_visual_design", jev: null, fingerprint: { whole: 0.9, structure: 0.9, palette: 0.9, comparable: true } });
  assert.throws(() => reveal("p"), /independent label/);
  submitLabel("p", "different_design", "reviewer-a");
  submitLabel("p", "exact_visual_design", "reviewer-b");
  assert.equal(disagreements("p").unresolved, true);
  assert.throws(() => reveal("p"), /disagreement/);
  resetReview();
  storePrediction("p", { relationship: "exact_visual_design", jev: null, fingerprint: { whole: 0.9, structure: 0.9, palette: 0.9, comparable: true } });
  submitLabel("p", "cannot_assess", "reviewer");
  assert.equal(reveal("p").human.relationship, "cannot_assess");
  const page = reviewPage([{ id: "hold-exact", leftId: "hold-a1", rightId: "hold-a2", requestedChanges: [{ feature: "Neckline", requested: "V-neck" }] }]);
  assert.doesNotMatch(page, /fingerprint|0\.9|jev-1/);
  assert.match(page, /cannot_assess/);
  assert.match(page, /Requested change/);
  const real = eligibility();
  assert.equal(REAL_PHOTOS.length, 0);
  assert.equal(real.realPhotographs, 0);
  assert.equal(real.independentlyReviewedPairs, 0);
  assert.equal(real.shortage, true);
  assert.equal(real.providerEvaluation, "blocked");
  assert.throws(() => acceptPhoto({ id: "x", sha256: "abc", source: "studio", owner: "owner", permission: "unknown", designFamilyId: null, articleRef: null, angle: null, visibility: null, quality: "clear", category: "kurta", real: true }), /Permission/);
  assert.equal(featureAgreement([{ feature: "embroidery", requested: null, observed: "different motif", assessment: "different" }], [{ feature: "embroidery", assessment: "match" }]).disagreements, 1);
  assert.equal(featureAgreement([], []).combinedScore, null);
  ok("human labels are stored before model predictions can be revealed");

  const rule = selectRule([{ evidence: { whole: 0.95, structure: 0.95, palette: 0.95, comparable: true }, truth: "exact_visual_design" }]);
  assert.equal(baselineRelationship({ whole: null, structure: 0.9, palette: 0.9, comparable: false }, rule), "insufficient_evidence");
  const source = await readFile("lib/vision/jev-experiment/experiment.ts", "utf8");
  assert.doesNotMatch(source, /garment-worker|supabase|purchase_entries|sale_entries/);
  ok("existing visual pipeline and operational records are outside this experiment");

  console.log(`\n${passed.length} Jev design-match checks passed`);
  console.log(JSON.stringify({ holdoutPairs: report.holdoutPairs, jevOverall: report.holdout.jev.pairAccuracy.overall, jevAnswered: report.holdout.jev.pairAccuracy.answered, jevDifferent: report.holdout.jev.differentRejection.overall, hybridEndToEnd: report.holdout.hybrid.endToEnd, realPhotographs: real.realPhotographs, providerEvaluation: report.providerEvaluation }));
}

main().catch((error) => { console.error(error); process.exitCode = 1; });

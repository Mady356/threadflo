import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import { decomposeImage } from '../lib/visual-decomposition/engine';
import { prepareCaptureImage } from '../lib/visual-decomposition/capture-image';
import { featureIdentity, hashImage, reusableFeatures } from '../lib/visual-decomposition/feature-cache';
import { runVisionSpecialists } from '../lib/visual-decomposition/specialists';
import { validateSemanticPayload } from '../lib/intelligence/semantic';
import { attachVisualInterpretations } from '../lib/visual-decomposition/visual-only';
import { composeVision } from '../lib/visual-decomposition/compose';
import { requestVisionFallback } from '../lib/visual-decomposition/fallback';
import { rankSimilar, usableVector } from '../lib/visual-decomposition/similarity';
import { garmentMapping } from '../lib/smart-capture/garment-mapping';
import { appendVisual, reviewCandidate } from '../lib/smart-capture/profile';
import { emptyPhotoProfile } from '../lib/server/product-photo-finalization';
import { productUIProjection, resolveProductKnowledge } from '../lib/passport/resolved';
import { visionReview } from '../lib/passport/vision-review';
import { assignDesignSplits, buildDataset, digest, trainingGate, type Label } from '../lib/intelligence/improvement/dataset';
import { evaluateRegionLabels } from '../lib/intelligence/improvement/evaluate-region-labels';
import { approvedCategoryCandidate } from '../lib/intelligence/improvement/category';
import type { Decomposition } from '../lib/visual-decomposition/contracts';

async function main() {
  const original = await readFile('fixtures/visual-decomposition/kurta_front.png');
  const { bytes, source } = await prepareCaptureImage(original, hashImage(original));
  await assert.rejects(prepareCaptureImage(original, 'changed'), /sources_changed/);
  const alpha = await sharp({ create: { width: 12, height: 12, channels: 4, background: '#00000000' } }).png().toBuffer();
  const normalized = await prepareCaptureImage(alpha);
  assert.equal(normalized.source.alphaComposited, true);
  assert.equal((await sharp(normalized.bytes).raw().toBuffer())[0], 255);

  const scope = { businessId: 'business-1', assetId: 'front', runId: 'test-run' };
  const raw = await decomposeImage(bytes, { name: 'fixture', mime: 'image/jpeg', runId: scope.runId, sourceAssetId: scope.assetId });
  raw.featureIdentity = featureIdentity(scope, bytes, source);
  assert.equal(reusableFeatures(raw, scope.runId, raw.featureIdentity), raw);
  for (const other of [{ businessId: 'b2' }, { assetId: 'retake' }, { runId: 'new-run' }]) {
    assert.equal(reusableFeatures(raw, scope.runId, featureIdentity({ ...scope, ...other }, bytes, source)), undefined);
  }
  assert.equal(reusableFeatures(raw, scope.runId, featureIdentity(scope, Buffer.from('changed'), source)), undefined);
  assert.equal(reusableFeatures(raw, scope.runId, featureIdentity(scope, bytes, { ...source, preprocessing: 'new-recipe' })), undefined);
  assert.equal(reusableFeatures(raw, scope.runId, featureIdentity(scope, bytes, { ...source, originalSha256: 'other-source' })), undefined);

  const observed = runVisionSpecialists(raw);
  const palette = observed.find(item => item.attribute === 'colour' && item.status === 'suggested');
  assert.ok(palette?.evidence.regionId && palette.evidence.originalSha256 === source.originalSha256);
  assert.equal(palette.reviewed, false);
  assert.equal(observed.find(item => item.attribute === 'neckline.shape')?.status, 'unsupported');
  assert.equal(runVisionSpecialists({ ...raw, regions: [] }).find(item => item.attribute === 'colour')?.status, 'unknown');
  assert.equal(await approvedCategoryCandidate(raw, { id: 'not-approved', version: '1' }, 'main'), null);

  const semantic = {
    ...validateSemanticPayload({ status: 'ready' }),
    surfaceProposals: [
      { attribute: 'category', value: 'kurta', targetId: raw.image.id, relatedId: null, evidenceBasis: 'visual_appearance', confidence: 0.7 },
      { attribute: 'motif_family', value: 'floral_like', targetId: palette.evidence.regionId, relatedId: null, evidenceBasis: 'visual_appearance', confidence: null },
    ],
  } satisfies NonNullable<Decomposition['semantic']>;
  const adapted = runVisionSpecialists(attachVisualInterpretations({ ...raw, semantic }));
  assert.equal(adapted.find(o => o.attribute === 'category')?.scoreKind, 'uncalibrated');
  assert.equal(adapted.find(o => o.attribute === 'motif.family')?.evidence.regionId, palette.evidence.regionId);
  const category = { ...observed.find(item => item.attribute === 'category')!, status: 'suggested' as const, value: 'kurta' };
  const disagree = { ...category, value: 'saree', method: { ...category.method, id: 'test-specialist' } };
  assert.equal(composeVision([category, disagree])[0].status, 'conflict');
  assert.equal(composeVision([category, { ...disagree, evidence: { ...disagree.evidence, assetId: 'other' } }]).length, 2);
  const motif = { ...category, attribute: 'motif.family' as const, value: ['floral'] };
  assert.deepEqual(composeVision([motif, { ...motif, value: ['paisley'] }])[0].value, ['floral', 'paisley']);
  assert.equal(composeVision([motif, { ...motif, method: disagree.method, value: ['paisley'] }])[0].status, 'conflict');
  let calls = 0;
  const paid = { id: category.method.id, version: category.method.version, paid: true,
    analyse: async () => {
      calls++;
      return { readings: [{ ...category, regionId: null }, { ...motif, regionId: null }],
        usage: { inputTokens: 10, outputTokens: 4, billedUsd: 0.001 } };
    } };
  const input = { businessId: scope.businessId, image: bytes, result: raw, unresolved: ['category'] as const, signal: new AbortController().signal };
  assert.deepEqual((await requestVisionFallback(paid, input)).candidates, []);
  assert.deepEqual((await requestVisionFallback(paid, input, { reserve: async () => false })).candidates, []);
  assert.deepEqual((await requestVisionFallback(paid, { ...input, image: Buffer.from('other') }, { reserve: async () => true })).candidates, []);
  assert.equal(calls, 0);
  const fallback = await requestVisionFallback(paid, input, { reserve: async () => true });
  assert.equal(fallback.candidates.length, 1);
  assert.equal(fallback.candidates[0].evidence.originalSha256, source.originalSha256);
  assert.equal(fallback.usage?.billedUsd, 0.001);
  assert.equal(calls, 1);

  let profile = emptyPhotoProfile('profile', 'product', 'business', 'kurta');
  profile.assets.push({ asset_id: 'front', kind: 'image', origin: 'store_upload', roles: ['overview'], component_ids: ['main'], asset_version: '1' });
  const proposal = garmentMapping(raw, profile, 'front').proposal;
  const colour = proposal.observations.find(o => o.attribute_key.startsWith('colour.'));
  assert.ok(colour);
  const now = '2026-11-06T12:00:00Z';
  profile = appendVisual(profile, { ...proposal, observations: [colour] }, { id: 'test-run:a', model: 'classical', assetIds: ['front'], at: now, trustedGeometry: true });
  const contrary = { ...colour, value: Array.isArray(colour.value) ? ['pink'] : 'pink' } as typeof colour;
  profile = appendVisual(profile, { ...proposal, observations: [contrary] }, { id: 'test-run:b', model: 'other', assetIds: ['front'], at: now });
  assert.equal(productUIProjection(resolveProductKnowledge(profile))[0].status, 'conflict');
  assert.equal(visionReview(profile, { front: raw }, 'test-run').fields[0].status, 'conflict');
  profile = reviewCandidate(profile, { revision: profile.revision, action: 'accept', observationId: profile.observations[0].observation_id }, 'staff', 'decision', now);
  const resolved = productUIProjection(resolveProductKnowledge(profile))[0];
  assert.equal(resolved.status, 'reviewed');
  assert.deepEqual(resolved.value, colour.value);

  const fixture = JSON.parse(await readFile('public/visual-decomposition/kurta_front.json', 'utf8')) as Decomposition;
  const other = JSON.parse(await readFile('public/visual-decomposition/garment_patchwork.json', 'utf8')) as Decomposition;
  const vector = fixture.embeddings.find(e => e.level === 'whole' && e.dimension === 384)!;
  assert.equal(rankSimilar([fixture, other], vector, vector.vector, fixture).length, 1);
  assert.equal(rankSimilar([fixture, other], { ...vector, modelVersion: 'unknown' }, vector.vector).length, 0);
  assert.equal(usableVector([NaN], 1), false);
  assert.equal(usableVector([0], 1), false);

  const label = {
    id: 'label', businessId: 'business', productId: 'product', designId: 'design', assetId: 'front',
    imageHash: 'source-hash', componentId: 'main', regionId: null, category: 'kurta', attribute: 'motif.family',
    reviewed: true, reviewer: 'staff', reviewedAt: now, decision: 'accepted', evidenceType: 'staff_observed',
    revision: 1, modelId: null, modelVersion: null, consent: 'business_improvement', consentRevision: now,
    accessible: true, relationshipValid: true, deleted: false, synthetic: false, conditions: ['shop'],
    embedding: vector.vector, embeddingVersion: 'threadflo.dinov2-vits14-384@1.0.0',
    validVisualRegionIds: ['crop'], value: ['floral', 'paisley'],
    visualLabel: { attribute: 'motif.family', state: 'KNOWN', labelValue: ['floral', 'paisley'],
      labelSource: 'human_visual_review', visualEvidenceAssetId: 'front', visualEvidenceRegionId: 'crop',
      visibilityState: 'KNOWN', reviewStatus: 'human_verified', reviewer: 'staff', reviewedAt: now },
  } satisfies Label<string[]>;
  const scalar = { ...label, value: 'floral', visualLabel: { ...label.visualLabel, labelValue: 'floral' } };
  assert.equal(buildDataset([scalar], 'wrong-task').examples.length, 0);
  const multi = buildDataset([label], 'fixture', 'production', 'multi_label');
  assert.equal(multi.examples.length, 1);
  assert.equal(buildDataset([{ ...label, consent: 'withheld' }], 'withheld', 'production', 'multi_label').examples.length, 0);
  const single = buildDataset([{ ...scalar, id: 'category', designId: 'design-two', productId: 'other',
    attribute: 'category', value: 'kurta', visualLabel: { ...scalar.visualLabel, attribute: 'category', labelValue: 'kurta' } }], 'fixture');
  assignDesignSplits(single, multi);
  assert.equal(single.examples[0].group, multi.examples[0].group);
  assert.equal(trainingGate(single, 'pattern.family').ready, false);
  multi.examples[0].split = 'holdout';
  multi.checksum = digest(multi.examples);
  const box = { x: 0.1, y: 0.1, width: 0.3, height: 0.3 };
  const answered = { labels: label.value, status: 'answered' as const, exactSetConfidence: 0.9,
    predictedBox: box, latencyMs: 10, peakMemoryBytes: 1234, costUsd: null, corrected: false };
  const abstained = { ...answered, labels: null, status: 'abstained' as const, exactSetConfidence: null, predictedBox: null };
  const paired = { exampleId: label.id, reviewedBox: box, labelsExhaustive: true, baseline: abstained,
    candidate: answered, combined: abstained, disagreement: true };
  const metrics = evaluateRegionLabels(multi, 'motif.family', [paired]);
  assert.equal(metrics.candidate.macroF1, 1);
  assert.equal(metrics.candidate.localization.meanIoU, 1);
  assert.equal(metrics.combined.coverage, 0);
  assert.equal(metrics.disagreementRate, 1);
  assert.throws(() => evaluateRegionLabels(multi, 'motif.family', []));
  assert.throws(() => evaluateRegionLabels(multi, 'motif.family', [{ ...paired, labelsExhaustive: false }]));
  console.log('PASS original binding, retry scope, transparency, colour evidence, conflict review, fallback authorization, similarity and paired dataset evaluation.');
}

main().catch(error => { console.error(error); process.exitCode = 1; });

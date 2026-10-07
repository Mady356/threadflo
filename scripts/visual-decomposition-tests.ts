import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { annotationExport } from "@/lib/visual-decomposition/export";
// Historical adapter remains reproducible; surface-first behavior has its own suite.
import { cosineSimilarity, decomposeLegacyImage as decomposeImage, labToHex, srgbToLab } from "@/lib/visual-decomposition/engine";
import { applyPretrainedPayload } from "@/lib/visual-decomposition/pretrained";
import { ATTRIBUTE_DEFINITIONS, registerAttribute, validateAttributeRegistry } from "@/lib/visual-decomposition/registry";
import { colourName, ownerSuggestions } from "@/lib/threadflo/photo-review";
import {runtimeFailure} from '@/lib/visual-decomposition/runtime-error';

async function main() {
  assert.equal(runtimeFailure('Pretrained worker timed out after 180s').code,'model_timeout');
  assert.equal(runtimeFailure('SAM checkpoint missing at /private/internal/model').code,'checkpoint_unavailable');
  assert.ok(!runtimeFailure('SAM checkpoint missing at /private/internal/model').message.includes('/private'));
  assert.equal(labToHex(srgbToLab(255, 0, 0)), "#ff0000", "sRGB/Lab conversion should round-trip red");
  assert.equal(validateAttributeRegistry(ATTRIBUTE_DEFINITIONS), true);
  const expanded = registerAttribute(ATTRIBUTE_DEFINITIONS, { id: "experimental.wavelet.energy", namespace: "measurement", name: "Wavelet energy", description: "Test-only extensibility attribute.", valueType: "vector", applicableEntityTypes: ["region"], unit: null, schemaVersion: 1, aliases: [], deprecated: false });
  assert.equal(expanded.length, ATTRIBUTE_DEFINITIONS.length + 1, "new attributes must not require a schema change");

  const kurtaBytes = await readFile("fixtures/visual-decomposition/kurta_front.png"), secondBytes = await readFile("fixtures/visual-decomposition/garment_patchwork.jpg");
  const [first, rerun, second] = await Promise.all([
    decomposeImage(kurtaBytes, { name: "kurta_front.png", mime: "image/png", runId: "run-v1" }),
    decomposeImage(kurtaBytes, { name: "kurta_front.png", mime: "image/png", runId: "run-v2" }),
    decomposeImage(secondBytes, { name: "garment_patchwork.jpg", mime: "image/jpeg", runId: "run-second" }),
  ]);
  assert.equal(first.image.sha256, rerun.image.sha256); assert.notEqual(first.pipelineRun.id, rerun.pipelineRun.id);
  assert.ok(first.regions.some(region => region.kind === "garment")); assert.ok(first.regions.some(region => region.kind === "component"));
  assert.ok(first.regions.some(region => region.kind === "border_band")); assert.ok(first.summary.motifCount > 0);
  const motifs = first.regions.filter(region => region.kind === "motif");
  assert.ok(new Set(motifs.map(region => region.confidence)).size > 1, "motif confidence must vary by contrast instead of a shared placeholder");
  assert.ok(motifs.every(region => region.model.parameters.detection === "raw"));
  assert.ok(motifs.some(region => region.model.parameters.representative === true));
  const garment = first.regions.find(region => region.kind === "garment")!;
  assert.ok(Math.abs(garment.bboxOriginal.x / first.image.width - garment.bboxNormalized.x) < .01, "coordinate transform must remain consistent");
  assert.ok(first.observations.some(observation => observation.attributeId === "vision.color.observed_lab_distribution"));
  assert.ok(first.observations.some(observation => observation.attributeId === "vision.color.standardized_lab_distribution" && observation.observability === "estimated"));
  assert.ok(first.embeddings.every(item => item.dimension === 64 && item.vector.length === 64 && item.vector.every(Number.isFinite)));
  assert.ok(first.capabilities.some(capability => capability.id === "learned_embedding" && capability.state === "pending"), "not-yet-checked models must not be reported missing");
  assert.ok(first.pipelineRun.stages.filter(stage=>['pretrained_segmentation','learned_embeddings'].includes(stage.id)).every(stage=>stage.status==='queued'&&!stage.error));
  assert.notEqual(first.image.sha256, second.image.sha256); assert.ok(second.regions.length > 1, "second garment must use the same pipeline");
  const firstVector = first.embeddings.find(item => item.level === "whole")!, secondVector = second.embeddings.find(item => item.level === "whole")!;
  const score = cosineSimilarity(firstVector.vector, secondVector.vector); assert.ok(score >= -1 && score <= 1 && score < .99999);
  const exported = annotationExport(first); assert.equal(exported.splitKey, first.image.sha256); assert.equal(exported.regions.length, first.regions.length);
  const garmentForMerge = first.regions.find(region => region.kind === "garment")!;
  const merged = applyPretrainedPayload(first, { sam: { ok: false, error: "checkpoint absent in unit test", requestedDevice: "cpu" }, dino: { ok: true, device: "cpu", requestedDevice: "cpu", dimension: 384, embeddings: [{ id: garmentForMerge.id, level: "whole", vector: Array.from({ length: 384 }, (_, index) => index === 0 ? 1 : 0), box: garmentForMerge.bboxOriginal }] } });
  assert.equal(first.capabilities.find(item => item.id === "learned_embedding")?.state, "pending");
  assert.ok(merged.embeddings.some(item => item.dimension === 64) && merged.embeddings.some(item => item.modelId === "threadflo.dinov2-vits14-384" && item.dimension === 384));
  assert.throws(() => cosineSimilarity(merged.embeddings.find(item => item.dimension === 64)!.vector, merged.embeddings.find(item => item.dimension === 384)!.vector));
  assert.equal(merged.capabilities.find(item => item.id === "pretrained_segmentation")?.state, "unavailable");
  const unknown = ownerSuggestions({ category: "", fabric: "", observedHex: "", borderBands: 0, motifGroups: 0 });
  assert.equal(unknown.visualType, "Not identified"); assert.equal(unknown.visualCollar, "Not identified"); assert.equal(unknown.visualFabric, "Not identified");
  const known = ownerSuggestions({ category: "Kurta", fabric: "Chanderi", observedHex: "#6a7a4a", borderBands: 2, motifGroups: 4 });
  assert.equal(known.visualType, "Kurta"); assert.equal(known.visualFabric, "Chanderi"); assert.equal(known.visualCollar, "Not identified"); assert.equal(colourName("#6a7a4a"), "Olive green"); assert.equal(known.visualDecoration, "Border along the lower edge");
  console.log(`PASS visual decomposition: ${first.regions.length} kurta regions, ${second.regions.length} comparison regions, similarity ${score.toFixed(4)}, version history preserved.`);
}

main().catch(error => { console.error(error); process.exit(1); });

import { readFile } from 'node:fs/promises';
import { analyseGarmentBytes } from '../lib/server/garment-worker';
import type { GarmentJob } from '../lib/server/garment-queue';
import { prepareCaptureImage } from '../lib/visual-decomposition/capture-image';
import { composeVision } from '../lib/visual-decomposition/compose';

async function main() {
  if (process.env.HF_HUB_OFFLINE !== '1' || process.env.TRANSFORMERS_OFFLINE !== '1') {
    throw Error('Run with HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1 and installed model files.');
  }
  const original = await readFile('fixtures/visual-decomposition/kurta_front.png');
  const { bytes, source } = await prepareCaptureImage(original);
  const job = { id: 'fixture-benchmark', business_id: 'fixture', attempts: 1 } as GarmentJob;
  const ctx = { signal: new AbortController().signal, publish: async () => {} };
  const input = { name: 'Repository fixture', type: 'image/jpeg', assetId: 'kurta_front', source };
  const first = await analyseGarmentBytes(bytes, input, job, ctx);
  const retryInput = await prepareCaptureImage(original);
  const retry = await analyseGarmentBytes(retryInput.bytes, { ...input, source: retryInput.source }, { ...job, attempts: 2 }, ctx, first);
  const summarize = (result: typeof first) => ({
    attempt: result.visionUsage?.at(-1),
    regionCount: result.regions.length,
    dinoVectors: result.embeddings.filter(e => e.modelId.includes('dinov2')).length,
    combined: composeVision(result.visionCandidates ?? []).map(c => ({
      attribute: c.candidates[0].attribute, status: c.status,
    })),
    failures: result.pipelineRun.stages.filter(stage => stage.error).map(stage => ({ id: stage.id, code: stage.error })),
  });
  console.log(JSON.stringify({
    deviceRequested: process.env.THREADFLO_VISION_DEVICE ?? 'auto',
    cold: summarize(first), retry: summarize(retry), paidCalls: 0,
  }, null, 2));
}

main().catch(error => { console.error(error); process.exitCode = 1; });

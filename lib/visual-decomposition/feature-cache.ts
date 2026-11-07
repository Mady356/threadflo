import { createHash } from 'node:crypto';
import type { Decomposition } from './contracts';
import { SURFACE_VERSION } from './surface-contract';

// Bump when capture normalization, crop prompts or model pins change.
const FEATURE_RECIPE = 'surface-v1:sam2.1-tiny:dino-vits14-384-v1:qwen2-vl-2b-visual-v1';
export const CAPTURE_IMAGE_RECIPE = 'auto-orient-srgb-white-jpeg-94-v2';
export const hashImage = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

export type FeatureIdentity = {
  key: string;
  originalSha256: string;
  inputSha256: string;
  sourceAssetId: string | null;
  preprocessing: string;
  alphaComposited: boolean | null;
};

export function featureIdentity(
  scope: { businessId: string; runId: string; assetId?: string },
  bytes: Buffer,
  source?: { originalSha256: string; preprocessing: string; alphaComposited?: boolean },
): FeatureIdentity {
  const inputSha256 = hashImage(bytes);
  const originalSha256 = source?.originalSha256 ?? inputSha256;
  const preprocessing = source?.preprocessing ?? 'original-v1';
  const sourceAssetId = scope.assetId ?? null;
  const key = createHash('sha256').update(JSON.stringify([
    scope.businessId, scope.runId, sourceAssetId, originalSha256, inputSha256,
    preprocessing, SURFACE_VERSION, FEATURE_RECIPE,
  ])).digest('hex');
  return { key, originalSha256, inputSha256, sourceAssetId, preprocessing, alphaComposited: source?.alphaComposited ?? null };
}

export function reusableFeatures(previous: Decomposition | undefined, runId: string, identity: FeatureIdentity) {
  if (previous?.pipelineRun.id !== runId || previous.pipelineRun.version !== SURFACE_VERSION ||
      previous.pipelineRun.inputSha256 !== identity.inputSha256 || previous.image.sha256 !== identity.inputSha256) return;
  if (previous.featureIdentity?.key === identity.key) return previous;
  // Older output has no original-source binding. Reuse only for the legacy raw-image job.
  if (!previous.featureIdentity && identity.sourceAssetId === null) return previous;
}

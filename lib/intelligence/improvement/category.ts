import type { Decomposition } from '@/lib/visual-decomposition/contracts';
import { visionEvidence, type VisionCandidate } from '@/lib/visual-decomposition/specialists';
import { approvedInference } from './inference';

/** Explicit shadow entry point. Caller must establish an unambiguous image/component binding. */
export async function approvedCategoryCandidate(
  result: Decomposition, pin: { id: string; version: string }, componentId: string,
): Promise<VisionCandidate | null> {
  const assetId = result.featureIdentity?.sourceAssetId;
  if (!assetId || !componentId) return null;
  const feature = result.embeddings.find(e => e.subjectId === result.image.id &&
    e.subjectType === 'image' && e.level === 'whole' && e.dimension === 384 &&
    e.modelId === 'threadflo.dinov2-vits14-384' && e.modelVersion === '1.0.0');
  if (!feature) return null;
  try {
    const proposal = await approvedInference(pin, feature.vector, { asset: assetId, component: componentId, region: null }, 'category');
    return { attribute: 'category', value: proposal.value === 'unknown' ? null : proposal.value,
      status: proposal.value === 'unknown' ? 'unknown' : 'suggested', score: proposal.confidence, scoreKind: 'calibrated',
      evidence: { ...visionEvidence(result, null, [feature.id]), componentId },
      method: { id: proposal.modelId, version: proposal.modelVersion, featureVersion: `${feature.modelId}@${feature.modelVersion}` },
      reviewed: false, limitations: ['Approved shadow inference requires employee review.'] };
  } catch {
    return null;
  }
}

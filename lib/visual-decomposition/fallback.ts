import type { Decomposition } from './contracts';
import { hashImage } from './feature-cache';
import { SPECIALISTS, visionEvidence, type VisionAttribute, type VisionCandidate } from './specialists';

type FallbackReading = Pick<VisionCandidate, 'attribute' | 'value' | 'status' | 'score'> & { regionId: string | null };
type ProviderUsage = { inputTokens: number | null; outputTokens: number | null; billedUsd: number | null };

export interface VisionFallback {
  readonly id: string;
  readonly version: string;
  readonly paid: boolean;
  analyse(input: { image: Buffer; attributes: readonly VisionAttribute[]; signal: AbortSignal }):
    Promise<{ readings: readonly FallbackReading[]; usage?: ProviderUsage }>;
}

type FallbackGrant = {
  // Server-owned reservation must atomically check tenant allowance and reserve spend.
  reserve(businessId: string, provider: string, attributes: readonly VisionAttribute[]): Promise<boolean>;
};

/** Provider payloads supply interpretations. The server supplies source identity and review status. */
export async function requestVisionFallback(
  provider: VisionFallback,
  input: { businessId: string; image: Buffer; result: Decomposition; unresolved: readonly VisionAttribute[]; signal: AbortSignal; reviewedRegions?: Partial<Record<VisionAttribute, readonly string[]>> },
  grant?: FallbackGrant,
) {
  const empty = { candidates: [] as VisionCandidate[], usage: null };
  const attributes: VisionAttribute[] = input.unresolved.filter(a => a !== 'colour' && a !== 'pattern.repetition');
  if (!attributes.length || input.signal.aborted || hashImage(input.image) !== input.result.image.sha256) return empty;
  try {
    if (provider.paid && (!grant || !await grant.reserve(input.businessId, provider.id, attributes))) return empty;
    input.signal.throwIfAborted();
    const response = await provider.analyse({ image: input.image, attributes, signal: input.signal });
    input.signal.throwIfAborted();
    const candidates = response.readings.flatMap((reading, index): VisionCandidate[] => {
      if (!attributes.includes(reading.attribute) || !['suggested', 'unknown', 'unsupported'].includes(reading.status)) return [];
      if (reading.regionId !== null && !input.result.regions.some(r => r.id === reading.regionId)) return [];
      if (reading.status === 'suggested' && SPECIALISTS[reading.attribute].input.startsWith('reviewed_') &&
          (!reading.regionId || !input.reviewedRegions?.[reading.attribute]?.includes(reading.regionId))) return [];
      const score = reading.score !== null && Number.isFinite(reading.score) && reading.score >= 0 && reading.score <= 1 ? reading.score : null;
      return [{
        attribute: reading.attribute, value: reading.status === 'suggested' ? reading.value : null,
        status: reading.status, score, scoreKind: score === null ? null : 'uncalibrated',
        evidence: visionEvidence(input.result, reading.regionId, [`provider:${provider.id}:${index}`]),
        method: { id: provider.id, version: provider.version, featureVersion: input.result.pipelineRun.version },
        reviewed: false, limitations: ['General-purpose fallback requires employee review.'],
      }];
    });
    const measured = response.usage;
    const amount = (v: number | null) => v !== null && Number.isFinite(v) && v >= 0 ? v : null;
    const usage = measured ? { provider: provider.id, version: provider.version,
      inputTokens: amount(measured.inputTokens), outputTokens: amount(measured.outputTokens), billedUsd: amount(measured.billedUsd) } : null;
    return { candidates, usage };
  } catch {
    return empty;
  }
}

import type { Decomposition, Embedding } from './contracts';
import { cosineSimilarity } from './engine';

type Space = Pick<Embedding, 'modelId' | 'modelVersion' | 'dimension' | 'level'>;
export function usableVector(vector: unknown, dimension: number): vector is number[] {
  if (!Array.isArray(vector) || vector.length !== dimension || !vector.every(Number.isFinite)) return false;
  const norm = Math.hypot(...vector);
  return Number.isFinite(norm) && norm > 0;
}

export function matchingEmbedding(result: Decomposition, space: Space) {
  return result.embeddings.find(e => e.modelId === space.modelId && e.modelVersion === space.modelVersion &&
    e.dimension === space.dimension && e.level === space.level && usableVector(e.vector, e.dimension));
}

/** Callers supply their own authorized candidate corpus. Returns visual similarity only. */
export function rankSimilar(
  corpus: readonly Decomposition[], space: Space, vector: number[], source?: Decomposition,
) {
  if (!usableVector(vector, space.dimension)) return [];
  return corpus.flatMap(item => {
    const asset = source?.featureIdentity?.sourceAssetId;
    if (source && (asset ? item.featureIdentity?.sourceAssetId === asset : item.image.id === source.image.id)) return [];
    const candidate = matchingEmbedding(item, space);
    if (!candidate) return [];
    return [{ imageId: item.image.id, name: item.image.name, sourceUrl: item.image.sourceUrl,
      score: cosineSimilarity(vector, candidate.vector),
      sameSourceBytes: source ? (source.featureIdentity?.originalSha256 ?? source.image.sha256) ===
        (item.featureIdentity?.originalSha256 ?? item.image.sha256) : null }];
  }).sort((a, b) => b.score - a.score || a.imageId.localeCompare(b.imageId));
}

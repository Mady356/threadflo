import type { VisionCandidate } from './specialists';

export type CombinedSuggestion = {
  status: 'suggested' | 'conflict' | 'unknown' | 'unsupported';
  value: unknown;
  candidates: VisionCandidate[];
};

/** Compare only readings of the same attribute on the same source and target. */
export function composeVision(candidates: readonly VisionCandidate[]): CombinedSuggestion[] {
  const groups = new Map<string, VisionCandidate[]>();
  for (const candidate of candidates) {
    const e = candidate.evidence;
    const key = JSON.stringify([candidate.attribute, e.runId, e.assetId, e.imageId,
      e.originalSha256, e.processedSha256, e.componentId, e.regionId]);
    const group = groups.get(key) ?? [];
    group.push(candidate);
    groups.set(key, group);
  }
  return [...groups.values()].map(group => {
    const known = group.filter(c => c.status === 'suggested' && c.value !== null);
    if (!known.length) return { status: group.some(c => c.status === 'unknown') ? 'unknown' : 'unsupported', value: null, candidates: group };
    if (known.every(c => Array.isArray(c.value) && c.value.every(v => typeof v === 'string'))) {
      const methods = new Map<string, Set<string>>();
      for (const c of known) {
        const key = JSON.stringify(c.method), values = methods.get(key) ?? new Set<string>();
        for (const v of c.value as string[]) values.add(v);
        methods.set(key, values);
      }
      const sets = [...methods.values()].map(values => [...values].sort());
      if (new Set(sets.map(values => JSON.stringify(values))).size === 1) return { status: 'suggested', value: sets[0], candidates: group };
    } else if (new Set(known.map(c => JSON.stringify(c.value))).size === 1) {
      return { status: 'suggested', value: known[0].value, candidates: group };
    }
    return { status: 'conflict', value: null, candidates: group };
  });
}

import type { ClothingProfile } from '@/lib/smart-capture/validation';

/** Use only current-photo, confident body colour. A border or a different item cannot name this variant. */
export function detectedPurchaseColour(profile: ClothingProfile, assetId: string): string {
  const primary = profile.components.find(c => c.role === 'primary') || profile.components[0];
  if (!primary) return '';
  const body = new Set(primary.region_slots.filter(r => ['body','front','whole'].includes(r.kind)).map(r => r.region_id));
  const runs = new Set(profile.analysis_runs.filter(r => r.asset_ids.includes(assetId) && r.status === 'completed').map(r => r.run_id));
  const candidates = profile.observations.filter(o => o.attribute_key === 'colour.primary' && o.availability === 'value' &&
    o.confidence_band === 'high' && o.producer.kind === 'model' && o.run_id && runs.has(o.run_id) &&
    o.target.component_id === primary.component_id && (o.target.region_id === null || body.has(o.target.region_id)) &&
    o.evidence_ids.some(id => profile.evidence.some(e => e.evidence_id === id && e.kind === 'image_region' && e.asset_id === assetId)));
  const latest = candidates.map(o => o.created_at).sort().at(-1);
  const values = Array.from(new Set(candidates.filter(o => o.created_at === latest).map(o => String(o.value))));
  return values.length === 1 && values[0] !== 'other' ? values[0] : '';
}

export type PurchaseColourPixels = {
  quality: {usableResolution?: boolean; blurAssessment?: string};
  surfaces: Array<{family: string; coverage: number; quality: number}>;
};
/** Observed photo colour, never inferred catalogue colour or a manual selection. */
export function purchaseColourFromPixels(read: PurchaseColourPixels | null): string {
  if (!read?.quality?.usableResolution || read.quality.blurAssessment === 'soft') return '';
  const weights = new Map<string, number>();
  for (const surface of read.surfaces || []) {
    if (surface.quality < .5 || !Number.isFinite(surface.coverage) || surface.coverage <= 0) continue;
    const family = String(surface.family || '').trim().toLowerCase();
    if (!family || ['unknown','other','mixed','multicolour'].includes(family)) continue;
    weights.set(family, (weights.get(family) || 0) + surface.coverage);
  }
  const ranked = Array.from(weights.entries()).sort((a,b) => b[1] - a[1]);
  const measured = (read.surfaces || []).reduce((sum,s) => sum + (Number.isFinite(s.coverage) && s.coverage > 0 ? s.coverage : 0), 0);
  // A clear majority of measured garment surfaces avoids naming an accent or border.
  return ranked[0] && ranked[0][1] >= .1 && ranked[0][1] >= measured * .7 ? ranked[0][0] : '';
}

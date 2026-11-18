import type { Decomposition } from '@/lib/visual-decomposition/contracts';
import { composeVision } from '@/lib/visual-decomposition/compose';
import { currentViews } from '@/lib/smart-capture/views';
import type { ClothingProfile } from '@/lib/smart-capture/validation';
import { agreedSuggestion } from './shared';
import { resolveProductKnowledge } from './resolved';

/** Read current human decisions and source visibility when presenting an analysis run. */
export function visionReview(profile: ClothingProfile, views: Record<string, Decomposition>, runId: string) {
  const active = new Set(currentViews(profile).map(a => a.asset_id));
  const combined = Object.entries(views).filter(([asset]) => active.has(asset)).map(([assetId, view]) => ({
    assetId, suggestions: composeVision(view.visionCandidates ?? []),
  }));
  const fields = resolveProductKnowledge(profile).fields.flatMap(field => {
    const pending = field.suggestions.filter(o => o.run_id?.startsWith(runId + ':'));
    const selectedFromRun = field.selected?.run_id?.startsWith(runId + ':');
    if (!pending.length && !selectedFromRun) return [];
    const candidate = agreedSuggestion(field.suggestions) ? pending.at(-1) ?? null : null;
    const status = field.selected ? 'reviewed' : candidate ? 'needs_review' : 'conflict';
    return [{ target: field.target, attribute: field.attribute, status,
      selected: field.selected, pending, candidate: status === 'needs_review' ? candidate : null }];
  });
  return { revision: profile.revision, combined, fields };
}

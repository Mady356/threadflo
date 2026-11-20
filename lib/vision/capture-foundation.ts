/**
 * Vision capture foundation (v1). Pure policy/contract layer: no database writes,
 * no model calls, and no automatic acceptance of visual attributes.
 *
 * Analysis sessions are separate from optional operational purchase photographs.
 * Persist through an authorised server adapter after checking business, entity,
 * target and asset ownership. Never accept raw browser-supplied scope as authority.
 */
export const VISION_CAPTURE_PROTOCOL = 'vision-capture-v1' as const;

export type VisionView = 'overview' | 'body_detail' | 'border_detail' | 'pallu_detail' | 'motif_detail';
export type CaptureWorkflowState = 'draft' | 'capturing' | 'submitted' | 'abandoned';
export type RequirementState = 'missing' | 'satisfied' | 'documented_exception';
export type CoverageState = 'unassessed' | 'sufficient' | 'uncertain' | 'known_limited';
export type ProcessingState = 'pending' | 'queued' | 'running' | 'partial' | 'complete' | 'failed';
export type EvidenceReviewState = 'unreviewed' | 'needs_review' | 'reviewed' | 'rejected';
export type SupportedAnalysis = 'body_palette' | 'motif_similarity' | 'border_geometry' | 'whole_layout';

export type VisionCaptureAsset = {
  assetId: string;
  view: VisionView;
  /** Existing private capture_assets row, not a new URL or replicated blob. */
  originalSha256: string | null;
  stored: boolean;
  usableFor: SupportedAnalysis[];
};

export type CoverageAssessment = {
  state: CoverageState;
  /** Analysis-specific, not a blanket assertion that the saree is fully visible. */
  task: SupportedAnalysis;
  sourceAssetIds: string[];
  reason: string | null;
  assessedBy: 'human' | 'model' | 'rule' | null;
};

export type CaptureCorrection = {
  code: 'clipped_edge' | 'blur' | 'glare' | 'potential_fold' | 'insufficient_detail';
  message: string;
  /** Number of times this exact guidance has already been requested. */
  attempts: number;
  limit: number;
};

export type VisionCaptureSession = {
  schemaVersion: typeof VISION_CAPTURE_PROTOCOL;
  id: string;
  businessId: string;
  entityId: string;
  /** Existing purchase/profile/product linkage, never inferred from image similarity. */
  targetType: 'draft' | 'product';
  targetId: string;
  profileId: string | null;
  protocolViews: VisionView[];
  assets: VisionCaptureAsset[];
  workflow: CaptureWorkflowState;
  processing: ProcessingState;
  review: EvidenceReviewState;
  coverage: CoverageAssessment[];
  corrections: CaptureCorrection[];
  /** Explicitly documented protocol exception, subject to server-side role policy. */
  exception: { reason: string; actorId: string; at: string } | null;
  revision: number;
};

export type SubmissionDecision = {
  allowed: boolean;
  requirement: RequirementState;
  missingViews: VisionView[];
  coverageVerified: boolean;
  reviewRequired: boolean;
  reasons: string[];
};

/** A view counts only when it has an uploaded, stored source asset. */
export function missingVisionViews(session: Pick<VisionCaptureSession, 'protocolViews' | 'assets'>): VisionView[] {
  return [...new Set(session.protocolViews)].filter(view =>
    !session.assets.some(asset => asset.view === view && asset.stored && asset.assetId.length > 0)
  );
}

/**
 * Uncertain/limited coverage must not be labelled verified or silently repaired
 * by a generic "capture completed" flag.
 */
export function decideVisionSubmission(session: VisionCaptureSession): SubmissionDecision {
  const missingViews = missingVisionViews(session);
  const documented = Boolean(
    session.exception?.actorId.trim() &&
    session.exception?.reason.trim() &&
    !Number.isNaN(Date.parse(session.exception.at))
  );
  const requirement: RequirementState = missingViews.length === 0
    ? 'satisfied' : documented ? 'documented_exception' : 'missing';
  const reasons: string[] = [];
  if (session.workflow === 'abandoned') reasons.push('session_abandoned');
  if (session.workflow === 'submitted') reasons.push('already_submitted');
  if (requirement === 'missing') reasons.push('required_views_missing');
  const coverageVerified = session.coverage.some(c => c.state === 'sufficient')
    && session.coverage.every(c => c.state === 'sufficient');
  if (!coverageVerified) reasons.push('coverage_unverified');
  if (requirement === 'documented_exception') reasons.push('protocol_exception');
  return {
    allowed: session.workflow !== 'abandoned' && session.workflow !== 'submitted'
      && requirement !== 'missing',
    requirement, missingViews, coverageVerified,
    reviewRequired: !coverageVerified || requirement === 'documented_exception',
    reasons
  };
}

/**
 * Returns advice, not a forced workflow blocker. A repeated fold warning becomes
 * a review flag instead of an infinite camera loop.
 */
export function nextVisionCorrection(correction: CaptureCorrection):
  {action: 'prompt' | 'review'; message: string} {
  if (!Number.isInteger(correction.attempts) || correction.attempts < 0
      || !Number.isInteger(correction.limit) || correction.limit < 0)
    throw new Error('Invalid correction counter');
  return correction.attempts < correction.limit
    ? {action: 'prompt', message: correction.message}
    : {action: 'review', message: 'Capture saved; coverage needs review.'};
}

/** Individual analyses can use a region while another remains unknown. */
export function eligibleVisionTasks(session: VisionCaptureSession): SupportedAnalysis[] {
  const tasks: SupportedAnalysis[] = ['body_palette','motif_similarity','border_geometry','whole_layout'];
  return tasks.filter(task => {
    const assessment = session.coverage.find(c => c.task === task);
    return assessment?.state === 'sufficient'
      && assessment.sourceAssetIds.length > 0
      && assessment.sourceAssetIds.every(id =>
        session.assets.some(asset => asset.assetId === id && asset.stored && asset.usableFor.includes(task))
      );
  });
}

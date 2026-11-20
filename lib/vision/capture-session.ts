/**
 * Capture-session policy. Revised from the unmerged draft in
 * codex/vision-phase1-foundation-20261119: a client actor id is not exception
 * authority, motif detail is not a required view, and a complete frame is not
 * evidence that a folded garment is unfolded.
 *
 * Workflow, view requirements, task coverage, job processing and evidence review
 * stay separate. Nothing here writes a database or calls a model.
 */
export const VISION_CAPTURE_PROTOCOL = "vision-capture-v1" as const;

export const REQUIRED_VIEWS = ["overview", "body_detail", "border_detail", "pallu_detail"] as const;
export const OPTIONAL_VIEWS = ["motif_detail"] as const;
export const VIEW_ROLES = [...REQUIRED_VIEWS, ...OPTIONAL_VIEWS] as const;
export const FOLD_PROMPT_LIMIT = 1;

export type VisionView = (typeof VIEW_ROLES)[number];
export type CaptureWorkflowState = "draft" | "capturing" | "submitted" | "abandoned";
export type RequirementState = "missing" | "satisfied" | "documented_exception";
export type CoverageState = "unassessed" | "sufficient" | "uncertain" | "known_limited";
export type ProcessingState = "pending" | "queued" | "running" | "partial" | "complete" | "failed";
export type EvidenceReviewState = "unreviewed" | "needs_review" | "reviewed" | "rejected";
export type SupportedAnalysis = "body_palette" | "motif_similarity" | "border_geometry" | "whole_layout";
export type CoverageAuthority = "human" | "rule" | "client";

export type SessionAsset = {
  assetId: string;
  view: VisionView;
  stored: boolean;
  active: boolean;
  originalSha256: string;
};

export type CoverageAssessment = {
  task: SupportedAnalysis;
  state: CoverageState;
  sourceAssetIds: string[];
  reason: string | null;
  assessedBy: CoverageAuthority;
  reviewed: boolean;
};

export type SubmissionDecision = {
  allowed: boolean;
  requirement: RequirementState;
  missingViews: VisionView[];
  coverageVerified: boolean;
  reviewRequired: boolean;
  reasons: string[];
};

const TASKS: SupportedAnalysis[] = ["body_palette", "motif_similarity", "border_geometry", "whole_layout"];

export function missingRequiredViews(assets: SessionAsset[]): VisionView[] {
  return REQUIRED_VIEWS.filter(view => !assets.some(asset => asset.view === view && asset.active && asset.stored && asset.assetId.length > 0 && asset.originalSha256.length > 0));
}

/** A finished frame does not promote coverage to sufficient. */
export function coverageAfterFrame(frameComplete: boolean, foldSuspected: boolean): CoverageState {
  if (foldSuspected) return "uncertain";
  return frameComplete ? "unassessed" : "unassessed";
}

export function acceptCoverage(entry: CoverageAssessment, authority: CoverageAuthority): CoverageAssessment | null {
  if (authority === "client" || entry.assessedBy === "client") return null;
  return { ...entry, assessedBy: authority, reviewed: authority === "human" };
}

export function decideSubmission(input: {
  workflow: CaptureWorkflowState;
  assets: SessionAsset[];
  coverage: CoverageAssessment[];
  exceptionAuthorized: boolean;
}): SubmissionDecision {
  const missingViews = missingRequiredViews(input.assets);
  const requirement: RequirementState = missingViews.length === 0 ? "satisfied" : input.exceptionAuthorized ? "documented_exception" : "missing";
  const trusted = input.coverage.filter(entry => entry.assessedBy === "human" && entry.reviewed);
  const coverageVerified = TASKS.every(task => trusted.some(entry => entry.task === task && entry.state === "sufficient" && entry.sourceAssetIds.length > 0));
  const reasons: string[] = [];
  if (input.workflow === "abandoned") reasons.push("session_abandoned");
  if (input.workflow === "submitted") reasons.push("already_submitted");
  if (requirement === "missing") reasons.push("required_views_missing");
  if (!coverageVerified) reasons.push("coverage_unverified");
  if (requirement === "documented_exception") reasons.push("protocol_exception");
  return {
    allowed: (input.workflow === "draft" || input.workflow === "capturing") && requirement !== "missing",
    requirement,
    missingViews,
    coverageVerified,
    reviewRequired: !coverageVerified || requirement === "documented_exception",
    reasons,
  };
}

export function nextFoldPrompt(attempts: number): { action: "prompt" | "review"; message: string; attempts: number } {
  if (!Number.isInteger(attempts) || attempts < 0) throw new Error("Invalid correction counter");
  if (attempts < FOLD_PROMPT_LIMIT) {
    return { action: "prompt", attempts: attempts + 1, message: "One more view can show cloth hidden by a fold. This is the only additional prompt." };
  }
  return { action: "review", attempts, message: "Coverage unverified and review required." };
}

export function taskEligibility(assets: SessionAsset[], coverage: CoverageAssessment[]): Record<SupportedAnalysis, { eligible: boolean; reason: string }> {
  const trusted = coverage.filter(entry => entry.assessedBy === "human" && entry.reviewed);
  const stored = (id: string) => assets.some(asset => asset.assetId === id && asset.active && asset.stored);
  const sufficient = (task: SupportedAnalysis) => trusted.some(entry => entry.task === task && entry.state === "sufficient" && entry.sourceAssetIds.length > 0 && entry.sourceAssetIds.every(stored));
  const motif = assets.some(asset => asset.view === "motif_detail" && asset.active && asset.stored && asset.originalSha256.length > 0);
  return {
    motif_similarity: { eligible: motif, reason: motif ? "A stored motif detail can be used while overall coverage stays uncertain." : "No stored motif detail." },
    body_palette: { eligible: sufficient("body_palette"), reason: sufficient("body_palette") ? "Body coverage is sufficient for this task." : "Body coverage is not sufficient." },
    border_geometry: { eligible: sufficient("border_geometry"), reason: sufficient("border_geometry") ? "Border coverage is sufficient for this task." : "Border coverage is not sufficient." },
    whole_layout: { eligible: sufficient("whole_layout"), reason: sufficient("whole_layout") ? "Whole-layout coverage is sufficient for this task." : "Whole-layout coverage stays unverified." },
  };
}

export function processingState(jobStatus: string | null): ProcessingState {
  if (jobStatus === "queued") return "queued";
  if (jobStatus === "processing") return "running";
  if (jobStatus === "partial") return "partial";
  if (jobStatus === "needs_review" || jobStatus === "ready") return "complete";
  if (jobStatus === "failed") return "failed";
  return "pending";
}

export function exceptionAuthority(role: string): boolean {
  return role === "owner" || role === "admin" || role === "manager";
}

export function visionCaptureProposal(input: { sessionId?: string; manifest?: unknown[] }) {
  return {
    automaticAccept: false,
    sessionId: input.sessionId || null,
    framingProvesUnfolded: false,
    coverage: [
      { task: "whole_layout", state: "unassessed", sourceAssetIds: [], reason: "Phase 1 does not treat a complete frame as an unfolded garment.", assessedBy: "rule", reviewed: false },
      { task: "motif_similarity", state: "unassessed", sourceAssetIds: [], reason: "A motif detail stays eligible on its own and is not accepted automatically.", assessedBy: "rule", reviewed: false },
    ],
    manifest: input.manifest || [],
  };
}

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

// shortcut: only saree-v1 is defined, add a context here when another garment protocol is supported.
export const CAPTURE_PROTOCOLS = {
  "saree-v1": {
    context: "saree",
    required: ["overview", "body_detail", "border_detail", "pallu_detail"],
    optional: ["motif_detail"],
  },
} as const;
export type CaptureProtocol = keyof typeof CAPTURE_PROTOCOLS;
export const REQUIRED_VIEWS = CAPTURE_PROTOCOLS["saree-v1"].required;
export const OPTIONAL_VIEWS = CAPTURE_PROTOCOLS["saree-v1"].optional;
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
  generation: number;
  version: number;
};

export type CoverageSource = {
  assetId: string;
  generation: number;
  version: number;
  sha256: string;
};

export type LayoutDeclaration = {
  visibleRegions: { body: boolean; border: boolean; pallu: boolean };
  spatialRelationships: boolean;
};

export type CoverageAssessment = {
  task: SupportedAnalysis;
  state: CoverageState;
  sources: CoverageSource[];
  reason: string | null;
  assessedBy: CoverageAuthority;
  reviewed: boolean;
  attributesAccepted: false;
  supersededAt?: string | null;
  layout?: LayoutDeclaration | null;
};

export type TaskStanding = "applicable_verified" | "applicable_unverified" | "not_applicable" | "not_assessed";

export type SubmissionDecision = {
  allowed: boolean;
  requirement: RequirementState;
  missingViews: VisionView[];
  /** True only when a reviewer verified whole-layout coverage. It does not mean every task, or any product attribute, was accepted. */
  wholeLayoutVerified: boolean;
  taskStatuses: Record<SupportedAnalysis, TaskStanding>;
  reviewRequired: boolean;
  reasons: string[];
};

const TASKS: SupportedAnalysis[] = ["body_palette", "motif_similarity", "border_geometry", "whole_layout"];

// A stored photograph supports a task only when its view is that region.
// Body palette may cite the overview once a reviewer marks that coverage sufficient.
// Whole layout uses the overview as primary evidence. Body, border and pallu photographs may support it.
// Pallu is not its own analysis task. Four stored photographs do not prove the saree is unfolded.
export const TASK_EVIDENCE: Record<CaptureProtocol, Record<SupportedAnalysis, readonly VisionView[]>> = {
  "saree-v1": {
    body_palette: ["body_detail", "overview"],
    border_geometry: ["border_detail"],
    motif_similarity: ["motif_detail"],
    whole_layout: ["overview", "body_detail", "border_detail", "pallu_detail"],
  },
};

const LAYOUT_REGIONS = ["body", "border", "pallu"] as const;

export function layoutDeclarationComplete(layout: LayoutDeclaration | null | undefined) {
  return Boolean(layout && LAYOUT_REGIONS.every(region => layout.visibleRegions?.[region] === true) && layout.spatialRelationships === true);
}

export function missingRequiredViews(assets: SessionAsset[], protocol: CaptureProtocol = "saree-v1"): VisionView[] {
  return CAPTURE_PROTOCOLS[protocol].required.filter(view => !assets.some(asset => asset.view === view && asset.active && asset.stored && asset.assetId.length > 0 && asset.originalSha256.length > 0 && asset.generation > 0 && asset.version > 0));
}

function citedAsset(source: CoverageSource, assets: SessionAsset[]) {
  return assets.find(asset => asset.active && asset.stored && asset.assetId === source.assetId && asset.generation === source.generation && asset.version === source.version && asset.originalSha256 === source.sha256 && source.sha256.length > 0);
}

/** Sufficient only for a human review of the active generation. Whole layout also needs the overview and an explicit region declaration. Attribute acceptance stays separate. */
export function coverageApplicable(entry: CoverageAssessment, assets: SessionAsset[], protocol: CaptureProtocol = "saree-v1") {
  if (!(entry.assessedBy === "human" && entry.reviewed && entry.attributesAccepted === false && !entry.supersededAt && entry.state === "sufficient" && entry.sources.length > 0)) return false;
  const allowed = TASK_EVIDENCE[protocol][entry.task];
  const cited = entry.sources.map(source => citedAsset(source, assets));
  if (!cited.every(asset => Boolean(asset && allowed.includes(asset.view)))) return false;
  if (entry.task !== "whole_layout") return true;
  return cited.some(asset => asset?.view === "overview") && layoutDeclarationComplete(entry.layout);
}

export function taskStanding(task: SupportedAnalysis, assets: SessionAsset[], coverage: CoverageAssessment[], protocol: CaptureProtocol = "saree-v1"): TaskStanding {
  if (task === "motif_similarity" && !assets.some(asset => asset.view === "motif_detail" && asset.active && asset.stored && asset.originalSha256.length > 0)) return "not_applicable";
  const reviewed = coverage.filter(entry => entry.task === task && entry.assessedBy === "human" && entry.reviewed && !entry.supersededAt);
  if (reviewed.some(entry => coverageApplicable(entry, assets, protocol))) return "applicable_verified";
  if (reviewed.length === 0) return "not_assessed";
  return "applicable_unverified";
}

/** A finished frame does not promote coverage to sufficient. */
export function coverageAfterFrame(frameComplete: boolean, foldSuspected: boolean): CoverageState {
  if (foldSuspected) return "uncertain";
  return frameComplete ? "unassessed" : "unassessed";
}

export function acceptCoverage(entry: CoverageAssessment, authority: CoverageAuthority): CoverageAssessment | null {
  if (authority === "client" || entry.assessedBy === "client") return null;
  const sources = Array.isArray(entry?.sources) ? entry.sources : [];
  if (!TASKS.includes(entry?.task) || !["unassessed", "sufficient", "uncertain", "known_limited"].includes(entry?.state)) return null;
  if (entry.state === "sufficient" && sources.length === 0) return null;
  if (entry.task === "whole_layout" && entry.state === "sufficient" && !layoutDeclarationComplete(entry.layout)) return null;
  return { ...entry, sources, assessedBy: authority, reviewed: authority === "human", attributesAccepted: false as const };
}

export function decideSubmission(input: {
  workflow: CaptureWorkflowState;
  assets: SessionAsset[];
  coverage: CoverageAssessment[];
  exceptionAuthorized: boolean;
  protocol?: CaptureProtocol;
}): SubmissionDecision {
  const protocol = input.protocol ?? "saree-v1";
  const missingViews = missingRequiredViews(input.assets, protocol);
  const requirement: RequirementState = missingViews.length === 0 ? "satisfied" : input.exceptionAuthorized ? "documented_exception" : "missing";
  const taskStatuses = Object.fromEntries(TASKS.map(task => [task, taskStanding(task, input.assets, input.coverage, protocol)])) as Record<SupportedAnalysis, TaskStanding>;
  const wholeLayoutVerified = taskStatuses.whole_layout === "applicable_verified";
  const reasons: string[] = [];
  if (input.workflow === "abandoned") reasons.push("session_abandoned");
  if (input.workflow === "submitted") reasons.push("already_submitted");
  if (requirement === "missing") reasons.push("required_views_missing");
  if (!wholeLayoutVerified) reasons.push("whole_layout_unverified");
  if (requirement === "documented_exception") reasons.push("protocol_exception");
  return {
    allowed: (input.workflow === "draft" || input.workflow === "capturing") && requirement !== "missing",
    requirement,
    missingViews,
    wholeLayoutVerified,
    taskStatuses,
    reviewRequired: !wholeLayoutVerified || requirement === "documented_exception",
    reasons,
  };
}

export function nextFoldPrompt(attempts: number): { action: "prompt" | "review"; message: string; attempts: number } {
  if (!Number.isInteger(attempts) || attempts < 0) throw new Error("Invalid correction counter");
  if (attempts < FOLD_PROMPT_LIMIT) {
    return { action: "prompt", attempts: attempts + 1, message: "Open one end so the pallu and border show, then take one more photo. You will not be asked again." };
  }
  return { action: "review", attempts, message: "Coverage unverified and review required." };
}

export function taskEligibility(assets: SessionAsset[], coverage: CoverageAssessment[], protocol: CaptureProtocol = "saree-v1"): Record<SupportedAnalysis, { eligible: boolean; reason: string }> {
  const sufficient = (task: SupportedAnalysis) => coverage.some(entry => entry.task === task && coverageApplicable(entry, assets, protocol));
  const motif = assets.some(asset => asset.view === "motif_detail" && asset.active && asset.stored && asset.originalSha256.length > 0);
  return {
    motif_similarity: { eligible: motif, reason: motif ? "A stored motif detail can be analysed while overall coverage stays uncertain. Motif identity is not accepted." : "No stored motif detail." },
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
      { task: "whole_layout", state: "unassessed", sources: [], reason: "Phase 1 does not treat a complete frame as an unfolded garment.", assessedBy: "rule", reviewed: false, attributesAccepted: false },
      { task: "motif_similarity", state: "unassessed", sources: [], reason: "A motif detail stays eligible on its own and is not accepted automatically.", assessedBy: "rule", reviewed: false, attributesAccepted: false },
    ],
    manifest: input.manifest || [],
  };
}

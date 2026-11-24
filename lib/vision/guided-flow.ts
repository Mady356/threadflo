import {
  decideSubmission, missingRequiredViews, nextFoldPrompt, OPTIONAL_VIEWS, REQUIRED_VIEWS,
  type CoverageAssessment, type SessionAsset, type VisionView,
} from "./capture-session";

export const SAREE_VIEWS = [...REQUIRED_VIEWS, ...OPTIONAL_VIEWS] as const;

export const VIEW_GUIDANCE: Record<VisionView, string> = {
  overview: "Photograph the whole saree. A framed overview does not establish that the cloth is unfolded.",
  body_detail: "Photograph the body. This can support a later layout review.",
  border_detail: "Photograph the border. This can support a later layout review.",
  pallu_detail: "Photograph the pallu. It can support layout review and is not its own analysis task.",
  motif_detail: "Optional. A motif crop stays usable when whole-saree coverage is unverified. It does not name the motif.",
};

export type PurchaseContext = { draftId: string; lineId: string; entityId: string };

export function samePurchase(left: PurchaseContext, right: PurchaseContext) {
  return left.draftId === right.draftId && left.lineId === right.lineId && left.entityId === right.entityId;
}

/** Stable across tabs and devices. The server still scopes it to the business and user. */
export function sareeSessionKey(context: PurchaseContext) {
  let hash = 2166136261;
  const material = `${context.entityId}|${context.draftId}|${context.lineId}`;
  for (let index = 0; index < material.length; index++) {
    hash ^= material.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  const body = `${(hash >>> 0).toString(16)}${context.draftId}${context.lineId}`.replace(/[^A-Za-z0-9]/g, "");
  return `saree-${body.slice(0, 40)}`;
}

/** The session request SareeCapture sends. A product target (opened from the Passport) is what lets motif crops reach the gallery. */
export function sareeSessionRequest(context: PurchaseContext, targetType: "draft" | "product") {
  // A product session keys apart from a purchase draft that happens to share the id.
  const idempotencyKey = sareeSessionKey(targetType === "product" ? { ...context, draftId: `product-${context.draftId}` } : context);
  return { entity: context.entityId, mode: "product" as const, targetType, targetId: context.draftId, lineId: context.lineId, idempotencyKey };
}

export function sourcePhotoUrl(assetId: string) {
  return `/api/capture/assets/${assetId}?view=oriented_source`;
}

/** A retake keeps the earlier source and makes only the new generation active. */
export function recordShot(assets: SessionAsset[], next: SessionAsset): SessionAsset[] {
  return [...assets.map(asset => asset.view === next.view && asset.active ? { ...asset, active: false } : asset), next];
}

export function captureBoard(assets: SessionAsset[]) {
  const missing = missingRequiredViews(assets);
  const decision = decideSubmission({ workflow: "capturing", assets, coverage: [], exceptionAuthorized: false });
  return {
    required: REQUIRED_VIEWS,
    optional: OPTIONAL_VIEWS,
    missing,
    wholeLayoutVerified: decision.wholeLayoutVerified,
    taskStatuses: decision.taskStatuses,
    canSubmit: decision.allowed,
    reviewRequired: decision.reviewRequired,
  };
}

export function foldRequest(attempts: number) {
  return nextFoldPrompt(attempts);
}

export function failedSave(fileName: string) {
  return { fileName, stored: false, message: "Save failed. This photo is still here to retry." };
}

export function coverageBoard(assets: SessionAsset[], coverage: CoverageAssessment[]) {
  const decision = decideSubmission({ workflow: "capturing", assets, coverage, exceptionAuthorized: false });
  return {
    workflow: "capturing",
    requiredViews: missingRequiredViews(assets).length === 0 ? "satisfied" : "missing",
    taskStatuses: decision.taskStatuses,
    wholeLayoutVerified: decision.wholeLayoutVerified,
    processing: "pending",
    attributesAccepted: false,
    reviewRequired: decision.reviewRequired,
  };
}

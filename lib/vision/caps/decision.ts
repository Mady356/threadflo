import type {
  CapCandidate,
  CapDesignMatch,
  ClothingProfile,
} from "../../smart-capture/generated/clothing-profile";
import { currentViews } from "../../smart-capture/views";

export const CAP_PROTOCOL = "cap-overall-design-v1";
export const CAP_MODEL = "jev-1.14.0";

export function decideCaps(
  candidates: CapCandidate[],
): Pick<CapDesignMatch, "outcome" | "suggested_product_id"> {
  for (const candidate of candidates) {
    if (
      candidate.answer === "provider_error" ||
      candidate.answer === "unassessed"
    ) {
      return { outcome: "processing_error", suggested_product_id: null };
    }
    if (candidate.answer === "same_design")
      return {
        outcome: "suggested",
        suggested_product_id: candidate.product_id,
      };
  }
  return {
    outcome: candidates.length ? "manual_review" : "processing_error",
    suggested_product_id: null,
  };
}

export function reviewCap(
  profile: ClothingProfile,
  request: {
    runId: string;
    assetId: string;
    productId: string | null;
    revision: number;
    operationId: string;
  },
  actor: string,
  at: string,
) {
  const reviews = profile.cap_design_reviews || [];
  const previous = reviews.find((r) => r.operation_id === request.operationId);
  if (previous) {
    if (
      previous.run_id === request.runId &&
      previous.asset_id === request.assetId &&
      previous.actor_user_id === actor &&
      previous.product_id === request.productId
    )
      return profile;
    throw Error("That review operation has already been used.");
  }
  const match = profile.cap_design_matches?.find(
    (r) => r.run_id === request.runId && r.asset_id === request.assetId,
  );
  const current = currentViews(profile).some(
    (a) => a.asset_id === request.assetId,
  );
  if (!match || !current || profile.revision !== request.revision)
    throw Error("Photo or review changed. Reload before saving.");
  if (
    request.productId !== null &&
    !match.candidates.some((c) => c.product_id === request.productId)
  ) {
    throw Error("Choose a design from this photo’s shortlist.");
  }
  return {
    ...profile,
    revision: profile.revision + 1,
    cap_design_reviews: [
      ...reviews,
      {
        run_id: match.run_id,
        asset_id: match.asset_id,
        product_id: request.productId,
        reviewed_at: at,
        actor_user_id: actor,
        operation_id: request.operationId,
      },
    ],
  };
}

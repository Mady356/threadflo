/**
 * Mapping & Linking agent: two human review queues, proposal only.
 *   (a) Shopify variant mapping suggestions -> confirmable batches (variant-batches.ts)
 *   (b) provider-to-native link candidates -> ranked, explained review cases (link-candidates.ts)
 * Nothing is confirmed, linked, written or sent. authorizedActions is always empty.
 */
import {
  proposeVariantBatches,
  type VariantBatchInput,
  type VariantBatchResult,
} from "./variant-batches";
import {
  reviewLinkCandidates,
  type LinkReviewInput,
  type LinkReviewResult,
} from "./link-candidates";

export const AGENT_ID = "integrations.mapping-linking";
export const AGENT_VERSION = "1";
export type MappingLinkingSnapshot = {
  variants?: VariantBatchInput | null;
  links?: LinkReviewInput | null;
};
export type MappingLinkingResult = {
  agent: typeof AGENT_ID;
  agentVersion: typeof AGENT_VERSION;
  variants: VariantBatchResult | null;
  links: LinkReviewResult | null;
  caveats: string[];
  authorizedActions: [];
};

export function runMappingLinking(
  snapshot: MappingLinkingSnapshot,
): MappingLinkingResult {
  const caveats: string[] = [];
  if (!snapshot.variants) caveats.push("no_variant_review_data_supplied");
  if (!snapshot.links) caveats.push("no_link_candidates_supplied");
  return {
    agent: AGENT_ID,
    agentVersion: AGENT_VERSION,
    variants: snapshot.variants
      ? proposeVariantBatches(snapshot.variants)
      : null,
    links: snapshot.links ? reviewLinkCandidates(snapshot.links) : null,
    caveats,
    authorizedActions: [],
  };
}

export { proposeVariantBatches, reviewLinkCandidates };
export type {
  VariantBatchInput,
  VariantBatchResult,
  LinkReviewInput,
  LinkReviewResult,
};

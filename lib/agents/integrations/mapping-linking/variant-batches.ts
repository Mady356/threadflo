/**
 * Mapping & Linking agent, part (a): groups the owner's Shopify variant review into batches the owner can confirm.
 *
 * Built on buildReview in lib/integrations/shopify/variant-review.ts and its sections
 * (ready, check, ambiguous, mismatch, changed, deleted, confirmed, rejected). Only `ready` items (design, colour, size
 * and SKU all agree on one colourway) are batched, each batch with one shared reason. `check` items stay one at a
 * time, as variant-review.ts says. Ambiguous, mismatch, changed and deleted items are never proposed for
 * confirmation. Shopify stock counts only after the owner confirms (authoritativeMappings); this agent confirms nothing.
 */
import { createHash } from "node:crypto";
import {
  buildReview,
  reasonText,
  type ReviewData,
  type ReviewItem,
  type Section,
} from "../../../integrations/shopify/variant-review";

export type VariantBatchInput = {
  account: string;
  /** When the review data was read, and when the agent runs. A stale read is not batched. */
  generatedAt: string;
  asOf: string;
  data: Pick<ReviewData, "observations" | "mappings" | "catalogue" | "events">;
  maxBatchSize?: number;
  staleAfterHours?: number;
};
export type BatchItem = {
  variant: string;
  product: string;
  fingerprint: string;
  revision: number;
  productTitle: string | null;
  options: Record<string, string>;
  sku: string | null;
};
export type ConfirmBatch = {
  batchId: string;
  reasonCode: string;
  reason: string;
  design: string | null;
  /** The payload shape of bulkConfirmItems in variant-review.ts: the fingerprint and revision the owner is shown. */
  items: BatchItem[];
  decision: "confirm";
};
export type HeldItem = {
  variant: string;
  section: Section;
  productTitle: string | null;
  why: string;
  reasons: Array<{ code: string; text: string }>;
  candidateCount: number;
};
export type VariantBatchResult = {
  account: string;
  status: "batches_proposed" | "nothing_to_batch" | "abstained";
  batches: ConfirmBatch[];
  /** Single suggestions from fewer signals: the owner confirms each one on its own. */
  oneAtATime: Array<HeldItem & { suggestion: string }>;
  held: HeldItem[];
  alreadyDecided: { confirmed: number; rejected: number };
  counts: Record<Section, number>;
  caveats: string[];
  authorizedActions: [];
};

const NEVER_BATCHED: Partial<Record<Section, string>> = {
  ambiguous:
    "More than one Threadflo colourway fits; the owner picks one or rejects",
  mismatch:
    "Nothing fits or the signals disagree; never proposed for confirmation",
  changed:
    "Changed in Shopify after the owner decided; needs a fresh decision, not a batch",
  deleted: "Shopify no longer has this variant; nothing to confirm",
};
const SHARED_REASON: Record<string, string> = {
  options_and_sku_agree:
    "Same SKU and same option values (design, colour, size) on both sides",
};
const hash = (v: unknown) =>
  createHash("sha256").update(JSON.stringify(v)).digest("hex").slice(0, 24);
const reasonsOf = (i: ReviewItem) =>
  i.reasons.map((code) => ({ code, text: reasonText(code) }));

export function proposeVariantBatches(
  input: VariantBatchInput,
): VariantBatchResult {
  const caveats: string[] = [];
  const review = buildReview(input.account, input.data);
  const max = Math.max(1, Math.min(input.maxBatchSize ?? 20, 100));
  const ageHours =
    (Date.parse(input.asOf) - Date.parse(input.generatedAt)) / 3_600_000;
  const base = {
    account: input.account,
    counts: review.counts,
    authorizedActions: [] as [],
  };
  const alreadyDecided = {
    confirmed: review.counts.confirmed,
    rejected: review.counts.rejected,
  };
  const hold = (i: ReviewItem, why: string): HeldItem => ({
    variant: i.variant,
    section: i.section,
    productTitle: i.productTitle,
    why,
    reasons: reasonsOf(i),
    candidateCount: i.candidates.length,
  });

  let abstain: string | null = null;
  if (!Number.isFinite(ageHours)) abstain = "snapshot_time_unknown";
  else if (ageHours > (input.staleAfterHours ?? 24))
    abstain = "snapshot_stale_reread_before_batching";
  else if (ageHours < 0) abstain = "snapshot_from_the_future";
  else if (!input.data.catalogue.length) abstain = "threadflo_catalogue_empty";
  if (abstain) {
    const open = review.items.filter(
      (i) => i.section !== "confirmed" && i.section !== "rejected",
    );
    return {
      ...base,
      status: "abstained",
      batches: [],
      oneAtATime: [],
      alreadyDecided,
      held: open.map((i) => hold(i, abstain!)),
      caveats: [abstain],
    };
  }

  // Two open suggestions for the same colourway cannot both be confirmed (one Shopify variant per colourway per shop).
  const open = review.items.filter(
    (i) => (i.section === "ready" || i.section === "check") && i.suggestion,
  );
  const bySuggestion = new Map<string, number>();
  for (const i of open)
    bySuggestion.set(i.suggestion!, (bySuggestion.get(i.suggestion!) ?? 0) + 1);
  const competing = (i: ReviewItem) =>
    (bySuggestion.get(i.suggestion!) ?? 0) > 1;
  if (open.some(competing))
    caveats.push("competing_suggestions_for_one_colourway_held");

  const designOf = new Map(input.data.catalogue.map((t) => [t.id, t.designId]));
  const held: HeldItem[] = [];
  const oneAtATime: VariantBatchResult["oneAtATime"] = [];
  const groups = new Map<string, ReviewItem[]>();
  for (const i of review.items) {
    if (i.section === "confirmed" || i.section === "rejected") continue;
    if (NEVER_BATCHED[i.section]) {
      held.push(hold(i, NEVER_BATCHED[i.section]!));
      continue;
    }
    if (!i.suggestion || i.candidates.length !== 1) {
      held.push(hold(i, "No single suggested colourway"));
      continue;
    }
    if (competing(i)) {
      held.push(
        hold(
          i,
          "Another Shopify variant is suggested for the same colourway; the owner decides which",
        ),
      );
      continue;
    }
    if (i.section === "check") {
      oneAtATime.push({
        ...hold(
          i,
          "Fewer signals agree (no SKU on one side); confirm on its own",
        ),
        suggestion: i.suggestion,
      });
      continue;
    }
    // ready: group by the shared reason and the design, so one batch reads as one sentence.
    const key = JSON.stringify([
      i.reasons.join("+"),
      designOf.get(i.suggestion) ?? i.candidates[0].design,
    ]);
    groups.set(key, [...(groups.get(key) ?? []), i]);
  }

  const batches: ConfirmBatch[] = [];
  for (const [key, items] of [...groups].sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    const [reasonCode] = JSON.parse(key) as [string, string];
    const sorted = [...items].sort((a, b) =>
      a.variant.localeCompare(b.variant),
    );
    for (let start = 0; start < sorted.length; start += max) {
      const chunk = sorted.slice(start, start + max).map((i): BatchItem => ({
        variant: i.variant,
        product: i.suggestion!,
        fingerprint: i.fingerprint,
        revision: i.revision,
        productTitle: i.productTitle,
        options: i.options,
        sku: i.sku,
      }));
      batches.push({
        batchId: hash([
          input.account,
          reasonCode,
          chunk.map((c) => [c.variant, c.product, c.fingerprint, c.revision]),
        ]),
        reasonCode,
        reason: SHARED_REASON[reasonCode] ?? reasonText(reasonCode),
        design: sorted[0].candidates[0].design,
        items: chunk,
        decision: "confirm",
      });
    }
  }
  return {
    ...base,
    status: batches.length ? "batches_proposed" : "nothing_to_batch",
    batches,
    oneAtATime,
    held,
    alreadyDecided,
    caveats: [
      ...caveats,
      ...(review.removedUnmapped
        ? [`${review.removedUnmapped}_unmapped_variants_removed_in_shopify`]
        : []),
    ],
  };
}

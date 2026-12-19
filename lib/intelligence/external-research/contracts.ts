/**
 * External Intelligence V1 contracts.
 *
 * An investigation asks one merchant decision ("Which buyer question, if any,
 * should Palitu answer better on a cap product page?"). Researchers hand over
 * experiment results as a structured run file; the founder reviews the derived
 * analysis and records a verdict. Nothing here calls a provider.
 */

export const RUN_SCHEMA = "threadflo.external-intelligence.run/v1" as const;

/** Synthetic demo evidence never shares an investigation with observed evidence. */
export const EVIDENCE_CLASSES = ["observed", "synthetic_demo"] as const;
export type EvidenceClass = (typeof EVIDENCE_CLASSES)[number];

export const EVIDENCE_TYPES = [
  "buyer_question",
  "buyer_observation",
  "creator_claim",
  "seller_promotion",
  "other",
] as const;
export type EvidenceType = (typeof EVIDENCE_TYPES)[number];
/** Only buyers' own words count toward the proposal threshold. */
export const BUYER_TYPES: readonly EvidenceType[] = ["buyer_question", "buyer_observation"];

export const RELEVANCE = ["relevant", "false_positive", "off_topic"] as const;
export type Relevance = (typeof RELEVANCE)[number];

export const STANCES = ["supports", "contradicts", "neutral"] as const;
export type Stance = (typeof STANCES)[number];

export const RETRIEVAL_STATUSES = ["ok", "empty", "failed", "not_run"] as const;
export type RetrievalStatus = (typeof RETRIEVAL_STATUSES)[number];

/** What a verified product page already tells shoppers about a theme. */
export const PAGE_ANSWERS = ["answered", "partial", "not_stated", "unknown"] as const;
export type PageAnswer = (typeof PAGE_ANSWERS)[number];

export const VERDICTS = ["investigate", "propose_test", "dismiss"] as const;
export type Verdict = (typeof VERDICTS)[number];

export type ProductScope = { label: string; url?: string; sku?: string };

export type CatalogueEntry = {
  product: string;
  url?: string;
  checked_at: string;
  verified: boolean;
  /** Theme -> what the page answers. Missing theme means unknown. */
  answers: Record<string, PageAnswer>;
  note?: string;
};

export type Retrieval = {
  source: string;
  query: string;
  status: RetrievalStatus;
  hits_returned: number | null;
  hits_reviewed: number | null;
  comments_available: number | null;
  comments_reviewed: number | null;
  calls: number | null;
  minutes: number | null;
  missing_fields: string[];
  note?: string;
};

export type EvidenceItem = {
  id: string;
  source: string;
  query: string | null;
  rank: number | null;
  url: string;
  /** Link to the shared original when this item is a repost or quote. */
  original_url: string | null;
  author: string | null;
  collected_at: string;
  published_at: string | null;
  evidence_type: EvidenceType;
  theme: string | null;
  stance: Stance;
  relevance: Relevance;
  relevance_note: string | null;
  paraphrase: string;
  excerpt: string | null;
  geography: string | null;
};

export type RunFile = {
  schema: typeof RUN_SCHEMA;
  evidence_class: EvidenceClass;
  run: {
    id: string;
    collected_at: string;
    method: string;
    researcher: string | null;
    notes: string | null;
  };
  catalogue_baseline: CatalogueEntry[];
  retrievals: Retrieval[];
  evidence: EvidenceItem[];
};

export type StoredRun = RunFile & {
  run_key: string;
  content_sha: string;
  imported_at: string;
};

export type Investigation = {
  id: string;
  business_id: string;
  merchant_label: string;
  decision: string;
  product_scope: ProductScope[];
  evidence_class: EvidenceClass;
  created_at: string;
};

export type Review = {
  id: string;
  investigation_id: string;
  theme: string | null;
  verdict: Verdict;
  reason: string;
  proposed_measure: string | null;
  comparison: string | null;
  reviewer: string;
  created_at: string;
  /** Rule outcome the founder saw when recording the verdict. */
  analysis_outcome: string;
};

/** Read model another Threadflo agent may consume. No listing copy: Storefront & Conversion owns previews. */
export type ReviewedFinding = {
  merchant: { business_id: string; label: string };
  investigation_id: string;
  decision: string;
  evidence_class: EvidenceClass;
  finding: {
    theme: string | null;
    verdict: Verdict;
    reason: string;
    rule_outcome: string;
    /** customer_demand, competitive_observation or none: never a measured outcome. */
    basis: "customer_demand" | "competitive_observation" | "none";
    reviewed_at: string;
  };
  evidence: { run: string; item: string; url: string; source: string; evidence_type: EvidenceType; collected_at: string; published_at: string | null }[];
  limitations: string[];
  proposed_measure: { measure: string; comparison: string | null } | null;
  commercial_impact: "unmeasured";
};

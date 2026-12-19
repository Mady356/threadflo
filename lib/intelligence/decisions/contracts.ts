/**
 * Combined decision investigations (internal + external intelligence).
 *
 * One investigation answers one commercial question for one merchant by
 * putting the merchant's own records next to independently collected external
 * information. It reuses, rather than replaces, the existing layers:
 *
 * - competitor observations come from competitor studies
 *   (`lib/intelligence/competitor`, PR #109) and are always
 *   `competitive_observation`, never customer demand;
 * - area statistics come from India geography V3 (`lib/geography`, PR #97) and
 *   describe places, never customers;
 * - founder review uses the External Intelligence screen (PR #96).
 *
 * Nothing here executes an action or writes merchant records. Every suggested
 * action is reversible and stays a suggestion.
 */

export const DECISION_SCHEMA = "threadflo.decision-investigation/v1" as const;
export const PACK_SCHEMA = "threadflo.decision-pack/v1" as const;

/** Where a fact came from. Synthetic and observed evidence are always labelled. */
export const PROVENANCES = [
  "synthetic_internal", // generated merchant records (demo)
  "observed_public_listing", // a real public product page, read at a time
  "official_public_statistic", // a published statistical dataset with a vintage
  "synthetic_external", // invented external evidence (only in tests)
] as const;
export type Provenance = (typeof PROVENANCES)[number];

/**
 * What a fact can be evidence of. A competitor listing is only ever
 * `competitive_observation`; it can never be `customer_demand`.
 */
export const BASES = [
  "customer_demand", // customers asking for, searching for or trying to buy something
  "customer_behaviour", // what customers did: purchases, returns, refusals at delivery
  "operations", // stock, receipts, lead times, fulfilment
  "financial", // prices paid, costs, margins, cash
  "presentation", // what the merchant's own pages show
  "competitive_observation", // what a competitor's public page showed
  "public_context", // area or calendar statistics
] as const;
export type Basis = (typeof BASES)[number];

export type FactSource = {
  label: string;
  /** File, URL or record reference that lets a reviewer find the evidence. */
  ref: string;
  /** When the evidence was observed (internal snapshot time, capture time) or its data vintage. */
  observed_at: string;
  method: string;
  vintage?: string;
};

export type Freshness = { age_days: number; status: "fresh" | "aging" | "stale"; rule: string };

export type Fact = {
  id: string;
  side: "internal" | "external";
  statement: string;
  value?: number | string | null;
  unit?: string;
  provenance: Provenance;
  basis: Basis;
  source: FactSource;
  freshness: Freshness;
};

export type Calculation = {
  id: string;
  label: string;
  formula: string;
  /** Fact ids or earlier calculation ids. */
  inputs: string[];
  result: number | null;
  unit: string;
  note?: string;
};

/** What an explanation claims. Demand claims need customer evidence. */
export type ClaimKind = "demand" | "supply" | "price" | "fulfilment" | "competition" | "seasonality" | "presentation" | "data_quality";

export type Explanation = {
  id: string;
  statement: string;
  claim: ClaimKind;
  supported_by: string[];
  weakened_by: string[];
  status: "leading" | "plausible" | "weak" | "ruled_out";
};

export type MissingInfo = { what: string; why_it_matters: string; how_to_get: string; blocking: boolean };

export type Confidence = { level: "high" | "medium" | "low" | "none"; reasons: string[]; uncertainty: string };

export type SuggestedAction = {
  statement: string;
  reversible: true;
  how_to_undo: string;
  /** Always false: investigations never execute anything. */
  executed: false;
  owner_must_approve: true;
};

export type ExpectedOutcome = { metric: string; baseline: string; expected: string; window: string };

export type OutcomeEvaluation = { method: string; comparison: string; success_rule: string; review_after: string };

export type AnswerStatus = "supported" | "tentative" | "insufficient";

export type DecisionCase = {
  schema: typeof DECISION_SCHEMA;
  slug: string;
  number: number;
  question: string;
  scope: string;
  business: { id: string; label: string; synthetic: boolean; category: string; integrations: string[] };
  as_of: string;
  answer: { status: AnswerStatus; headline: string };
  internal_facts: Fact[];
  external_facts: Fact[];
  calculations: Calculation[];
  assumptions: string[];
  explanations: Explanation[];
  missing: MissingInfo[];
  confidence: Confidence;
  action: SuggestedAction | null;
  expected_outcome: ExpectedOutcome | null;
  evaluation: OutcomeEvaluation;
};

export type DecisionPack = {
  schema: typeof PACK_SCHEMA;
  generated_from: string[];
  as_of: string;
  evidence_note: string;
  businesses: { id: string; label: string; synthetic: boolean; category: string; integrations: string[]; description: string }[];
  cases: DecisionCase[];
  guard: { case: string; problems: string[] }[];
};

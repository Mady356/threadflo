/**
 * Competitor intelligence V2 contracts.
 *
 * A study compares one merchant product (the anchor) with competing products
 * that a shopper could plausibly buy instead. It keeps three things apart:
 *
 * - observed facts: what a public listing showed at a time, with the verbatim
 *   line it came from;
 * - interpretation: an analyst's (or a later agent's) judgement about a
 *   listing, such as "the photos show the back of the cap";
 * - opportunities: hypotheses derived from the comparison, which stay
 *   unmeasured until a merchant runs a test.
 *
 * Nothing here calls a provider. Providers produce `ListingCapture` objects;
 * everything downstream is deterministic and testable offline.
 */

export const CAPTURE_SCHEMA = "threadflo.listing-capture/v1" as const;
export const STUDY_SCHEMA = "threadflo.competitor-study/v1" as const;
export const OBSERVATION_SCHEMA = "threadflo.listing-observation/v1" as const;

/** Raw, provider-neutral capture of one public product page. */
export type ListingCapture = {
  /** "static_html": read without running the page's JavaScript (Shopify storefront source). Absent means a browser capture. */
  rendering?: "browser" | "static_html";
  schema: typeof CAPTURE_SCHEMA;
  url: string;
  host: string;
  captured_at: string;
  sections_opened?: number;
  title: string;
  jsonld: {
    name: string | null;
    brand: string | null;
    sku: string | null;
    color: string | null;
    material: string | null;
    image_count: number;
    offers: { price: number | null; currency: string | null; availability: string | null; sku: string | null; name: string | null }[];
    rating: { value: number | null; count: number | null } | null;
  }[];
  shopify: {
    handle: string;
    title: string;
    vendor: string;
    type: string | null;
    tags: string[];
    price: number;
    mrp: number | null;
    options: { name: string; values: string[] }[];
    variants: { id: string; title: string; price: number; mrp: number | null; available: boolean }[];
    images: string[];
    created_at: string | null;
    published_at: string | null;
  } | null;
  /** Short visible lines grouped by topic. */
  text: Partial<Record<TextTopic, string[]>>;
  /** Lines present in the page but inside closed sections. */
  collapsed_text?: Partial<Record<TextTopic, string[]>>;
};

export const TEXT_TOPICS = ["price", "delivery", "returns", "sizing", "material", "stock", "rating"] as const;
export type TextTopic = (typeof TEXT_TOPICS)[number];

/**
 * How a field value was established.
 * - observed: read from the listing (structured data or visible text).
 * - observed_collapsed: present in the page but inside a closed section.
 * - not_shown: the listing was read and the information is absent.
 * - conflicting: the listing says two incompatible things; both are kept.
 * - needs_review: something was found but a person must interpret it.
 * - unknown: not checked, or the capture failed.
 */
export const FIELD_STATUSES = ["observed", "observed_collapsed", "not_shown", "conflicting", "needs_review", "unknown"] as const;
export type FieldStatus = (typeof FIELD_STATUSES)[number];

export type FieldSource = "shopify_json" | "jsonld" | "page_text" | "collapsed_text" | "analyst" | "interactive_check";

export type Field<T> = {
  value: T | null;
  status: FieldStatus;
  /** Verbatim lines (≤280 chars) the value came from. */
  evidence: string[];
  source: FieldSource | null;
  note?: string;
};

export type ReturnTerms = { returns: "none" | "allowed" | "unknown"; days: number | null; exchange: "none" | "allowed" | "unknown"; exchange_days: number | null; conditions: string[] };
export type DeliveryTerms = { promise: string | null; dispatch: string | null; free_above: number | null; flat_fee: number | null; cod: "yes" | "no" | "maybe" | "unknown"; cod_fee: number | null };
export type Measurement = { label: string; value: number; max?: number; unit: "cm" | "in" | "m" };
export type SizingInfo = { sizes: string[]; measurements: Measurement[]; size_chart: "with_measurements" | "present_unverified" | "absent"; model_reference: string | null; fit_words: string[] };

export type QualityFlag = {
  code:
    | "compare_at_below_price"
    | "implausible_measurement"
    | "site_policy_contradicts_product"
    | "generated_image_filenames"
    | "generated_description_tag"
    | "description_contradicts_title"
    | "rating_count_ambiguous"
    | "price_tag_mismatch"
    | "few_sizes_available"
    | "price_sources_disagree"
    | "price_unit_suspect"
    | "extreme_discount"
    | "sold_out"
    | "currency_not_inr"
    | "variant_price_spread"
    | "title_template_placeholder";
  detail: string;
};

export type ListingObservation = {
  schema: typeof OBSERVATION_SCHEMA;
  listing_id: string;
  url: string;
  host: string;
  captured_at: string;
  provider: string;
  title: string;
  brand: string | null;
  fields: {
    price: Field<number>;
    mrp: Field<number>;
    discount_pct: Field<number>;
    availability: Field<{ available: number; total: number; labels_available: string[] }>;
    colourways: Field<string[]>;
    sizing: Field<SizingInfo>;
    material: Field<{ text: string; gsm: number | null }>;
    returns: Field<ReturnTerms>;
    delivery: Field<DeliveryTerms>;
    photos: Field<{ count: number; generated_filenames: number }>;
    rating: Field<{ value: number | null; count: number | null }>;
    promotions: Field<string[]>;
  };
  flags: QualityFlag[];
};

/** Analyst-provided description used to decide whether a product competes. */
export type ProductDescriptor = {
  category: string;
  /** Normalised attribute tokens, e.g. "fabric:mul-cotton", "colour:pink", "pattern:plain". */
  attributes: string[];
  price: number;
  use_cases: string[];
  positioning: "value" | "mid" | "premium";
  channels: string[];
  ships_in_india: boolean;
  audience: string;
  /** Set when this is the same product as another listing (resale, marketplace copy). */
  same_product_as?: string | null;
  /** "listing" means the product page itself was read; "snippet_only" means only a search result. */
  evidence_source: "listing" | "snippet_only";
  /** Units sold together (V4). Prices are compared per unit when packs differ. */
  pack?: number;
  /** Where the seller's whole range sits for this category (V4), from the store's median price. */
  store_tier?: "value" | "mid" | "premium";
};

export type CandidateRole = "direct" | "price_challenger" | "premium_peer" | "adjacent" | "not_a_competitor";

export type DiscoveryResult = {
  listing_id: string;
  score: number;
  dimensions: Record<"category" | "attributes" | "price" | "use" | "positioning" | "channel", number>;
  role: CandidateRole;
  qualifies: boolean;
  reasons: string[];
  misleading: string[];
};

/** Analyst checks that need interaction or judgement; always labelled as such. */
export type AnalystCheck = {
  listing_id: string;
  kind: "delivery_at_pin" | "photo_review" | "review_sample" | "price_at_checkout" | "other";
  checked_at: string;
  method: string;
  /** What was observed (facts only). */
  observed: string;
  /** Optional interpretation, kept separate from the observation. */
  interpretation?: string;
  /** For review samples: denominators and coded mentions. */
  sample?: { available: number | null; reviewed: number; themes: Record<string, { positive: number; negative: number }>; source_url: string };
  /** When the check changes what a listing answers for a theme (an empty size chart, a PIN result). */
  override?: { theme: ComparisonTheme; answer: "answered" | "partial" | "not_stated"; reason: string };
};

/**
 * The commercial hypothesis an analyst takes to the founder. It must cite the
 * observations it rests on; its outcome stays unmeasured until a test runs.
 */
export type StudyHypothesis = {
  theme: ComparisonTheme;
  statement: string;
  basis: string[];
  counter_evidence: string[];
  test: string;
  measure: string;
  comparison: string;
};

export type StudyCandidate = { listing_id: string; /** Display name, e.g. the brand as shoppers know it. */ label?: string; capture: string | null; capture_failure?: string; descriptor: ProductDescriptor; why: string };

export type StudySpec = {
  schema: typeof STUDY_SCHEMA;
  id: string;
  category: string;
  merchant: { label: string; real_business: boolean; note?: string };
  /** The merchant decision this study informs. */
  decision: string;
  reference_pin: string | null;
  collected_by: string;
  anchor: StudyCandidate;
  candidates: StudyCandidate[];
  /** Search results that looked relevant but were rejected, with the reason. */
  rejected_matches: { label: string; url: string | null; reason: string }[];
  analyst_checks: AnalystCheck[];
  collection_log: { listing_id: string; provider: string; status: "ok" | "partial" | "failed"; seconds: number | null; note?: string }[];
  hypothesis?: StudyHypothesis;
};

export const COMPARISON_THEMES = ["price", "delivery", "returns", "sizing", "material", "photos", "rating", "availability"] as const;
export type ComparisonTheme = (typeof COMPARISON_THEMES)[number];

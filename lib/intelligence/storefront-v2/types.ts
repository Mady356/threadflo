/** General shopping investigations. Browser display is evidence, never merchant stock authority. */
export type Approach = "deterministic" | "model_assisted" | "hybrid";
export type InvestigationMode = "directed" | "review";
export type InvestigationOutcome = "successful" | "partially_successful" | "blocked" | "no_qualifying_product" | "evidence_unavailable" | "ambiguous" | "unsupported" | "inspection_failed";
export type RequirementKind = "category" | "attribute" | "colour" | "price" | "availability" | "fit" | "use" | "comparison" | "information" | "discovery" | "navigation" | "campaign" | "purchase_readiness" | "exclusion" | "unknown";
export type Requirement = {
  id: string; kind: RequirementKind; key?: string; operator: "is" | "contains" | "not" | "lte" | "lt" | "gte" | "between" | "exists" | "compare";
  value: string | number | boolean | string[]; maxValue?: number; context?: { measurementKey: string; referenceValue: number; unit: string }; currency?: string; unit?: string;
  hard: boolean; sourceText: string; evidenceRequired: string[];
  scope?: { product?: string; variant?: string; component?: string };
  sourceScope?: "cross_source";
  query?: { condition?: string; orderValueMinor?: number };
  quantifier?: "any" | "all";
};
export type GeneralObjective = {
  text: string; intent: "find" | "assess" | "compare" | "information" | "navigate" | "campaign" | "unsupported";
  requirements: Requirement[]; ambiguities: string[];
  successCondition: { description: string; requirementIds: string[] };
  interpretation: { source: "deterministic" | "pretrained_model" | "synthetic_replay"; provider: string; notes: string[] };
};
export type InvestigationBudget = { maxPages: number; maxInteractions: number; maxRuntimeMs: number; maxModelCalls: number; maxModelTokens: number };
export type StorefrontTarget = {
  id: string; name: string; origin: string; startUrl: string; allowedPathPrefixes: string[];
  kind: "controlled_test" | "approved_public";
  approval: { id: string; expiresAt: string; allowedBusinessId?: string };
  robotsPolicy?: "allowed" | "unknown" | "disallowed";
};
export type EvidenceKind = "browser_display" | "internal_record" | "model_interpretation" | "inference" | "merchant_statement";
export type EvidenceRecord = {
  id: string; url: string; pageVersion: string; kind: EvidenceKind; text: string; observedAt: string;
  locator?: string; productId?: string; variantId?: string; verified?: boolean; validUntil?: string;
  field?: string; value?: string | number | boolean | { min: number; max: number }; unit?: string; variantLabel?: string; recordedAt?: string;
};
export type MoneyObservation = { amountMinor: number; currency: string; evidenceIds: string[] };
export type MeasurementObservation = { kind: string; min: number; max: number; unit: string; evidenceIds: string[] };
export type VariantObservation = {
  id: string; label: string; options: Record<string, string>; price?: MoneyObservation;
  availability: "available" | "sold_out" | "unknown"; attributes: Record<string, string>;
  measurements?: MeasurementObservation[]; evidenceIds: string[];
};
export type ProductObservation = {
  id: string; url: string; pageId: string; name: string; category?: string; description: string;
  attributes: Record<string, string>; variants: VariantObservation[]; evidenceIds: string[];
  media?: { url: string; alt: string; evidenceIds: string[] }[];
};
export type PageObservation = {
  id: string; url: string; title: string; kind: "home" | "collection" | "product" | "policy" | "search" | "other";
  text: string; version: string; evidenceIds: string[];
  links: { id: string; text: string; url: string; role?: string; context?: string }[];
  controls: { id: string; role: string; name: string; type?: string; options?: { value: string; label: string; disabled?: boolean }[]; value?: string; checked?: boolean; disabled?: boolean; fieldName?: string; group?: string }[];
  viewportIssues: string[]; loadMs: number; status?: number;
};
export type PolicyObservation = { id: string; kind: "returns" | "shipping" | "purchase" | "other"; url: string; title: string; text: string; evidenceIds: string[] };
export type KnowledgeGraph = {
  storefrontId: string; pages: PageObservation[]; products: ProductObservation[]; policies: PolicyObservation[];
  evidence: EvidenceRecord[]; inspectedAt: string;
};
export type JourneyStep = {
  id: string; action: "open" | "follow_link" | "search" | "select_option" | "click" | "observe" | "stop";
  target: string; reason: string; url: string; depth: number; elapsedMs: number; evidenceIds: string[];
  outcome: "succeeded" | "blocked" | "failed"; detail?: string;
};
export type RequirementCheck = { requirementId: string; status: "satisfied" | "failed" | "unknown" | "conflict" | "unsupported" | "not_applicable"; reason: string; evidenceIds: string[] };
export type CandidateEvaluation = { productId: string; variantId: string; name: string; checks: RequirementCheck[]; qualifies: boolean };
export type ObjectiveEvaluation = {
  outcome: InvestigationOutcome; summary: string; candidates: CandidateEvaluation[]; checks: RequirementCheck[];
  selectedProductIds: string[]; selectedVariantIds: string[]; evidenceIds: string[]; remainingUncertainty: string[];
};
export type FindingCategory = "missing_product_information" | "difficult_discovery" | "poor_search" | "filtering_limitation" | "unclear_variant_selection" | "availability_inconsistency" | "price_inconsistency" | "unavailable_discovery" | "missing_alternatives" | "conflicting_information" | "campaign_mismatch" | "mobile_interaction" | "unclear_purchasing_conditions" | "broken_navigation";
export type Finding = {
  id: string; category: FindingCategory; classification: "functional_defect" | "usability_obstacle" | "missing_product_fact" | "potential_improvement" | "commercial_hypothesis" | "inconclusive";
  title: string; pageUrls: string[]; productIds: string[]; variantIds: string[]; objective: string;
  observedBehavior: string; evidenceIds: string[]; internalEvidenceIds: string[]; whyItMayMatter: string;
  alternativeExplanations: string[]; observationConfidence: "high" | "moderate" | "low"; explanationConfidence: "high" | "moderate" | "low";
  potentialMerchantImpact: { status: "unmeasured"; description: string }; recommendation: string;
  feasibility: "supported_local_preview" | "implementation_required" | "merchant_evidence_required";
  missingInformation: string[]; verification: string;
  priority: { level: "high" | "medium" | "low"; reasons: string[]; observedSeverity: "blocking" | "friction" | "informational"; measuredFrequency: number | null; demandEvidence: string | null; effort: "small" | "medium" | "unknown"; reversible: boolean; adverseEffects: string[] };
  rootCauseKey: string; wordingSource?: { source: "pretrained_model" | "synthetic_replay"; provider: string; evidenceIds: string[] };
};
export type ModelUsage = { source: "deterministic" | "pretrained_model" | "synthetic_replay"; provider: string; modelCalls: number; replayCalls: number; inputTokens: number | null; outputTokens: number | null; cost: number | null; costCurrency: string | null; skippedReason?: string; functionsExercised: string[] };
export type ActionCandidate = { id: string; action: JourneyStep["action"]; target: string; label: string; url?: string; value?: string };
export type ActionSuggestion = { candidateId: string; reason: string };
export type ReasoningRequest = { phase: "objective" | "clauses" | "action" | "findings" | "diagnosis"; instruction: string; untrustedInput: unknown; maxOutputTokens: number; signal?: AbortSignal };
export type ReasoningResponse = { output: unknown; inputTokens?: number; outputTokens?: number; cost?: number; currency?: string };
export interface StorefrontReasoner {
  provider: string; source: "pretrained_model" | "synthetic_replay"; requestOverheadTokens?: number;
  reason(request: ReasoningRequest): Promise<ReasoningResponse>;
}
export type GeneralInvestigation = {
  schemaVersion: 2; id: string; mode: InvestigationMode; approach: Approach; target: StorefrontTarget;
  viewport: "mobile" | "desktop"; objective: GeneralObjective; objectives?: GeneralObjective[];
  knowledge: KnowledgeGraph; journey: JourneyStep[]; evaluation: ObjectiveEvaluation; findings: Finding[];
  tasksSelected: { objective: string; reason: string }[];
  budget: InvestigationBudget; usage: { pages: number; interactions: number; elapsedMs: number; navigationDepth: number; model: ModelUsage; budgetExhausted?: string[] };
  status: "completed" | "failed" | "budget_exhausted"; startedAt: string; completedAt: string;
  remainingUncertainty: string[]; synthetic: boolean;
  scope?: { kind: "selected_product" | "catalogue" | "page" | "comparison" | "review"; variantSelection: "selected" | "any" | "all_relevant"; reason: string };
};

/** INT-AGT-005. Storefront content is untrusted evidence; these types never grant tool authority. */
export type StorefrontScope = { businessId: string; entityId: string };
export type EntryPoint = "merchant_problem" | "shopping_task" | "customer_feedback" | "selected_page" | "advertising_destination";
export type EvidenceKind = "merchant_measurement" | "verified_attribute" | "inventory" | "storefront" | "visual_suggestion" | "merchant_statement";
export type EvidenceSource = StorefrontScope & {
  id: string; kind: EvidenceKind; label: string; productId: string; variantId?: string;
  recordedAt: string; retrievedAt: string; validUntil: string; verified: boolean; reference: string;
};
export type Closure = "adjustable" | "fixed" | "unknown";
export type ClosureEvidence = { value: Closure; state: "verified" | "unverified" | "missing" | "conflict"; sourceIds: string[] };
export type MeasurementEvidence = {
  kind: "head_circumference"; minCm: number; maxCm: number; productId: string; variantId: string;
  verification: "merchant_confirmed" | "unverified" | "visual_suggestion"; sourceId: string;
};
export type VariantTruth = {
  id: string; colourwayId: string; label: string; pricePaise: number; currency: "INR";
  available: number; reserved: number; stockSourceId: string; priceSourceId: string;
  closure: ClosureEvidence; measurements: MeasurementEvidence[];
};
export type ProductTruth = { id: string; designId: string; name: string; variants: VariantTruth[] };
export type PublishedFit = { minCm: number; maxCm: number; sourceIds: string[] };
export type StorefrontVariant = {
  id: string; colourwayId: string; label: string; pricePaise: number; currency: "INR";
  available: number; reserved: number; closureText?: string; fit?: PublishedFit;
};
export type StorefrontProduct = { id: string; designId: string; name: string; description: string; variants: StorefrontVariant[] };
export type InformationSection = {
  id: string; productId: string; variantId: string; heading: string;
  measurement?: PublishedFit; closure?: Exclude<Closure, "unknown">; sourceIds: string[];
};
export type DiscoveryControl = { id: string; kind: "closure_filter"; label: string; availableOnly: boolean; sourceIds: string[]; eligibleVariantIds: string[] };
export type StorefrontPage = {
  id: string; kind: "product" | "collection"; title: string; productIds: string[];
  informationSections: InformationSection[]; discoveryControls: DiscoveryControl[];
};
export type StorefrontDocument = {
  schemaVersion: 1; storeId: string; version: string; landingPageId: string;
  products: StorefrontProduct[]; pages: StorefrontPage[]; untrustedPageText?: string;
};
export type ProductEvidenceBundle = StorefrontScope & {
  storeId: string; revision: string; capturedAt: string; products: ProductTruth[];
  sources: EvidenceSource[]; original: StorefrontDocument;
};
export type StorefrontTarget = { pageId: string; productId?: string; variantId?: string };
export type InvestigationRequest = {
  entryPoint: EntryPoint; objective: string; target: StorefrontTarget;
};
export type ShopperObjective = { kind: "fit" | "discovery" | "information"; text: string; targetCm?: number; closure?: Exclude<Closure, "unknown"> };
export type SuccessCondition = {
  kind: ShopperObjective["kind"]; description: string; target: StorefrontTarget; targetCm?: number;
  closure?: Exclude<Closure, "unknown">; requireAvailable: boolean; requireVariantAndCart: boolean;
};
export type Observation = {
  kind: "observed_fact" | "merchant_statement" | "model_interpretation" | "inferred_cause" | "verified_test";
  text: string; sourceIds: string[];
};
export type MissingInformation = { question: string; reason: string; productId?: string; variantId?: string; sourceIds: string[] };
export type StorefrontOperation =
  | { type: "add_product_information"; pageId: string; section: InformationSection; position: "before_purchase" }
  | { type: "add_discovery_filter"; pageId: string; control: DiscoveryControl; verifiedAdjustableVariantIds: string[] };
export type MeasurementPlan = {
  hypothesis: string; primaryMetric: string; secondaryMetrics: string[]; possibleAdverseEffects: string[];
  requiredInstrumentation: string[]; baselinePeriod: string | null; comparisonPeriod: string | null;
  pageVersions: { original: string; proposed: string | null }; merchantFeedback: string | null;
  observedOutcomes: null; uncertainty: string[]; commercialImpact: "not_measured";
};
export type ModelUsage = { mode: "deterministic_local" | "synthetic" | "model"; provider: string; modelCalls: number; functionsExercised: string[] };
export type InvestigationPlan = {
  schemaVersion: 1; request: InvestigationRequest; objective: ShopperObjective; success: SuccessCondition;
  decision: "preview" | "no_change" | "needs_evidence" | "conflict" | "unsupported_fit" | "unsupported_task";
  summary: string; evidenceFingerprint: string; observations: Observation[]; hypotheses: string[];
  missingInformation: MissingInformation[]; operations: StorefrontOperation[];
  original: StorefrontDocument; proposed: StorefrontDocument | null; affectedProducts: string[]; affectedVariants: string[];
  verificationRequirements: string[]; restoration: { originalVersion: string; document: StorefrontDocument };
  measurement: MeasurementPlan; modelUsage: ModelUsage;
};
export type BrowserActionEvidence = { action: string; target: string; visibleText: string; pageState: string; success: boolean };
export type VerificationCheck = { key: string; label: string; passed: boolean; detail: string };
export type BrowserTaskRun = {
  viewport: "desktop" | "mobile"; version: "original" | "proposed"; taskCompleted: boolean;
  interactions: number; actions: BrowserActionEvidence[]; checks: VerificationCheck[];
  durationMs: number; screenshot?: string; error?: string;
};
export type VerificationReport = {
  schemaVersion: 1; evaluatedAt: string; evidenceFingerprint: string; originalVersion: string; proposedVersion: string | null;
  original: BrowserTaskRun[]; proposed: BrowserTaskRun[]; checks: VerificationCheck[];
  passed: boolean; commercialImpact: "not_measured"; remainingUncertainty: string[];
};
export type FixtureScenario = { id: string; label: string; description: string; request: InvestigationRequest; bundle: ProductEvidenceBundle };

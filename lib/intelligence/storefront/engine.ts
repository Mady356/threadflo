import { createHash } from "node:crypto";
import { parseShopperObjective } from "./model";
import type {
  EvidenceSource, InformationSection, InvestigationPlan, InvestigationRequest, MeasurementEvidence,
  ProductEvidenceBundle, ProductTruth, StorefrontDocument, StorefrontOperation, StorefrontPage,
  VariantTruth, VerificationCheck,
} from "./types";
export { parseShopperObjective } from "./model";

const canonical = (value: unknown): string => JSON.stringify(value, (_key, v) => v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
const digest = (value: unknown) => createHash("sha256").update(canonical(value)).digest("hex");
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const same = (a: unknown, b: unknown) => canonical(a) === canonical(b);
const distinct = <T>(values: T[]) => [...new Set(values)];

/** Retrieval timestamps do not manufacture revisions. Source facts, source identity/validity and page versions do. */
export function evidenceFingerprint(bundle: ProductEvidenceBundle): string {
  return digest({ ...bundle, capturedAt: undefined, sources: bundle.sources.map(({ retrievedAt: _retrieved, ...source }) => source) });
}

function sourceFor(bundle: ProductEvidenceBundle, id: string, productId: string, variantId: string, now: string): EvidenceSource | null {
  const source = bundle.sources.find(s => s.id === id);
  if (!source || !source.verified || source.businessId !== bundle.businessId || source.entityId !== bundle.entityId ||
      source.productId !== productId || source.variantId !== variantId ||
      !Number.isFinite(Date.parse(source.recordedAt)) || !Number.isFinite(Date.parse(source.retrievedAt)) ||
      !Number.isFinite(Date.parse(source.validUntil)) || Date.parse(source.recordedAt) > Date.parse(now) ||
      Date.parse(source.retrievedAt) > Date.parse(now) || Date.parse(source.recordedAt) > Date.parse(source.retrievedAt) ||
      Date.parse(source.validUntil) < Date.parse(now)) return null;
  return source;
}

function validateBundle(bundle: ProductEvidenceBundle) {
  if (bundle.storeId !== bundle.original.storeId || !bundle.businessId || !bundle.entityId) throw new Error("Storefront evidence scope does not match the store.");
  const products = new Set<string>(), variants = new Set<string>(), sources = new Set<string>();
  for (const product of bundle.products) {
    if (products.has(product.id)) throw new Error("Duplicate product identity in evidence.");
    products.add(product.id);
    for (const variant of product.variants) {
      if (variants.has(variant.id)) throw new Error("Duplicate variant identity in evidence.");
      variants.add(variant.id);
      if (![variant.pricePaise, variant.available, variant.reserved].every(v => Number.isSafeInteger(v) && v >= 0)) throw new Error("Prices and inventory require non-negative exact integers.");
    }
  }
  for (const source of bundle.sources) { if (sources.has(source.id)) throw new Error("Duplicate source identity in evidence."); sources.add(source.id); }
}

export function verifiedMeasurements(bundle: ProductEvidenceBundle, product: ProductTruth, variant: VariantTruth, now = new Date().toISOString()): MeasurementEvidence[] {
  return variant.measurements.filter(m => m.kind === "head_circumference" && m.productId === product.id && m.variantId === variant.id &&
    m.verification === "merchant_confirmed" && Number.isFinite(m.minCm) && Number.isFinite(m.maxCm) && m.minCm > 0 && m.minCm <= m.maxCm && m.maxCm <= 99 &&
    sourceFor(bundle, m.sourceId, product.id, variant.id, now)?.kind === "merchant_measurement");
}

export function verifiedClosure(bundle: ProductEvidenceBundle, product: ProductTruth, variant: VariantTruth, now = new Date().toISOString()): boolean {
  return variant.closure.state === "verified" && variant.closure.value !== "unknown" && variant.closure.sourceIds.length > 0 &&
    variant.closure.sourceIds.every(id => sourceFor(bundle, id, product.id, variant.id, now)?.kind === "verified_attribute");
}

function inventoryVerified(bundle: ProductEvidenceBundle, product: ProductTruth, variant: VariantTruth, now: string) {
  return sourceFor(bundle, variant.stockSourceId, product.id, variant.id, now)?.kind === "inventory" &&
    sourceFor(bundle, variant.priceSourceId, product.id, variant.id, now)?.kind === "inventory";
}

function eligibleVariants(bundle: ProductEvidenceBundle, page: StorefrontPage, now: string, closure = "adjustable") {
  return bundle.products.filter(p => page.productIds.includes(p.id)).flatMap(product => product.variants
    .filter(variant => verifiedClosure(bundle, product, variant, now) && variant.closure.value === closure && variant.available > 0 && inventoryVerified(bundle, product, variant, now))
    .map(variant => ({ product, variant })));
}

function selectProduct(bundle: ProductEvidenceBundle, request: InvestigationRequest) {
  const page = bundle.original.pages.find(p => p.id === request.target.pageId);
  if (!page) throw new Error("Choose a page in this store.");
  const productId = request.target.productId ?? (page.kind === "product" ? page.productIds[0] : undefined);
  const product = bundle.products.find(p => p.id === productId);
  if (productId && (!product || !page.productIds.includes(productId))) throw new Error("Product is outside the selected page.");
  const variant = product?.variants.find(v => v.id === (request.target.variantId ?? product.variants[0]?.id));
  if (request.target.variantId && !variant) throw new Error("Variant does not belong to this product.");
  return { page, product, variant };
}

function informationMatches(section: InformationSection, bundle: ProductEvidenceBundle, now: string): boolean {
  const product = bundle.products.find(p => p.id === section.productId), variant = product?.variants.find(v => v.id === section.variantId);
  if (!product || !variant || !section.sourceIds.length || !["Fit and measurements", "Product details"].includes(section.heading)) return false;
  if (section.measurement) {
    const approved = verifiedMeasurements(bundle, product, variant, now);
    if (!approved.length || approved.some(m => m.minCm !== approved[0].minCm || m.maxCm !== approved[0].maxCm) ||
        section.measurement.minCm !== approved[0].minCm || section.measurement.maxCm !== approved[0].maxCm ||
        !section.measurement.sourceIds.length || section.measurement.sourceIds.some(id => !approved.some(m => m.sourceId === id)) ||
        section.measurement.sourceIds.some(id => !section.sourceIds.includes(id))) return false;
  }
  if (section.closure && (!verifiedClosure(bundle, product, variant, now) || section.closure !== variant.closure.value)) return false;
  return Boolean(section.measurement || section.closure) && section.sourceIds.every(id => sourceFor(bundle, id, product.id, variant.id, now));
}

/** Controlled operations only. Facts are re-read and validated; model/page text never becomes executable code. */
export function applyOperations(original: StorefrontDocument, operations: StorefrontOperation[], bundle: ProductEvidenceBundle, now = new Date().toISOString()): StorefrontDocument {
  validateBundle(bundle);
  if (original.storeId !== bundle.storeId || !same(original, bundle.original)) throw new Error("Original page changed; investigate the current version again.");
  if (verifyDocumentClaims(original, bundle, now).some(check => !check.passed)) throw new Error("Existing storefront claims conflict with current verified evidence.");
  if (operations.length > 8) throw new Error("Preview operation limit exceeded.");
  const proposed = clone(original), identities = new Set<string>();
  for (const operation of operations) {
    const page = proposed.pages.find(p => p.id === operation.pageId);
    if (!page) throw new Error("Preview operation targets another page.");
    if (operation.type === "add_product_information") {
      const section = operation.section;
      if (page.kind !== "product" || !page.productIds.includes(section.productId) || operation.position !== "before_purchase" || !informationMatches(section, bundle, now))
        throw new Error("Product information does not match verified current variant evidence.");
      if (identities.has(section.id)) throw new Error("Duplicate preview operation.");
      identities.add(section.id);
      page.informationSections = [...page.informationSections.filter(s => s.id !== section.id), clone(section)];
    } else if (operation.type === "add_discovery_filter") {
      const available = eligibleVariants(bundle, page, now);
      const eligible = available.map(x => x.variant.id).sort();
      const expectedSources = distinct(available.flatMap(x => x.variant.closure.sourceIds)).sort();
      const control = operation.control;
      if (page.kind !== "collection" || control.kind !== "closure_filter" || control.label !== "Closure" || !control.availableOnly ||
          !same([...operation.verifiedAdjustableVariantIds].sort(), eligible) || !same([...control.eligibleVariantIds].sort(), eligible) ||
          !same([...control.sourceIds].sort(), expectedSources) || !eligible.length)
        throw new Error("Discovery control includes unsupported or unavailable variants.");
      if (identities.has(control.id)) throw new Error("Duplicate preview operation.");
      identities.add(control.id);
      page.discoveryControls = [...page.discoveryControls.filter(c => c.id !== control.id), clone(control)];
    } else throw new Error("Unsupported storefront operation.");
  }
  proposed.version = `preview-${digest({ original: original.version, operations }).slice(0, 20)}`;
  return proposed;
}

/** Checks visible commercial/product claims against current scoped truth, including freshness. */
export function verifyDocumentClaims(document: StorefrontDocument, bundle: ProductEvidenceBundle, now = new Date().toISOString()): VerificationCheck[] {
  validateBundle(bundle);
  const checks: VerificationCheck[] = [];
  const add = (key: string, label: string, passed: boolean, detail: string) => checks.push({ key, label, passed, detail });
  add("store_scope", "Correct store", document.storeId === bundle.storeId, "Preview and evidence must belong to the same store.");
  add("product_coverage", "Product coverage preserved", same(document.products.map(p => p.id).sort(), bundle.original.products.map(p => p.id).sort()), "Supported edits cannot add or remove product identities.");
  for (const visible of document.products) {
    const product = bundle.products.find(p => p.id === visible.id && p.designId === visible.designId);
    add(`product:${visible.id}`, "Product design identity", Boolean(product), "A product design must match its authoritative identity.");
    add(`variant_coverage:${visible.id}`, "Colourway coverage preserved", Boolean(product) && same(visible.variants.map(v => v.id).sort(), product!.variants.map(v => v.id).sort()), "Supported edits cannot hide or invent colourways.");
    for (const shown of visible.variants) {
      const variant = product?.variants.find(v => v.id === shown.id && v.colourwayId === shown.colourwayId);
      add(`variant:${shown.id}`, "Colourway identity", Boolean(variant), "Never transfer facts across colourways.");
      if (!variant || !product) continue;
      add(`inventory:${shown.id}`, "Current colourway price and availability", Boolean(inventoryVerified(bundle, product, variant, now)) &&
        shown.pricePaise === variant.pricePaise && shown.currency === variant.currency && shown.available === variant.available && shown.reserved === variant.reserved,
      "Exact colourway price, saleable count and reserved count must match fresh inventory evidence.");
      if (shown.fit) {
        const approved = verifiedMeasurements(bundle, product, variant, now);
        add(`fit:${shown.id}`, "Verified fit claim", approved.length > 0 && approved.every(m => m.minCm === shown.fit!.minCm && m.maxCm === shown.fit!.maxCm) && shown.fit.sourceIds.length > 0 && shown.fit.sourceIds.every(id => approved.some(m => m.sourceId === id)), "A displayed fit range requires current merchant-confirmed evidence for this variant.");
      }
      const closureText = shown.closureText ?? "";
      const claimedClosure = /\b(?:non[- ]adjustable|not adjustable|fixed[- ]size)\b/i.test(closureText) ? "fixed" : /\badjustable\b/i.test(closureText) ? "adjustable" : null;
      if (claimedClosure) add(`closure:${shown.id}`, "Verified closure claim", verifiedClosure(bundle, product, variant, now) && variant.closure.value === claimedClosure, "Unknown or suggested closure must not be presented as a verified product attribute.");
    }
  }
  for (const page of document.pages) {
    for (const section of page.informationSections) add(`section:${section.id}`, "Verified information section", page.productIds.includes(section.productId) && informationMatches(section, bundle, now), "Section claims and sources must match fresh exact-variant evidence.");
    for (const control of page.discoveryControls) add(`filter:${control.id}`, "Verified available-product filter", same([...control.eligibleVariantIds].sort(), eligibleVariants(bundle, page, now).map(x => x.variant.id).sort()) && control.availableOnly, "The filter must include every eligible variant and exclude sold-out, unknown and fixed-size variants.");
  }
  return checks;
}

export function buildInvestigation(bundle: ProductEvidenceBundle, request: InvestigationRequest, now = new Date().toISOString()): InvestigationPlan {
  validateBundle(bundle);
  const objective = parseShopperObjective(request), { page, product, variant } = selectProduct(bundle, request);
  const plan: InvestigationPlan = {
    schemaVersion: 1, request: clone(request), objective,
    success: { kind: objective.kind, description: objective.kind === "fit" ? `Determine from visible verified information whether this variant fits ${objective.targetCm} cm.` : objective.kind === "discovery" ? "Find a verified adjustable colourway that is available, select it and add it to the test cart." : "Clarify a supported shopping objective.",
      target: { ...request.target, productId: product?.id, variantId: variant?.id }, targetCm: objective.targetCm, closure: objective.closure, requireAvailable: true, requireVariantAndCart: true },
    decision: "unsupported_task", summary: "Choose a fit question with a circumference, or an available adjustable-product discovery task.",
    evidenceFingerprint: evidenceFingerprint(bundle), observations: [], hypotheses: [], missingInformation: [], operations: [],
    original: clone(bundle.original), proposed: null, affectedProducts: [], affectedVariants: [], verificationRequirements: ["task completion", "verified claims", "exact colourway price and availability", "desktop and mobile usability", "keyboard access", "variant selection", "test cart", "working navigation", "bounded rendering performance"],
    restoration: { originalVersion: bundle.original.version, document: clone(bundle.original) },
    measurement: { hypothesis: "Providing verified information or discovery controls may help shoppers complete their objective.", primaryMetric: "shopping_task_completion", secondaryMetrics: ["product discovery", "search success", "add-to-cart rate", "purchase conversion", "customer question frequency", "return reasons", "revenue and contribution margin where authorized"],
      possibleAdverseEffects: ["incorrect product claims", "hiding eligible colourways", "misleading stock/price", "page performance or accessibility regression"], requiredInstrumentation: ["consented storefront task events", "authorized baseline and comparison cohorts", "versioned page and product evidence", "merchant feedback", "order/refund/cost linkage before financial claims"], baselinePeriod: null, comparisonPeriod: null, pageVersions: { original: bundle.original.version, proposed: null }, merchantFeedback: null, observedOutcomes: null, uncertainty: ["A walkthrough cannot establish actual customer frequency or lost sales.", "Synthetic browser success does not demonstrate conversion or revenue uplift.", "No behavioral baseline or merchant commercial outcomes are available."], commercialImpact: "not_measured" },
    modelUsage: { mode: "deterministic_local", provider: "local-rules-v1", modelCalls: 0, functionsExercised: ["shopper objective interpretation", "product evidence validation", "structured preview planning"] },
  };
  const missing = (question: string, reason: string, sourceIds: string[] = []) => plan.missingInformation.push({ question, reason, productId: product?.id, variantId: variant?.id, sourceIds });
  plan.observations.push({ kind: "merchant_statement", text: request.objective, sourceIds: [] });
  if (objective.kind === "fit") {
    if (!product || !variant || page.kind !== "product") { plan.decision = "needs_evidence"; plan.summary = "Select the exact product colourway for the fit check."; missing("Which product colourway should be checked?", "Measurements must belong to the selected variant."); return plan; }
    plan.affectedProducts = [product.id]; plan.affectedVariants = [variant.id];
    const approved = verifiedMeasurements(bundle, product, variant, now);
    if (!approved.length) {
      plan.decision = "needs_evidence"; plan.summary = "A current, merchant-confirmed head measurement is needed for this colourway.";
      missing(`Please measure and confirm the minimum and maximum head circumference in centimetres for ${product.name}, ${variant.label}.`, "Adjustable closure, photographs and measurements from another colourway cannot establish fit.", variant.measurements.map(m => m.sourceId)); return plan;
    }
    const ranges = distinct(approved.map(m => `${m.minCm}:${m.maxCm}`));
    if (ranges.length > 1) { plan.decision = "conflict"; plan.summary = "Verified measurement sources disagree; resolve the conflict before changing this page."; missing("Which measurement source is correct for this colourway?", "The two confirmed ranges are contradictory.", approved.map(m => m.sourceId)); return plan; }
    const measurement = approved[0], targetCm = objective.targetCm!;
    const visibleProduct = bundle.original.products.find(p => p.id === product.id), visible = visibleProduct?.variants.find(v => v.id === variant.id);
    const shown = [visible?.fit, ...page.informationSections.filter(s => s.variantId === variant.id && s.productId === product.id).map(s => s.measurement)].filter(Boolean);
    plan.observations.push({ kind: "observed_fact", text: shown.length ? "The page contains a fit range for the selected colourway." : "The original page omits the selected colourway's measured fit range.", sourceIds: [] });
    plan.observations.push({ kind: "observed_fact", text: `Merchant-confirmed range: ${measurement.minCm}–${measurement.maxCm} cm for ${variant.label}.`, sourceIds: approved.map(m => m.sourceId) });
    if (shown.some(range => range!.minCm !== measurement.minCm || range!.maxCm !== measurement.maxCm)) { plan.decision = "conflict"; plan.summary = "The storefront fit range disagrees with the internal measurement source."; missing("Please resolve the storefront and internal measurement disagreement.", "A factual change requires an identified source and merchant review.", approved.map(m => m.sourceId)); return plan; }
    if (targetCm < measurement.minCm || targetCm > measurement.maxCm) { plan.decision = "unsupported_fit"; plan.summary = `The verified ${measurement.minCm}–${measurement.maxCm} cm range excludes ${targetCm} cm. Do not claim this colourway fits.`; return plan; }
    if (shown.length) { plan.decision = "no_change"; plan.summary = "The correct measurement is already visible for this colourway; no information edit is needed."; return plan; }
    if (!inventoryVerified(bundle, product, variant, now) || !visible || visible.pricePaise !== variant.pricePaise || visible.available !== variant.available || visible.reserved !== variant.reserved) { plan.decision = "conflict"; plan.summary = "Current storefront price or stock conflicts with product evidence."; missing("Please verify the selected colourway's current price and available/reserved stock.", "Do not publish a factual improvement over contradictory commercial evidence.", [variant.stockSourceId, variant.priceSourceId]); return plan; }
    const sourceIds = distinct(approved.map(m => m.sourceId));
    plan.operations = [{ type: "add_product_information", pageId: page.id, position: "before_purchase", section: { id: `fit-${digest({ product: product.id, variant: variant.id }).slice(0, 12)}`, productId: product.id, variantId: variant.id, heading: "Fit and measurements", measurement: { minCm: measurement.minCm, maxCm: measurement.maxCm, sourceIds }, sourceIds } }];
    plan.hypotheses = ["Making the exact verified measurement visible near colourway selection may let a shopper answer the fit question without guessing."];
  } else if (objective.kind === "discovery") {
    if (page.kind !== "collection" || objective.closure !== "adjustable") { plan.summary = "Choose an adjustable-product discovery task on a collection page."; return plan; }
    const checks = verifyDocumentClaims(bundle.original, bundle, now);
    if (checks.some(c => !c.passed)) { plan.decision = "conflict"; plan.summary = "Collection product information conflicts with current verified price, stock or product facts."; missing("Please verify the conflicting collection facts before enabling discovery.", "A filter must not hide or amplify unresolved source disagreements."); return plan; }
    const eligible = eligibleVariants(bundle, page, now);
    const ids = eligible.map(x => x.variant.id).sort();
    plan.affectedProducts = distinct(eligible.map(x => x.product.id)); plan.affectedVariants = ids;
    if (!eligible.length) { plan.decision = "needs_evidence"; plan.summary = "No currently available colourway has fresh verified adjustable-closure evidence."; missing("Please confirm closure type and current availability for the products you want shoppers to discover.", "Unknown, unverified or sold-out variants cannot be described as available adjustable caps."); return plan; }
    if (page.discoveryControls.some(c => c.kind === "closure_filter" && c.availableOnly && same([...c.eligibleVariantIds].sort(), ids))) { plan.decision = "no_change"; plan.summary = "A verified available-adjustable discovery control already supports this task."; return plan; }
    plan.observations.push({ kind: "observed_fact", text: "The original collection has no verified available-adjustable filter.", sourceIds: [] });
    plan.observations.push({ kind: "observed_fact", text: `${eligible.length} exact colourways have verified adjustable closure and available stock. Unknown, fixed-size and sold-out variants are excluded.`, sourceIds: distinct(eligible.flatMap(x => x.variant.closure.sourceIds)) });
    const sourceIds = distinct(eligible.flatMap(x => x.variant.closure.sourceIds));
    const control = { id: `closure-${digest(page.id).slice(0, 12)}`, kind: "closure_filter" as const, label: "Closure", availableOnly: true, sourceIds, eligibleVariantIds: ids };
    plan.operations = [{ type: "add_discovery_filter", pageId: page.id, control, verifiedAdjustableVariantIds: ids }];
    plan.hypotheses = ["A verified adjustable-and-available filter may shorten the journey to an eligible colourway without implying unknown products have adjustable closure."];
  } else { missing("What shopper objective should be tested?", "V1 supports measured head-fit questions and verified adjustable-product discovery."); return plan; }
  plan.proposed = applyOperations(bundle.original, plan.operations, bundle, now);
  plan.decision = "preview"; plan.summary = objective.kind === "fit" ? "A working preview adds the verified colourway measurement beside the purchase controls." : "A working preview adds a verified adjustable-and-available collection filter.";
  plan.measurement.hypothesis = plan.hypotheses[0]; plan.measurement.pageVersions.proposed = plan.proposed.version;
  return plan;
}

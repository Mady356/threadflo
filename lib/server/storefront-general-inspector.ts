/** Anonymous, bounded read-only browser investigation, independent of Threadflo's V1 renderer. */
import { createHash, randomUUID } from "node:crypto";
import type { Browser, BrowserContext, Frame, Page, Request } from "playwright";
import type { ActionCandidate, Approach, EvidenceRecord, GeneralInvestigation, GeneralObjective, InvestigationBudget, InvestigationMode,
  JourneyStep, KnowledgeGraph, ModelUsage, PageObservation, StorefrontReasoner, StorefrontTarget } from "@/lib/intelligence/storefront-v2/types";
import { parseObjective, suggestReviewObjectives } from "@/lib/intelligence/storefront-v2/objectives";
import { enrichFindings, interpretClauses, interpretObjective, suggestAction } from "@/lib/intelligence/storefront-v2/reasoning";
import { decomposeObjective, evaluateSemantic, reconcileFindings, type SemanticIntent } from "@/lib/intelligence/storefront-v2/semantics";
import { suggestInterpretations } from "@/lib/intelligence/storefront-v2/interpretations";
import { deduplicateFindings, diagnoseInvestigation, evaluateObjective } from "@/lib/intelligence/storefront-v2/diagnosis";
import { admittedURL, normalizeInvestigationBudget, validateTarget } from "./storefront-general/destinations";
import { pageVersion, productFromSnapshot, semanticSnapshot, stableId, visibleCurrencyDeclarations, isVariantControl, type SemanticSnapshot } from "./storefront-general/extract";
import { publicGET } from "./storefront-general/public-fetch";

export { normalizeInvestigationBudget, admittedURL as validatedStorefrontURL } from "./storefront-general/destinations";
export type GeneralInspectionOptions = {
  target: StorefrontTarget; mode: InvestigationMode; objectiveText?: string; viewport: "mobile" | "desktop";
  approach?: Approach; budget?: Partial<InvestigationBudget>; internalEvidence?: EvidenceRecord[]; reasoner?: StorefrontReasoner;
  onProgress?: (progress: { message: string; phase?: string; pages?: number; interactions?: number }) => Promise<void> | void;
};
type QueuedPage = { url: string; depth: number; reason: string; action: "open" | "follow_link"; score?: number; link?: SemanticSnapshot["links"][number] };
type Candidate = ActionCandidate & { selector?: string; control?: SemanticSnapshot["controls"][number]; score: number; depth: number; modelReason?: string; link?: SemanticSnapshot["links"][number] };
const POLICY_WORDS = /return|refund|shipping|delivery|policy|terms/i;
const FILTER_WORDS = /filter|sort|order by|refine/i;
const UNSAFE_CONTROL = /add to (?:cart|bag|basket)|buy(?: now)?|checkout|purchase|pay(?:ment)?|subscribe|sign.?up|sign.?in|log.?in|account|send|delete|remove|cancel order|contact|chat|upload/i;
const MAX_HTML = 768 * 1024;
const normalizeWords = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const universalObjective = (objective: GeneralObjective) => objective.requirements.some(requirement=>requirement.hard&&(requirement.quantifier==="all"||requirement.kind==="discovery"&&requirement.key==="enumerate_matches"));

function scopeFor(mode: InvestigationMode, objective: GeneralObjective, snapshot: SemanticSnapshot): NonNullable<GeneralInvestigation["scope"]> {
  if (mode === "review") return { kind: "review", variantSelection: "any", reason: "A bounded set of explicitly declared tasks covers the observed area; this is not an exhaustive store audit." };
  if (objective.intent === "compare" || objective.requirements.some(requirement => requirement.kind === "comparison")) return { kind: "comparison", variantSelection: "all_relevant", reason: "Inspect the named or contextually identified comparison subjects, then stop once the declared comparison has evidence." };
  if (objective.intent === "campaign") return { kind: "page", variantSelection: "selected", reason: "Evaluate the selected advertisement destination itself; an unrelated page cannot establish its landing-page promise." };
  const alternatives = objective.requirements.some(requirement => requirement.kind === "discovery" && requirement.key === "alternatives");
  const named = normalizeWords(objective.text).includes(normalizeWords(snapshot.heading));
  const selected = snapshot.kind === "product" && !alternatives && (objective.intent !== "find" || named || /\b(?:this|selected|current)\s+(?:product|item|cap|lamp|dress|option|variant)\b/i.test(objective.text) ||
    objective.requirements.some(requirement => requirement.key === "product_query"));
  if (selected) {
    if(universalObjective(objective))return {kind:"selected_product",variantSelection:"all_relevant",reason:"Check every explicitly offered relevant variant of this product. One qualifying option cannot establish a universal condition."};
    const optionRequested = objective.requirements.some(requirement => requirement.kind === "colour" || Boolean(requirement.scope?.variant) || ["size", "selected_option", "variant_comparison"].includes(requirement.key || ""));
    return { kind: "selected_product", variantSelection: optionRequested ? "any" : "selected", reason: optionRequested ?
      "Keep the selected product identity and inspect only options relevant to the explicit option constraints; other products cannot answer this task." :
      "Answer for the currently selected product and visible variant. Another colourway's fact cannot fill a missing fact for this selection." };
  }
  if (objective.intent === "information" && objective.requirements.every(requirement => ["information", "purchase_readiness"].includes(requirement.kind))) return { kind: "page", variantSelection: "selected", reason: "Find the requested public information through relevant policy navigation; unrelated catalogue coverage is unnecessary." };
  return { kind: "catalogue", variantSelection: "any", reason: "An existence task succeeds with a witnessed qualifying variant. Exhaustive relevant coverage is needed only before concluding that none qualifies." };
}

function linkRelevant(link: SemanticSnapshot["links"][number], objective: GeneralObjective, scope: NonNullable<GeneralInvestigation["scope"]>) {
  const text = `${link.text} ${new URL(link.url).pathname}`;
  const intent = semanticIntents.get(objective);
  if (intent?.clauses.some(clause => clause.answer === "eligibility") && /return|refund|exchange|polic/i.test(text)) return true;
  if (intent?.clauses.some(clause => clause.answer === "delivery") && /shipping|delivery|dispatch|polic/i.test(text)) return true;
  const policies = objective.requirements.filter(requirement => requirement.kind === "information" || requirement.kind === "purchase_readiness");
  const sourceProducts=policies.filter(requirement=>requirement.key==='policy_sources'&&requirement.scope?.product).map(requirement=>normalizeWords(requirement.scope!.product!));
  if(sourceProducts.length){
    const label=normalizeWords(link.text).replace(/^(?:view|read|see|open|shop)\s+(?:the\s+)?/,'').replace(/\s+(?:product page|product details|details)$/,'');
    return sourceProducts.includes(label)||/return|refund|policy|conditions/i.test(text);
  }
  const hasPolicy = policies.some(requirement => /^(?:return|shipping|warranty)/.test(requirement.key || "") || requirement.kind === "purchase_readiness");
  const fitInformation = policies.some(requirement => requirement.kind === "information" && typeof requirement.value === "number" && Boolean(requirement.unit) && /^(?:(?:head|palm|wrist|chest|bust|waist|hip|neck|hand|finger|foot)_circumference|circumference|dimensions|width|depth|height|length|diameter|strap_length|capacity|shoe_size|ease)$/.test(requirement.key || ""));
  if (scope.kind === "selected_product" || scope.kind === "page") {
    if (objective.intent === "campaign") return false;
    if (policies.some(requirement => requirement.key === "consistency") && /catalog|collection|equipment|shop|notes?|specification|details?|guide|wavelength|stock|price/i.test(text)) return true;
    if ((fitInformation || objective.requirements.some(requirement => requirement.kind === "fit")) && !POLICY_WORDS.test(text) && /fit|siz(?:e|ing)|measur|specification|product detail/i.test(text)) return true;
    if (policies.some(requirement => /^return/.test(requirement.key || "") || requirement.kind === "purchase_readiness") && /return|refund|policy|conditions|help|support|faq|before you (?:buy|choose)/i.test(text)) return true;
    if (policies.some(requirement => /^shipping/.test(requirement.key || "")) && /ship|delivery|dispatch|policy|help|support|faq/i.test(text)) return true;
    if (policies.some(requirement => /care|dishwasher|microwave/.test(requirement.key || "")) && /care|clean|wash|instruction|specification|detail/i.test(text)) return true;
    if (policies.some(requirement => requirement.key === "material") && /material|fabric|fibre|fiber|specification|detail/i.test(text)) return true;
    if (policies.some(requirement => /^warranty/.test(requirement.key || "")) && /warrant|guarantee|policy/i.test(text)) return true;
    return false;
  }
  return !POLICY_WORDS.test(text) || hasPolicy;
}

function requestedOption(label: string, objective: GeneralObjective) {
  const clean = normalizeWords(label.replace(/\s*[—–|]\s*(?:(?:₹|\$|€|£|INR|USD|EUR|GBP)\s*\d|sold out|available|in stock).*$/i, ""));
  if (!clean) return false;
  const aliases: Record<string, string> = { xs: "extra small", s: "small", m: "medium", l: "large", xl: "extra large" };
  const wanted = objective.requirements.filter(requirement=>requirement.operator!=="not"&&requirement.kind!=="exclusion").flatMap(requirement => [
    ...(requirement.kind === "colour" || ["size", "selected_option"].includes(requirement.key || "") ? [String(requirement.value)] : []),
    ...(requirement.scope?.variant ? [requirement.scope.variant] : []),
    ...(requirement.key === "variant_comparison" && Array.isArray(requirement.value) ? requirement.value : []),
  ]).map(normalizeWords);
  const matches=(value:string)=>clean===value||aliases[clean]===value||aliases[value]===clean||(` ${clean} `).includes(` ${value} `)||Boolean(aliases[value]&&(` ${clean} `).includes(` ${aliases[value]} `));
  if(objective.requirements.some(requirement=>(requirement.operator==="not"||requirement.kind==="exclusion")&&typeof requirement.value==="string"&&matches(normalizeWords(requirement.value))))return false;
  if(wanted.some(matches))return true;
  if(universalObjective(objective)||clean.length<=1)return false;
  const literal=new RegExp(`(?:^| )${clean.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?= |$)`,"gi"),text=normalizeWords(objective.text);
  return [...text.matchAll(literal)].some(match=>{const start=match.index!+(match[0].startsWith(' ')?1:0);return !/(?:\b(?:exclude|excluding|avoid|without|except|not|no)|\bdon t want|\bother than)\s+(?:(?:the|a|an|colour|color|option|variant)\s+)*$/.test(text.slice(Math.max(0,start-65),start));});
}

export function knowledgeFingerprint(input: KnowledgeGraph | GeneralInvestigation) {
  const knowledge = "knowledge" in input ? input.knowledge : input;
  return createHash("sha256").update(JSON.stringify(knowledge.pages.map(page => ({ url: page.url, version: page.version })).sort((a, b) => a.url.localeCompare(b.url)))).digest("hex");
}

function searchTerms(objective: GeneralObjective) {
  const explicit = objective.requirements.find(requirement => requirement.kind === "discovery" && requirement.key === "search");
  if (explicit && typeof explicit.value === "string") return explicit.value.slice(0, 100);
  const category = objective.requirements.find(requirement => requirement.kind === "category" && typeof requirement.value === "string");
  if (category) return String(category.value).slice(0, 100);
  const literal = objective.requirements.find(requirement => requirement.key === "product_query" && typeof requirement.value === "string");
  const terms = literal ? String(literal.value).split(/\s+/).filter(Boolean) : [];
  return terms.at(-1)?.slice(0, 100) || "";
}

const semanticIntents = new WeakMap<GeneralObjective, SemanticIntent>();

function linkScore(link: SemanticSnapshot["links"][number], objective: GeneralObjective, mode: InvestigationMode) {
  const label = `${link.text} ${link.context}`.toLowerCase();
  let score = 10;
  if (/shop|browse|collection|catalog|products|range|objects|pieces/i.test(link.text)) score += 20;
  if (/(?:₹|\$|€|£|\bINR\b|\bUSD\b)\s*[\d,]+|sold out|in stock/i.test(link.context)) score += 30;
  if (POLICY_WORDS.test(label)) score += objective.requirements.some(requirement => ["information", "purchase_readiness"].includes(requirement.kind)) ? 65 : -10;
  for (const requirement of objective.requirements) if (typeof requirement.value === "string" && requirement.value.length > 2 && label.includes(requirement.value.toLowerCase())) score += 10;
  if (mode === "review" && POLICY_WORDS.test(label)) score += 20;
  if (link.text.length > 3 && normalizeWords(objective.text).includes(normalizeWords(link.text))) score += 45;
  const intent = semanticIntents.get(objective);
  if (intent) {
    // Policy questions must reach the governing policy page; conditions are judged there, not guessed.
    if (intent.clauses.some(clause => clause.answer === "eligibility") && /return|refund|exchange/i.test(label)) score += 80;
    if (intent.clauses.some(clause => clause.answer === "delivery") && /shipping|delivery|dispatch/i.test(label)) score += 80;
    const terms = intent.clauses.flatMap(clause => clause.terms).filter(term => term.length > 3);
    score += 8 * terms.filter(term => label.includes(term.toLowerCase())).length;
  }
  return score;
}

function selectValue(control: SemanticSnapshot["controls"][number], objective: GeneralObjective): string | undefined {
  const options = control.options?.filter(option => !option.disabled && option.value !== control.value) ?? [];
  const label = control.name.toLowerCase();
  const sort = objective.requirements.find(requirement => requirement.kind === "navigation" && requirement.key === "sort");
  const sortingControl = /sort|order|arrange|sequence|price/i.test(label) && options.some(option => /low|high|cheap|expensive|ascend|descend/i.test(option.label + " " + option.value));
  if (sortingControl && (sort || objective.requirements.some(requirement => requirement.kind === "price"))) {
    const descending = sort && /desc|high/i.test(String(sort.value));
    return options.find(option => (descending ? /highest|high.*low|descending|most expensive|expensive.*first|price[-_ ]?desc|\bhigh\b/i :
      /lowest|low.*high|ascending|cheapest|least expensive|price[-_ ]?asc|\blow\b/i).test(option.label + " " + option.value))?.value;
  }
  if (/stock|availab/i.test(label) && objective.requirements.some(requirement => requirement.kind === "availability" && requirement.value === true)) return options.find(option => /available|in stock|hide sold/i.test(option.label) && !/all|any/i.test(option.label))?.value;
  for (const requirement of objective.requirements) {
    if (typeof requirement.value !== "string" || requirement.operator === "not") continue;
    const attributeControl = requirement.kind === "attribute" && (!requirement.key || label.includes(requirement.key) || ["adjustability", "closure"].includes(requirement.key) && /adjust|closure|fasten/i.test(label));
    if (requirement.kind === "colour" && /colou?r|shade|tone/i.test(label) || attributeControl || requirement.kind === "category" && /category|department|type/i.test(label)) {
      const option = options.find(candidate => candidate.label.toLowerCase().includes(String(requirement.value).toLowerCase())); if (option) return option.value;
    }
  }
}

function pageRecord(snapshot: SemanticSnapshot, version: string, status: number | undefined, loadMs: number, evidenceId: string): PageObservation {
  return { id: stableId("page", snapshot.url), url: snapshot.url, title: snapshot.heading || snapshot.title, kind: snapshot.kind, text: snapshot.text,
    version, evidenceIds: [evidenceId], links: snapshot.links.map(({ id, text, url, role, context }) => ({ id, text, url, role, context })),
    controls: snapshot.controls.map(({ id, role, name, type, options, value, checked, disabled, fieldName, group }) => ({ id, role, name, type, options, value, checked, disabled, fieldName, group })),
    viewportIssues: snapshot.viewportIssues, loadMs, status };
}

/** A target is a server-owned grant, never a URL/permission object accepted from an untrusted page. */
export async function runGeneralInvestigation(options: GeneralInspectionOptions): Promise<GeneralInvestigation> {
  const started = Date.now(), startedAt = new Date(started).toISOString(), budget = normalizeInvestigationBudget(options.budget);
  await validateTarget(options.target);
  const approach = options.approach ?? "deterministic", mode = options.mode;
  const interpreted = await interpretObjective(options.objectiveText || "Review this storefront for supported shopping obstacles.", { approach, reasoner: options.reasoner, budget });
  let objective = interpreted.objective;
  // Division of responsibility: shopper questions and constraints are decomposed into clauses and grounded against observed
  // store text after browsing. Storefront-experience reviews ("can a shopper …"), navigation, campaigns, unsupported actions and
  // body-measurement fit checks and explicit source-coverage audits keep their specialised existing evaluators.
  const experienceReview = /\b(?:can|could|would|will|does|do|is it (?:easy|possible) for)\s+(?:a|the|any)?\s*(?:shopper|customer|visitor|buyer|user)s?\b|^(?:inspect|review|audit|assess|evaluate)\b/i.test(options.objectiveText || "");
  const bodyFit = /\bfits?\b/i.test(options.objectiveText || "") && objective.requirements.some(requirement => /_circumference$/.test(requirement.key || "") && requirement.kind === "information");
  const semanticApplies = mode === "directed" && Boolean(options.objectiveText) && !experienceReview && !bodyFit && !["navigate", "campaign", "unsupported"].includes(objective.intent) &&
    !objective.requirements.some(requirement => ["navigation", "campaign"].includes(requirement.kind) || ["restricted_action", "policy_sources"].includes(requirement.key || "") || requirement.sourceScope === "cross_source");
  const semanticIntent: SemanticIntent | undefined = semanticApplies ? await interpretClauses(options.objectiveText!, { approach, reasoner: options.reasoner, budget, usage: interpreted.usage }) : undefined;
  if (semanticIntent) semanticIntents.set(objective, semanticIntent);
  let planningObjective = objective;
  const modelUsage: ModelUsage = interpreted.usage;
  const knowledge: KnowledgeGraph = { storefrontId: options.target.id, pages: [], products: [], policies: [], evidence: [], inspectedAt: startedAt };
  for (const evidence of options.internalEvidence ?? []) {
    if (evidence.kind !== "internal_record") throw new Error("Only separately authorized internal evidence may enter the merchant-fact boundary");
    admittedURL(evidence.url, options.target);
    knowledge.evidence.push(structuredClone(evidence));
  }
  const journey: JourneyStep[] = [], visited = new Set<string>(), versionByURL = new Map<string, string>(), pending: QueuedPage[] = [
    { url: admittedURL(options.target.startUrl, options.target).href, depth: 0, reason: "Open the merchant-selected approved storefront page.", action: "open" },
  ];
  const budgetExhausted: string[] = [], denied: string[] = [], consoleErrors: string[] = [];
  const coverageLimits: string[] = [];
  const fetchedDocuments = new Set<string>();
  let interactions = 0, navigationDepth = 0, automationError: string | undefined, context: BrowserContext | undefined, browser: Browser | undefined;
  let targetProductOnly = false, searchDone = false, activeDepth = 0, activeStatus: number | undefined, activeLoadMs = 0, activeVersion = "";
  let scope: NonNullable<GeneralInvestigation["scope"]> | undefined, terminalRequested = false, goalSatisfied = false, lastObservedURL = options.target.startUrl;
  let selectedProductIds: string[] | undefined, selectedVariantIds: string[] | undefined;
  let selectedVariantCoverageComplete=false;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  let tasksSelected: GeneralInvestigation["tasksSelected"] = [];
  let objectives: GeneralObjective[] | undefined;
  const active = () => !terminalRequested && Date.now() - started < budget.maxRuntimeMs && interactions < budget.maxInteractions && !budgetExhausted.length;
  const remaining = () => Math.max(1, Math.min(5000, budget.maxRuntimeMs - (Date.now() - started)));
  const progress = async (message: string, phase = "investigating") => options.onProgress?.({ message, phase, pages: knowledge.pages.length, interactions });
  const record = async (action: JourneyStep["action"], target: string, reason: string, outcome: JourneyStep["outcome"], evidenceIds: string[] = [], detail?: string) => {
    if (!["observe", "stop"].includes(action)) interactions = Math.min(budget.maxInteractions, interactions + 1);
    journey.push({ id: `step-${journey.length + 1}`, action, target: target.slice(0, 300), reason: reason.slice(0, 600),
      url: context?.pages()[0]?.url() || lastObservedURL, depth: activeDepth, elapsedMs: Date.now() - started, evidenceIds, outcome, detail });
    await progress(reason);
  };
  const observe = async (page: Page, reason: string) => {
    const snapshot = await semanticSnapshot(page), version = versionByURL.get(page.url()) || activeVersion || pageVersion(snapshot.text);
    lastObservedURL = snapshot.url;
    visited.add(snapshot.url);
    const actualURL = admittedURL(snapshot.url, options.target).href;
    // A page's hidden canonical tag is an untrusted hint, not an authorized product mapping.
    try { snapshot.canonical = admittedURL(snapshot.canonical, options.target).href === actualURL ? snapshot.canonical : actualURL; }
    catch { snapshot.canonical = actualURL; }
    snapshot.links = snapshot.links.flatMap(link => {
      try { return [{ ...link, url: admittedURL(link.url, options.target).href }]; }
      catch { denied.push("An out-of-scope navigation reference was omitted from the saved shopping graph."); return []; }
    });
    const evidenceId = `display-${knowledge.evidence.filter(evidence => evidence.kind === "browser_display").length + 1}`;
    const evidence: EvidenceRecord = { id: evidenceId, url: snapshot.url, pageVersion: version, kind: "browser_display", text: snapshot.text,
      observedAt: new Date().toISOString(), locator: "Visible main document, native labels and controls, plus explicit visible storefront currency declarations" };
    knowledge.evidence.push(evidence);
    let currencyEvidenceIds: string[] = [];
    if (!snapshot.currencyHint) {
      const declarations = knowledge.evidence.filter(source => source.kind === "browser_display").flatMap(source => visibleCurrencyDeclarations(source.text).map(declaration => ({ ...declaration, evidenceId: source.id })));
      const currencies = [...new Set(declarations.map(declaration => declaration.currency))];
      if (currencies.length === 1) {
        snapshot.currencyHint = currencies[0];
        currencyEvidenceIds = [...new Set(declarations.filter(declaration => declaration.currency === snapshot.currencyHint).map(declaration => declaration.evidenceId))];
      }
    }
    const oldIndex = knowledge.pages.findIndex(row => row.url === snapshot.url), row = pageRecord(snapshot, version, activeStatus, activeLoadMs, evidenceId);
    if (oldIndex >= 0) { row.evidenceIds = [...knowledge.pages[oldIndex].evidenceIds, evidenceId]; knowledge.pages[oldIndex] = row; }
    else knowledge.pages.push(row);
    const product = productFromSnapshot(snapshot, row.id, [evidenceId], currencyEvidenceIds);
    if (product) {
      const previous = knowledge.products.find(candidate => candidate.id === product.id);
      if(previous&&normalizeWords(previous.name)!==normalizeWords(product.name)) {
        coverageLimits.push("A native choice changed the visible product identity; its facts were not merged with the earlier product or used for complete catalogue conclusions.");
      }else if (!previous) {evidence.productId = product.id; evidence.variantId = product.variants[0].id;knowledge.products.push(product);}
      else {
        evidence.productId = product.id; evidence.variantId = product.variants[0].id;
        const variant = product.variants[0], old = previous.variants.findIndex(candidate => candidate.id === variant.id);
        if (old < 0) previous.variants.push(variant); else previous.variants[old] = variant;
        previous.evidenceIds.push(evidenceId);
      }
    }
    if (snapshot.kind === "policy") {
      const kind = /return|refund/i.test(`${snapshot.heading} ${snapshot.url}`) ? "returns" : /shipping|delivery/i.test(`${snapshot.heading} ${snapshot.url}`) ? "shipping" : "purchase";
      const old = knowledge.policies.findIndex(policy => policy.url === snapshot.url);
      const policy = { id: stableId("policy", snapshot.url), kind: kind as "returns" | "shipping" | "purchase", url: snapshot.url, title: snapshot.heading, text: snapshot.text, evidenceIds: [evidenceId] };
      if (old < 0) knowledge.policies.push(policy); else knowledge.policies[old] = policy;
    }
    await record("observe", snapshot.heading, reason, "succeeded", [evidenceId]);
    return snapshot;
  };
  const terminalCheck = async () => {
    if (!scope || terminalRequested) return terminalRequested;
    if (semanticApplies && semanticIntent) {
      const semantic = evaluateSemantic(semanticIntent, knowledge, { completeCoverage: false });
      if (semantic.covered) {
        const exhaustive = semanticIntent.clauses.some(clause => clause.quantifier === "all");
        const done = !exhaustive && (semantic.evaluation.outcome === "successful" || semantic.evaluation.outcome === "blocked" && semantic.conflicts.length > 0);
        // The vocabulary-bound evaluator must not stop a grounded task early (e.g. on a currency or option ambiguity it cannot resolve).
        if (!done) return false;
        terminalRequested = true; goalSatisfied = semantic.evaluation.outcome === "successful";
        await record("stop", scope.kind, goalSatisfied ? "Every decomposed clause is answered or decided from scoped evidence for the exact option. Stop without visiting unrelated pages." :
          "The exact option has conflicting published values. Stop and report the conflict instead of resolving it.", goalSatisfied ? "succeeded" : "blocked", semantic.evaluation.evidenceIds);
        return true;
      }
    }
    const declared = objectives?.length ? objectives : [objective];
    const evaluated = declared.map(task => ({ task, evaluation: evaluateObjective(task, knowledge, { journey, completeCoverage: false, selectedProductIds, selectedVariantIds }) }));
    const unresolved = evaluated.find(item => !["successful", "unsupported", "ambiguous"].includes(item.evaluation.outcome));
    const nextObjective = unresolved?.task || evaluated[0].task;
    if (planningObjective.text !== nextObjective.text) {
      planningObjective = nextObjective;
      for (const candidate of pending) if (candidate.link) {
        candidate.score = linkScore(candidate.link, planningObjective, mode) - candidate.depth;
        candidate.reason = `Follow the visible “${candidate.link.text}” link to check the next declared task: ${planningObjective.text}`;
      }
      pending.sort((a, b) => (b.score || 0) - (a.score || 0));
    }
    const allSuccessful = evaluated.every(item => item.evaluation.outcome === "successful");
    const directedAbstention = mode === "directed" && ["unsupported", "ambiguous"].includes(evaluated[0].evaluation.outcome);
    const selectedConflict = mode === "directed" && scope.kind === "selected_product" && evaluated[0].evaluation.outcome === "blocked" &&
      evaluated[0].evaluation.candidates.some(candidate => candidate.checks.some(check => check.status === "conflict"));
    if (!allSuccessful && !directedAbstention && !selectedConflict) return false;
    terminalRequested = true; goalSatisfied = allSuccessful;
    await record("stop", scope.kind, allSuccessful ? "All hard requirements of the declared task now have browser evidence. Stop without visiting unrelated pages or options." :
      directedAbstention ? "The declared objective requires clarification or an unsupported action. Stop and preserve the ambiguity instead of inventing a shopping preference." :
      "The selected product has conflicting decision-critical evidence. Stop for merchant resolution; another product or colourway cannot resolve this selection.", allSuccessful ? "succeeded" : "blocked",
      [...new Set(evaluated.flatMap(item => item.evaluation.evidenceIds))]);
    return true;
  };
  const variantWorkNeeded = () => planningObjective.requirements.some(requirement => ["category", "colour", "price", "availability", "fit", "attribute", "use", "exclusion", "comparison"].includes(requirement.kind) ||
    requirement.kind === "information" && !/^(?:return|shipping|warranty|policy_sources$)/.test(requirement.key || "") || requirement.kind==="discovery"&&requirement.key==="enumerate_matches");
  const readOnlyAction = async (page: Page, action: () => Promise<unknown>) => {
    let startedNavigation = false, navigated = false, resolveStarted!: () => void, resolveNavigated!: () => void;
    const began = new Promise<void>(resolve => { resolveStarted = resolve; }), committed = new Promise<void>(resolve => { resolveNavigated = resolve; });
    const requested = (request: Request) => { if (request.isNavigationRequest() && request.frame() === page.mainFrame()) { startedNavigation = true; resolveStarted(); } };
    const navigation = (frame: Frame) => { if (frame === page.mainFrame()) { navigated = true; resolveNavigated(); } };
    page.on("request", requested); page.on("framenavigated", navigation);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await action();
      await Promise.race([began, new Promise<void>(resolve => { timer = setTimeout(resolve, Math.min(120, remaining())); })]);
      if (timer) clearTimeout(timer);
      if (startedNavigation && !navigated) await Promise.race([committed, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("Read-only navigation did not settle")), remaining()); })]);
      if (startedNavigation) await page.waitForLoadState("domcontentloaded", { timeout: remaining() });
      return startedNavigation;
    } finally { if (timer) clearTimeout(timer); page.off("request", requested); page.off("framenavigated", navigation); }
  };
  const submitGETForm = async (page: Page, control: SemanticSnapshot["controls"][number], snapshot: SemanticSnapshot) => {
    if (control.formMethod !== "GET" || !control.formAction || !active()) return false;
    admittedURL(control.formAction, options.target);
    const submit = snapshot.controls.find(candidate => candidate.role === "button" && candidate.type === "submit" && candidate.formMethod === "GET" && candidate.formAction === control.formAction &&
      (!control.formSelector || candidate.formSelector === control.formSelector) &&
      !UNSAFE_CONTROL.test(candidate.name) && /apply|filter|sort|show|update|refresh|find|search|go|view|selection|choose/i.test(candidate.name));
    if (!submit) return false;
    await readOnlyAction(page, () => page.locator(submit.selector).click({ timeout: remaining() }));
    await record("click", submit.name, "Apply the visible public GET form so the selected discovery or variant controls actually take effect.", "succeeded");
    return true;
  };

  try {
    const { chromium } = await import("playwright");
    browser = await chromium.launch({ channel: "chrome", headless: true, timeout: remaining(), args: ["--disable-background-networking", "--disable-component-update", "--disable-sync"] });
    context = await browser.newContext({ viewport: options.viewport === "mobile" ? { width: 390, height: 844 } : { width: 1440, height: 1000 },
      serviceWorkers: "block", acceptDownloads: false, locale: "en-IN", permissions: [], reducedMotion: "reduce" });
    // tsx preserves local function names with this inert helper inside serialized DOM readers.
    await context.addInitScript({ content: "globalThis.__name = (value) => value;" });
    const page = await context.newPage();
    deadline = setTimeout(() => { void context?.close().catch(() => undefined); }, Math.max(1, budget.maxRuntimeMs - (Date.now() - started)));
    page.setDefaultTimeout(remaining());
    page.on("pageerror", () => consoleErrors.push("The page raised a browser-script error."));
    page.on("dialog", dialog => { denied.push("Unexpected dialog refused."); void dialog.dismiss(); });
    page.on("download", download => { denied.push("Download refused."); void download.cancel(); });
    context.on("page", popup => { if (popup !== page) { denied.push("Popup refused."); void popup.close(); } });
    await context.routeWebSocket("**/*", socket => { denied.push("WebSocket refused."); socket.close(); });
    await context.route("**/*", async route => {
      const request = route.request();
      try {
        if (request.method() !== "GET" || ["xhr", "fetch", "websocket", "eventsource"].includes(request.resourceType())) throw new Error("Only public read-only document and static-resource GET requests are allowed");
        if (Date.parse(options.target.approval.expiresAt) <= Date.now()) throw new Error("Storefront approval expired during inspection");
        const url = admittedURL(request.url(), options.target);
        if (request.resourceType() === "document" && !fetchedDocuments.has(url.href)) {
          if (fetchedDocuments.size >= budget.maxPages) { budgetExhausted.push("pages"); throw new Error("Page budget reached"); }
          fetchedDocuments.add(url.href);
        }
        const safeHeaders = Object.fromEntries(Object.entries(request.headers()).filter(([name]) => ["accept", "accept-language", "user-agent", "sec-fetch-dest", "sec-fetch-mode", "sec-fetch-site"].includes(name.toLowerCase())));
        // APIRequestContext otherwise silently reattaches its automatic cookie jar.
        safeHeaders.cookie = ""; safeHeaders.authorization = "";
        const response = options.target.kind === "approved_public" ? await publicGET(url, safeHeaders, remaining(), MAX_HTML) : await (async () => {
          const local = await route.fetch({ headers: safeHeaders, maxRedirects: 0, timeout: remaining() });
          await context?.clearCookies();
          return { status: local.status(), headers: local.headers(), body: await local.body() };
        })();
        if (response.status >= 300 && response.status < 400) {
          const location = response.headers.location;
          if (location) admittedURL(new URL(location, url).href, options.target);
          throw new Error("Automatic redirects require a separately observed and approved destination");
        }
        const body = response.body;
        if (body.length > MAX_HTML) throw new Error("Public response exceeds the inspection byte budget");
        if (request.resourceType() === "document") {
          const contentType = response.headers["content-type"] ?? "";
          if (!contentType.includes("text/html")) throw new Error("The destination did not provide a readable HTML page");
          versionByURL.set(url.href, pageVersion(body.toString("utf8")));
          activeStatus = response.status;
        }
        const responseHeaders = { ...response.headers }; delete responseHeaders["set-cookie"];
        await route.fulfill({ status: response.status, headers: responseHeaders, body });
      } catch {
        denied.push("A request outside the approved read-only inspection boundary was refused.");
        await route.abort("blockedbyclient").catch(() => undefined);
      }
    });

    while (pending.length && active() && visited.size < budget.maxPages) {
      const next = pending.shift()!;
      if (visited.has(next.url)) continue;
      activeDepth = next.depth; navigationDepth = Math.max(navigationDepth, next.depth);
      const loading = Date.now();
      let opened = false;
      try {
        const response = await page.goto(next.url, { waitUntil: "domcontentloaded", timeout: remaining() });
        activeStatus = response?.status(); activeLoadMs = Date.now() - loading; activeVersion = versionByURL.get(page.url()) ?? "";
        visited.add(next.url);
        opened = true;
        await record(next.action, next.url, next.reason, "succeeded");
        let snapshot = await observe(page, "Record the visible page, navigation, controls and displayed product information.");
        if (!["product","collection","search","policy"].includes(snapshot.kind) && next.link?.context && /(?:₹|\$|€|£|\bINR\b|\bUSD\b|\bEUR\b|\bGBP\b)\s*\d|\b(?:in stock|sold out)\b/i.test(next.link.context)) coverageLimits.push("A visible offered-product link did not yield a recognized product observation; complete negative catalogue coverage cannot be claimed.");
        if (mode === "review" && !tasksSelected.length) {
          tasksSelected = suggestReviewObjectives(knowledge, 3);
          objectives = tasksSelected.map(task => parseObjective(task.objective));
          objective = objectives[0] ?? parseObjective("Can a shopper find the public product information and purchasing conditions?");
          planningObjective = objective;
          await record("observe", "Review plan", "Declare the bounded shopper tasks selected from the observed page structure before following further links.", "succeeded", knowledge.pages.at(-1)?.evidenceIds,
            tasksSelected.map(task => `${task.objective} — ${task.reason}`).join("\n"));
        }
        if (/verify (?:you are|you're) human|access denied|captcha|sign in to (?:continue|view)|log in to (?:continue|view)|robot check|attention required/i.test(snapshot.text)) {
          await record("stop", snapshot.heading, "The public page requires access or bot verification. No bypass was attempted.", "blocked", knowledge.pages.at(-1)?.evidenceIds);
          break;
        }
        if (activeStatus && activeStatus >= 400) {
          await record("observe", next.url, "The linked page returned an HTTP error rather than a working shopping page.", "blocked", knowledge.pages.at(-1)?.evidenceIds, `HTTP ${activeStatus}`);
          continue;
        }
        if (snapshot.text.length < 25 || /Unhandled Runtime Error|Application error:|Build Error/.test(snapshot.text)) {
          automationError = "The page did not provide usable storefront content."; break;
        }
        if (!scope) {
          scope = scopeFor(mode, objective, snapshot); targetProductOnly = scope.kind === "selected_product";
          if (scope.kind === "selected_product") {
            const selected = productFromSnapshot(snapshot, stableId("page", snapshot.url), []);
            selectedProductIds = selected ? [selected.id] : undefined;
            selectedVariantIds = scope.variantSelection === "selected" && selected ? [selected.variants[0].id] : undefined;
          }
          await record("observe", "Investigation scope", scope.reason, "succeeded", knowledge.pages.at(-1)?.evidenceIds);
        }
        if (await terminalCheck()) break;
        if (snapshot.kind === "product" && variantWorkNeeded()) {
          const disclosures = snapshot.controls.filter(control => control.primary !== false && control.type === "summary" && /specification|product detail|description|material|fabric|fibre|fiber|fit|siz(?:e|ing)|measure|care|instruction/i.test(control.name));
          for (const control of disclosures.slice(0, 4)) {
            if (!active()) break;
            const summary = page.locator(control.selector);
            const alreadyOpen = await summary.evaluate(element => element.parentElement instanceof HTMLDetailsElement && element.parentElement.open);
            if (alreadyOpen) continue;
            await readOnlyAction(page, () => summary.click({ timeout: remaining() }));
            await record("click", control.name, "Open the visible product-information disclosure relevant to the declared decision requirements.", "succeeded");
            snapshot = await observe(page, "Record the information actually exposed by the product disclosure.");
            if (await terminalCheck()) break;
          }
        }
        if (terminalRequested) break;

        // Native product controls are exercised without adding to cart or submitting a purchase form.
        if (snapshot.kind === "product" && scope.variantSelection !== "selected" && variantWorkNeeded()) {
          const variants = snapshot.controls.filter(control => control.role === "combobox" && control.options && !control.disabled && isVariantControl(control));
          const radios = snapshot.controls.filter(control => control.role === "radio" && !control.disabled && isVariantControl(control));
          const buttonOptions = snapshot.controls.filter(control => control.role === "button" && !control.disabled && isVariantControl(control) && !UNSAFE_CONTROL.test(control.name));
          const hasUnseenDisabledOptions=snapshot.controls.some(control=>isVariantControl(control)&&
            (control.role==="combobox"&&(control.disabled||control.options?.some(option=>option.disabled&&!/^(?:choose|select|please select|--)/i.test(option.label)))||
              ["radio","button"].includes(control.role)&&control.disabled));
          if(universalObjective(planningObjective)&&hasUnseenDisabledOptions)coverageLimits.push("Disabled offered options could not be independently selected; a universal positive claim remains unverified.");
          type Choice={control:SemanticSnapshot["controls"][number];value:string;label:string;kind:"select"|"radio"|"button"};
          const axes:Choice[][]=variants.map(control=>control.options!.filter(option=>!option.disabled&&(!/^(?:choose|select|please select|--)/i.test(option.label)||Boolean(option.value))).map(option=>({control,value:option.value,label:option.label,kind:"select"})));
          for(const [kind,controls] of [["radio",radios],["button",buttonOptions]] as const){
            const groups=new Map<string,typeof controls[number][]>();
            for(const control of controls){const key=`${control.formSelector||""}|${control.fieldName||control.groupSelector||control.group||control.id}`;groups.set(key,[...(groups.get(key)||[]),control]);}
            for(const group of groups.values())axes.push(group.map(control=>({control,value:control.value||"",label:control.name.replace(/^(?:see|view|choose|select)\s+/i,""),kind})));
          }
          const possibleCombinations=axes.reduce((count,axis)=>count*axis.length,1);
          if(axes.length>3||possibleCombinations>12)coverageLimits.push("More native option combinations existed than the bounded variant walkthrough covered.");
          if(radios.length>8)coverageLimits.push("Additional radio options remained outside the bounded variant walkthrough.");
          if(buttonOptions.length>12)coverageLimits.push("Additional product option buttons remained outside the bounded variant walkthrough.");
          let combinations:Choice[][]=[[]];
          for(const axis of axes.slice(0,3)){
            const requested=axis.filter(choice=>requestedOption(choice.label,planningObjective));
            const eligible=requested.length?requested:axis;
            combinations=combinations.flatMap(combination=>eligible.map(choice=>[...combination,choice])).slice(0,12);
          }
          let completedCombinations=0;
          for(const combination of combinations){
            if(!active()||!variantWorkNeeded())break;
            let changed=false;
            for(const choice of combination){
              if(!active())break;
              const {control,value,kind}=choice,locator=page.locator(control.selector);
              if(kind==="select"&&await locator.inputValue()===value||kind==="radio"&&await locator.isChecked())continue;
              if(kind==="button"&&(await locator.getAttribute("aria-pressed")==="true"||await locator.getAttribute("aria-selected")==="true"||control.fieldName&&new URL(page.url()).searchParams.get(control.fieldName)===value))continue;
              if(control.formAction)admittedURL(control.formAction,options.target);
              const navigated=await readOnlyAction(page,()=>kind==="select"?locator.selectOption(value,{timeout:remaining()}):kind==="radio"?locator.check({timeout:remaining()}):locator.click({timeout:remaining()}));changed=true;
              await record("select_option",control.name,"Inspect this native choice's own displayed facts without a purchase action.","succeeded");
              if(!navigated&&kind!=="button")await submitGETForm(page,control,snapshot);
            }
            if(changed){snapshot=await observe(page,"Record the full native choice combination and its own displayed facts.");await terminalCheck();}
            let observed=true;
            for(const choice of combination){
              const locator=page.locator(choice.control.selector);
              if(choice.kind==="select"&&await locator.inputValue()!==choice.value||choice.kind==="radio"&&!await locator.isChecked())observed=false;
              if(choice.kind==="button"){
                const label=normalizeWords(choice.label.replace(/\s*[—–|]\s*(?:(?:₹|\$|€|£|INR|USD|EUR|GBP)\s*\d|sold out|available|in stock).*$/i,""));
                const selected=Object.values(snapshot.optionState).some(value=>normalizeWords(value)===label);
                if(!selected&&!(choice.control.fieldName&&new URL(page.url()).searchParams.get(choice.control.fieldName)===choice.value))observed=false;
              }
            }
            if(observed)completedCombinations++;else coverageLimits.push("A requested native choice combination was not confirmed in the observed control state.");
          }
          if(scope.kind==="selected_product"&&universalObjective(planningObjective)&&active()&&!coverageLimits.length&&axes.length>0&&
            completedCombinations===combinations.length&&!hasUnseenDisabledOptions)selectedVariantCoverageComplete=true;
        }
        if (terminalRequested) break;

        // Search is a public GET interaction; arbitrary contact, account and purchase forms are never submitted.
        const query = searchTerms(planningObjective);
        const search = snapshot.controls.find(control => control.role === "textbox" && ["text", "search", "textarea"].includes(control.type || "text") && /search|find|look for/i.test(control.name) && control.formMethod === "GET" && control.formAction);
        const explicitSearch = planningObjective.requirements.some(requirement => requirement.kind === "discovery" && requirement.key === "search");
        if (!targetProductOnly && scope.kind !== "page" && (scope.kind !== "comparison" || explicitSearch) && !searchDone && query && search && active() && fetchedDocuments.size < budget.maxPages) {
          admittedURL(search.formAction!, options.target);
          searchDone = true;
          await page.locator(search.selector).fill(query, { timeout: remaining() });
          await record("search", search.name, `Use the page's public search for the objective terms: ${query}.`, "succeeded");
          await readOnlyAction(page, () => page.locator(search.selector).press("Enter", { timeout: remaining() }));
          snapshot = await observe(page, "Read the actual public search result and any empty-result message.");
          if (await terminalCheck()) break;
          if (!visited.has(page.url()) && visited.size < budget.maxPages) visited.add(page.url());
        }
        if (["collection", "search"].includes(snapshot.kind)) {
          let formControl: SemanticSnapshot["controls"][number] | undefined;
          for (const control of snapshot.controls.filter(control => control.role === "combobox" && !control.disabled)) {
            if (!active()) break;
            const value = selectValue(control, planningObjective); if (value === undefined) continue;
            const navigated = await readOnlyAction(page, () => page.locator(control.selector).selectOption(value, { timeout: remaining() }));
            await record("select_option", control.name, "Use the visible filter or sorting option that corresponds to an explicit shopper constraint.", "succeeded");
            if (!navigated && control.formMethod === "GET") formControl = control;
            snapshot = await observe(page, "Read the product results after the visible discovery control changed.");
          }
          const limit = planningObjective.requirements.find(requirement => requirement.kind === "price" && ["lt", "lte"].includes(requirement.operator) && typeof requirement.value === "number");
          const maximum = snapshot.controls.find(control => control.role === "textbox" && /max|under|below|budget|price limit/i.test(control.name) && control.formMethod === "GET" && control.type === "number");
          if (limit && maximum && active()) {
            await page.locator(maximum.selector).fill(String(Number(limit.value) / 100), { timeout: remaining() });
            await record("click", maximum.name, "Set the public maximum-price control from the shopper's explicit monetary limit; final constraints are still checked exactly.", "succeeded");
            formControl = maximum;
          }
          if (planningObjective.requirements.some(requirement => requirement.kind === "availability" && requirement.value === true)) {
            const available = snapshot.controls.find(control => control.role === "checkbox" && /available|in stock|hide sold out/i.test(control.name) && !control.disabled);
            if (available && active() && !await page.locator(available.selector).isChecked()) {
              const navigated = await readOnlyAction(page, () => page.locator(available.selector).check({ timeout: remaining() }));
              await record("click", available.name, "Use the displayed availability filter for the explicit in-stock requirement.", "succeeded");
              if (!navigated && available.formMethod === "GET") formControl = available;
              snapshot = await observe(page, "Record the remaining visible products after availability filtering.");
            }
          }
          if (formControl && active() && await submitGETForm(page, formControl, snapshot)) snapshot = await observe(page, "Record the actual result after applying the public discovery form.");
          if (await terminalCheck()) break;
        }

        const candidates: Candidate[] = snapshot.links.flatMap(link => {
          try {
            const url = admittedURL(link.url, options.target).href;
            if (visited.has(url) || pending.some(candidate => candidate.url === url) || !linkRelevant(link, planningObjective, scope!)) return [];
            return [{ id: stableId("action", `${snapshot.url}|${link.id}`), action: "follow_link" as const, target: link.text, label: link.text, url, selector: link.selector,
              score: linkScore(link, planningObjective, mode), depth: next.depth + 1, link }];
          } catch { return []; }
        }).sort((a, b) => b.score - a.score);
        const uncertainChoice = planningObjective.ambiguities.length > 0 || candidates.length > 1 && candidates[0].score === candidates[1].score;
        const modelActionPolicy = approach === "model_assisted" || approach === "hybrid" && uncertainChoice;
        if (candidates.length && options.reasoner && modelActionPolicy && active() && fetchedDocuments.size < budget.maxPages) {
          const suggestion = await suggestAction(options.reasoner, { objective: planningObjective, page: knowledge.pages.find(row => row.url === snapshot.url)!, candidates }, modelUsage,
            { ...budget, maxRuntimeMs: Math.max(1, budget.maxRuntimeMs - (Date.now() - started)) });
          const chosen = suggestion && candidates.find(candidate => candidate.id === suggestion.candidateId);
          if (chosen) { candidates.splice(candidates.indexOf(chosen), 1); candidates.unshift(chosen); chosen.modelReason = suggestion.reason; }
        } else if (candidates.length && approach === "hybrid") {
          if (!modelUsage.functionsExercised.includes("hybrid deterministic navigation used for an unambiguous candidate ranking")) modelUsage.functionsExercised.push("hybrid deterministic navigation used for an unambiguous candidate ranking");
        }
        for (const candidate of candidates) pending.push({ url: candidate.url!, depth: candidate.depth,
          reason: candidate.modelReason ? `Validated model action suggestion: ${candidate.modelReason}` : `Follow the visible “${candidate.target}” link to investigate ${planningObjective.intent === "information" ? "the requested purchasing information" : "relevant products and shopping conditions"}.`, action: "follow_link", score: candidate.score + (candidate.modelReason ? 100 : 0) - candidate.depth, link: candidate.link });
        pending.sort((a, b) => (b.score || 0) - (a.score || 0));
      } catch {
        const exhausted = budgetExhausted.length || Date.now() - started >= budget.maxRuntimeMs;
        if (Date.now() - started >= budget.maxRuntimeMs && !budgetExhausted.includes("runtime")) budgetExhausted.push("runtime");
        await record(opened ? "observe" : next.action, next.url, exhausted ? "The configured inspection budget stopped this action; uninspected content remains unknown." : "The browser could not complete this approved navigation or control action.", exhausted ? "blocked" : "failed", [],
          exhausted ? "Budget stop is not evidence of a storefront defect." : "Automation or public transport failure; this alone does not establish a storefront defect.");
        if (!exhausted) automationError ??= "A browser navigation or control could not be completed.";
      }
    }
    if (!terminalRequested && Date.now() - started >= budget.maxRuntimeMs) budgetExhausted.push("runtime");
    if (!terminalRequested && interactions >= budget.maxInteractions) budgetExhausted.push("interactions");
    if (!terminalRequested && pending.length && visited.size >= budget.maxPages) budgetExhausted.push("pages");
    if (!terminalRequested && !budgetExhausted.length && !automationError) await record("stop", scope?.kind || "observed area", scope?.kind === "selected_product" ?
      "No further decision-relevant public link or requested option remains for this selected product. Preserve missing or conflicting facts instead of searching unrelated products." :
      "The relevant reachable area was inspected without establishing every hard requirement. Record the bounded result and remaining uncertainty.", "blocked");
    if (consoleErrors.length) {
      const page = context.pages()[0];
      await record("observe", page?.url() ?? options.target.startUrl, "A page-script error was observed; affected automation results remain uncertain.", "failed", [], consoleErrors[0]);
    }
  } catch {
    automationError = "The isolated browser inspection could not start or complete.";
  } finally {
    if (deadline) clearTimeout(deadline);
    await context?.close().catch(() => undefined); await browser?.close().catch(() => undefined);
  }
  const completeCoverage = (scope?.kind !== "selected_product" && scope?.kind !== "page" || selectedVariantCoverageComplete) && pending.length === 0 && !automationError && !budgetExhausted.length && !coverageLimits.length && !goalSatisfied;
  const evaluation = evaluateObjective(objective, knowledge, { journey, selectedProductIds, selectedVariantIds, completeCoverage,
    automationError, budgetExhausted: budgetExhausted.length > 0 });
  let finalEvaluation = evaluation;
  const allObjectives = objectives?.length ? objectives : [objective];
  const findings = allObjectives.flatMap(current => diagnoseInvestigation({ objective: current, knowledge, journey,
    evaluation: current === objective ? evaluation : evaluateObjective(current, knowledge, { journey, selectedProductIds, selectedVariantIds, completeCoverage, automationError, budgetExhausted: budgetExhausted.length > 0 }) }));
  let deduped = deduplicateFindings(findings);
  if (semanticApplies && semanticIntent) {
    const semantic = evaluateSemantic(semanticIntent, knowledge, { completeCoverage });
    if (semantic.covered) {
      // The grounded clause evaluation supersedes the vocabulary-bound requirements for this directed task.
      objective = { ...objective, requirements: semantic.requirements, ambiguities: semantic.clarification ? [semantic.clarification] : [],
        successCondition: { description: semanticIntent.clauses.map(clause => `${clause.role}: ${clause.text}`).join("; "), requirementIds: semantic.requirements.map(requirement => requirement.id) },
        interpretation: { ...objective.interpretation, notes: [...objective.interpretation.notes, `Compositional clauses (${semanticIntent.clauses.map(clause => clause.source).filter((v, i, a) => a.indexOf(v) === i).join("/")}) grounded against observed product names, native options and scoped statements after browsing.`] } };
      finalEvaluation = semantic.evaluation;
      deduped = reconcileFindings(deduped, semantic, objective, knowledge);
    }
  }
  if (options.reasoner && approach !== "deterministic" && Date.now() - started < budget.maxRuntimeMs) deduped = await enrichFindings(options.reasoner, { objective, findings: deduped }, modelUsage,
    { ...budget, maxRuntimeMs: Math.max(1, budget.maxRuntimeMs - (Date.now() - started)) });
  if (options.reasoner && approach !== "deterministic" && Date.now() - started < budget.maxRuntimeMs) deduped = deduplicateFindings([...deduped,
    ...await suggestInterpretations(options.reasoner, { objective, knowledge }, modelUsage, { ...budget, maxRuntimeMs: Math.max(1, budget.maxRuntimeMs - (Date.now() - started)) })]);
  const uncertainty = [...new Set([...finalEvaluation.remainingUncertainty, ...(budgetExhausted.length ? [`Inspection budget reached: ${budgetExhausted.join(", ")}. Unvisited pages and variants remain unknown.`] : []),
    ...(denied.length ? ["Some page requests were refused by the read-only destination policy; no private session or credentials were supplied."] : []),
    ...(consoleErrors.length ? [consoleErrors[0]] : []), "Browser-displayed product claims do not establish actual merchant sellable stock or independently verified measurements.",
    ...coverageLimits, "No customer frequency, conversion, revenue or causal commercial impact was measured."])];
  await progress("Inspection complete. Review the observed journey, evidence and remaining uncertainty.", "completed");
  return { schemaVersion: 2, id: randomUUID(), mode, approach, target: options.target, viewport: options.viewport, objective, objectives, knowledge, journey, evaluation: finalEvaluation,
    findings: deduped, tasksSelected, budget, usage: { pages: knowledge.pages.length, interactions, elapsedMs: Date.now() - started, navigationDepth, model: modelUsage,
      budgetExhausted: budgetExhausted.length ? budgetExhausted : undefined }, status: automationError && !knowledge.pages.length ? "failed" : budgetExhausted.length ? "budget_exhausted" : "completed",
    startedAt, completedAt: new Date().toISOString(), remainingUncertainty: uncertainty, synthetic: options.target.kind === "controlled_test", scope };
}

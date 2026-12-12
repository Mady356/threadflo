import type { CandidateEvaluation, EvidenceRecord, Finding, FindingCategory, GeneralObjective, InvestigationOutcome, JourneyStep, KnowledgeGraph, ObjectiveEvaluation, ProductObservation, Requirement, RequirementCheck, VariantObservation } from "./types";
import { escapeRegExp, moneyMinor, normalized } from "./objectives";

const unique = (values: string[]) => [...new Set(values)];
const own = <T>(dictionary: Record<string, T>, key: string): T | undefined => Object.prototype.hasOwnProperty.call(dictionary, key) ? dictionary[key] : undefined;
const words = (value: string) => normalized(value).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const canonical = (value: string) => { try { const url = new URL(value); url.hash = ""; return url.href.replace(/\/$/, ""); } catch { return value; } };
const fieldKey = (value: string) => value.replace(/[^a-z]/gi, "").toLowerCase();
export function currentEvidence(evidence: EvidenceRecord, now = Date.now()): boolean {
  const observed = Date.parse(evidence.observedAt);
  return Number.isFinite(observed) && observed <= now + 300000 && (evidence.kind === "internal_record" || now - observed <= 86400000) &&
    (!evidence.validUntil || Number.isFinite(Date.parse(evidence.validUntil)) && Date.parse(evidence.validUntil) > now) &&
    (evidence.kind !== "internal_record" || evidence.verified === true && Boolean(evidence.validUntil));
}
function evidenceFor(ids: string[], knowledge: KnowledgeGraph) {
  const known = new Set(ids);
  return knowledge.evidence.filter(e => known.has(e.id) && currentEvidence(e) && ["browser_display", "internal_record"].includes(e.kind));
}
function scopeInternal(product: ProductObservation, variant: VariantObservation, knowledge: KnowledgeGraph) {
  const label = (value: string) => words(value.split(/\s+[—–|]\s+(?=[₹$€£]|(?:INR|USD|EUR|GBP)\b|(?:available|sold out|out of stock)\b)/i)[0].replace(/\b(?:colour|color|size|style|variant|finish|material)\s*:/gi, "")).split(" ").filter(Boolean).sort().join(" ");
  const actualLabels = [variant.label, Object.values(variant.options).join(" ")].map(label);
  return knowledge.evidence.filter(e => e.kind === "internal_record" && currentEvidence(e) && canonical(e.url) === canonical(product.url) &&
    (!e.productId || e.productId === product.id) && (!e.variantId || e.variantId === variant.id) &&
    (e.variantId === variant.id || Boolean(e.variantLabel && actualLabels.includes(label(e.variantLabel)))));
}
function observedConflict(product: ProductObservation, variant: VariantObservation, knowledge: KnowledgeGraph): EvidenceRecord[] {
  return scopeInternal(product, variant, knowledge).filter(e => {
    const field = fieldKey(e.field || ""), price = scopedPrice(variant, knowledge), availability = scopedAvailability(variant, knowledge);
    if (field === "currency" && typeof e.value === "string" && price) return e.value !== price.currency;
    if (field === "price" && typeof e.value === "number" && price) return e.unit !== price.currency || moneyMinor(String(e.value)) !== price.amountMinor;
    if (field === "priceminor" && typeof e.value === "number" && price) return e.unit !== price.currency || e.value !== price.amountMinor;
    if (["availability", "available", "availabletosell", "stock"].includes(field) && availability !== "unknown") {
      const expected = typeof e.value === "number" ? e.value > 0 ? "available" : "sold_out" : e.value === true ? "available" : e.value === false ? "sold_out" : e.value;
      return expected !== availability;
    }
    if (["headcircumference", "measurement", "dimensions"].includes(field) && e.value && typeof e.value === "object") {
      const match = variant.measurements?.find(m => m.unit === e.unit && (field !== "headcircumference" || fieldKey(m.kind) === "headcircumference"));
      return Boolean(match && (match.min !== (e.value as { min: number }).min || match.max !== (e.value as { max: number }).max));
    }
    return false;
  });
}
const categoryAliases: Record<string, string[]> = { cap: ["cap", "hat", "headwear"], eyewear: ["eyewear", "sunglasses", "glasses", "frame", "spectacles"], "t-shirt": ["t-shirt", "t shirt", "tee"], top: ["top", "blouse"], trousers: ["trousers", "pants"], bag: ["bag", "tote"], footwear: ["shoe", "footwear", "trainer"], mug: ["mug", "cup"], lamp: ["lamp", "lighting"], vase: ["vase", "planter"], plate: ["plate", "dinnerware"], chair: ["chair", "seating"], bottle: ["bottle", "flask"], blanket: ["blanket", "throw"], cushion: ["cushion", "pillow"] };
function contains(value: string, wanted: string) {
  const target = words(wanted), actual = words(value);
  return Boolean(target && new RegExp(`(?:^| )${escapeRegExp(target)}(?:s|es)?(?: |$)`, "i").test(actual));
}
function check(requirement: Requirement, status: RequirementCheck["status"], reason: string, evidenceIds: string[]): RequirementCheck {
  return { requirementId: requirement.id, status, reason, evidenceIds: unique(evidenceIds) };
}
function variantAttribute(_product: ProductObservation, variant: VariantObservation, key: string) {
  const aliases: Record<string, string[]> = {
    colour: ["colour", "color", "colourway", "colorway", "shade", "finish"], material: ["material", "fabric", "fibre", "fiber", "composition", "made of"],
    closure: ["closure", "fastening", "buckle", "strap closure"], adjustability: ["adjustability", "adjustable", "adjustment", "closure", "fastening"], intended_use: ["intended_use", "use", "suitable for", "purpose"], size: ["size", "sizing"],
    care: ["care", "care instructions", "cleaning", "washing"], dishwasher: ["dishwasher", "dishwasher safe", "dishwasher suitability"], microwave: ["microwave", "microwave safe", "microwave suitability"],
    waterproof: ["waterproof", "weather protection", "weather resistance"], pockets: ["pockets", "pocket", "pocket detail", "pocket information"],
    width: ["width", "overall width", "wide"], depth: ["depth", "overall depth", "deep"], height: ["height", "overall height", "tall"], length: ["length", "overall length", "long"], capacity: ["capacity", "volume", "holding capacity"],
  };
  const names = (own(aliases, key) || [key]).map(fieldKey);
  const result = [...Object.entries(variant.options), ...Object.entries(variant.attributes)].filter(([name]) => names.includes(fieldKey(name))).map(([, value]) => String(value)).join("; ");
  return result || (key === "colour" ? variant.label : "");
}
function cleanOption(value: string) { return value.split(/\s+[—–|]\s+(?=[₹$€£]|(?:INR|USD|EUR|GBP)\b|(?:available|sold out|out of stock)\b)/i)[0].replace(/^(?:size|choice|variant|colour|color|finish)\s*:\s*/i, "").trim(); }
function scopedTokens(variant: VariantObservation) { return [...Object.values(variant.options), variant.label].flatMap(value => cleanOption(String(value)).split(/\s*[/|,;]\s*/)).map(normalized); }
function booleanFact(value: string): boolean | undefined {
  const text = normalized(value).replace(/[.!]$/, "");
  if (/^(?:yes|true|safe|suitable|allowed|included|present)$/.test(text)) return true;
  if (/^(?:no|false|not safe|unsafe|unsuitable|not suitable|not included|absent|none)$/.test(text)) return false;
  return undefined;
}
function scopedStatements(variant: VariantObservation, description: string) {
  const boolTerms: Record<string, string> = { dishwashersafe: "dishwasher safe", microwavesafe: "microwave safe", pockets: "pockets", waterproof: "waterproof", adjustable: "adjustable" };
  return [description, ...Object.entries(variant.attributes).map(([key, value]) => {
    const term = own(boolTerms, fieldKey(key)), truth = booleanFact(String(value));
    return term && truth !== undefined ? `${truth ? "" : "not "}${term}` : `${key}: ${String(value)}`;
  })].filter(Boolean).join("\n");
}
function scopedPrice(variant: VariantObservation, knowledge: KnowledgeGraph) {
  if (variant.price && Number.isSafeInteger(variant.price.amountMinor) && variant.price.amountMinor >= 0 && /^[A-Z]{3}$/.test(variant.price.currency) && evidenceFor(variant.price.evidenceIds, knowledge).some(source => source.kind === "browser_display")) return variant.price;
  const entry = Object.entries(variant.attributes).find(([key]) => ["price", "sellingprice", "selectedprice"].includes(fieldKey(key)));
  if (!entry) return undefined;
  const text = String(entry[1]).trim(), match = text.match(/^(?:price\s*:\s*)?(₹|Rs\.?|INR|USD|EUR|GBP|£|€|\$)\s*(\d[\d,]*(?:\.\d{1,2})?)\s*(INR|USD|EUR|GBP)?$/i);
  if (!match) return undefined;
  const amountMinor = moneyMinor(match[2]);
  const currency = /₹|^(?:Rs\.?|INR)$/i.test(match[1]) ? "INR" : /£|^GBP$/i.test(match[1]) ? "GBP" : /€|^EUR$/i.test(match[1]) ? "EUR" : /^USD$/i.test(match[1]) ? "USD" : match[3]?.toUpperCase() || currencyBinding(knowledge);
  return amountMinor !== null && currency ? { amountMinor, currency, evidenceIds: variant.evidenceIds } : undefined;
}
function scopedAvailability(variant: VariantObservation, knowledge: KnowledgeGraph): VariantObservation["availability"] {
  const field = Object.entries(variant.attributes).find(([key]) => ["availability", "stock", "stockstatus", "stockavailability", "availableforpurchase"].includes(fieldKey(key)));
  if (field) { const value = normalized(String(field[1])), boolean = booleanFact(value); if (boolean !== undefined) return boolean ? "available" : "sold_out"; if (/^(?:available|in stock|available to order|available to purchase)$/.test(value)) return "available"; if (/^(?:unavailable|sold out|out of stock)$/.test(value)) return "sold_out"; }
  const text = evidenceFor(variant.evidenceIds, knowledge).filter(source => source.kind === "browser_display").map(source => source.text).join("\n");
  const positive = /\b(?:in stock|available (?:to order|to purchase|for purchase|for sale)|stock\s*:\s*available)\b/i.test(text), negative = /\b(?:sold[ -]out|out of stock|unavailable (?:to order|for purchase|for sale)|stock\s*:\s*unavailable)\b/i.test(text);
  return variant.availability === "available" && positive ? "available" : variant.availability === "sold_out" && negative ? "sold_out" : "unknown";
}
type ScopedMeasure = { min: string; max: string; unit: string };
function scopedMeasure(product: ProductObservation, variant: VariantObservation, key: string, knowledge: KnowledgeGraph): ScopedMeasure | undefined {
  const value = variantAttribute(product, variant, key);
  const match = value.match(/^(\d+(?:\.\d+)?)\s*(?:(?:[–-]|to)\s*(\d+(?:\.\d+)?))?\s*(cm|mm|met(?:er|re)s?|m|inches?|inch|in|millilit(?:er|re)s?|ml|lit(?:er|re)s?|l)\s*$/i);
  if (match) return { min: match[1], max: match[2] || match[1], unit: /^(?:lit|l$)/i.test(match[3]) ? "l" : /^(?:milli|ml$)/i.test(match[3]) ? "ml" : /^(?:inch|in$)/i.test(match[3]) ? "in" : /^(?:meter|metre|m$)/i.test(match[3]) ? "m" : match[3].toLowerCase() };
  const measurement = variant.measurements?.find(item => fieldKey(item.kind) === fieldKey(key) && evidenceFor(item.evidenceIds, knowledge).some(source => source.kind === "browser_display"));
  if (measurement) return { min: String(measurement.min), max: String(measurement.max), unit: measurement.unit };
  return undefined;
}
function exactMeasure(value: string | number, unit: string): { numerator: bigint; denominator: bigint; dimension: string } | undefined {
  const factors: Record<string, [number, string]> = { mm: [1000, "length"], cm: [10000, "length"], m: [1000000, "length"], in: [25400, "length"], ml: [1000, "volume"], l: [1000000, "volume"] };
  const factor = own(factors, unit), text = String(value), parts = text.match(/^(\d+)(?:\.(\d{1,6}))?$/); if (!factor || !parts) return undefined;
  const fraction = parts[2] || ""; return { numerator: BigInt(parts[1] + fraction) * BigInt(factor[0]), denominator: 10n ** BigInt(fraction.length), dimension: factor[1] };
}
function compareMeasure(left: string, leftUnit: string, right: number, rightUnit: string): number | undefined {
  const a = exactMeasure(left, leftUnit), b = exactMeasure(right, rightUnit); if (!a || !b || a.dimension !== b.dimension) return undefined;
  const difference = a.numerator * b.denominator - b.numerator * a.denominator; return difference < 0n ? -1 : difference > 0n ? 1 : 0;
}

function polarity(text: string, term: string) {
  const positive: string[] = [], negative: string[] = [];
  for (const match of text.matchAll(new RegExp(escapeRegExp(term).replace(/ /g, "[ -]"), "gi"))) {
    const start = match.index || 0, before = text.slice(Math.max(0, start - 45), start);
    const quote = text.slice(Math.max(0, start - 45), Math.min(text.length, start + term.length + 50)).replace(/\s+/g, " ");
    if (/\b(?:not|no|never|non)(?:[ -]+(?:\w+[ -]+){0,2}|$)$/i.test(before)) negative.push(quote); else positive.push(quote);
  }
  return { positive, negative };
}
function currencyBinding(knowledge: KnowledgeGraph): string | undefined {
  const text = knowledge.pages.map(page => page.text).join("\n"), codes: string[] = [];
  for (const match of text.matchAll(/\b(?:currency|prices?|amounts?)\s*(?:(?:are|is|shown|displayed|quoted|listed|in|:)\s*)+(USD|CAD|AUD|NZD|SGD|HKD|INR|EUR|GBP)\b/gi)) codes.push(match[1].toUpperCase());
  for (const match of text.matchAll(/\b(USD|CAD|AUD|NZD|SGD|HKD|INR|EUR|GBP)\s*\d[\d,.]*|\b\d[\d,.]*\s*(USD|CAD|AUD|NZD|SGD|HKD|INR|EUR|GBP)\b/gi)) codes.push((match[1] || match[2]).toUpperCase());
  for (const [name, code] of [["US dollars?", "USD"], ["Canadian dollars?", "CAD"], ["Australian dollars?", "AUD"], ["New Zealand dollars?", "NZD"], ["Singapore dollars?", "SGD"]]) if (new RegExp(`\\b(?:currency|prices?|amounts?)\\s*(?:(?:are|is|shown|displayed|quoted|listed|in|:)\\s*)+${name}\\b`, "i").test(text)) codes.push(code);
  return new Set(codes).size === 1 ? codes[0] : undefined;
}
function productCheck(r: Requirement, product: ProductObservation, variant: VariantObservation, knowledge: KnowledgeGraph): RequirementCheck {
  const description = variant.attributes.description || (product.variants.length === 1 ? product.description : "");
  const statements = scopedStatements(variant, description);
  const refs = unique([...product.evidenceIds, ...variant.evidenceIds]), observed = evidenceFor(r.kind === "category" ? refs : variant.evidenceIds, knowledge).filter(e => e.kind === "browser_display");
  if (!observed.length) return check(r, "unknown", "The displayed product evidence is unavailable or stale.", refs);
  const relevantFields = r.kind === "price" || r.kind === "information" && r.key === "price" ? ["price", "priceminor", "currency"] : r.kind === "availability" ? ["availability", "available", "availabletosell", "stock"] : r.kind === "fit" ? ["headcircumference", "measurement", "dimensions", "chest", "bust", "waist", "hip"] : [];
  const conflicts = observedConflict(product, variant, knowledge).filter(source => relevantFields.includes(fieldKey(source.field || "")));
  if (conflicts.length && (["price", "availability", "fit"].includes(r.kind) || r.kind === "information" && r.key === "price")) return check(r, "conflict", "The displayed exact-variant fact disagrees with a current authorized internal record; both sources are retained.", [...refs, ...conflicts.map(e => e.id)]);
  const wanted = Array.isArray(r.value) ? r.value.join(" ") : String(r.value), value = variantAttribute(product, variant, r.key || "");
  if (["attribute", "exclusion", "information"].includes(r.kind) && /^(?:unknown|unverified|not (?:specified|provided|published)|unspecified)\b/i.test(value)) return check(r, "unknown", `The selected-variant ${r.key || r.kind} field is explicitly unknown or unverified.`, refs);
  switch (r.kind) {
    case "category": {
      const names = own(categoryAliases, wanted) || [wanted];
      const actual = `${product.category || ""} ${product.name} ${description.split(/\b(?:for|with|compatible with|to fit)\b/i)[0].slice(0, 350)}`;
      return check(r, names.some(name => contains(actual, name)) ? "satisfied" : "failed", `Observed product category/name: ${actual.slice(0, 220)}.`, refs);
    }
    case "colour": return check(r, value ? contains(value.replace(/gray/gi, "grey"), wanted) ? "satisfied" : "failed" : "unknown", value ? `Selected variant displays ${value}.` : "The selected variant's colour is not stated.", refs);
    case "price": {
      const money = scopedPrice(variant, knowledge);
      if (!money || !Number.isSafeInteger(money.amountMinor) || money.amountMinor < 0 || !evidenceFor(money.evidenceIds, knowledge).length) return check(r, "unknown", "A current exact selected-variant price is not visible.", refs);
      const requestedCurrency = r.currency || currencyBinding(knowledge);
      if (!requestedCurrency) return check(r, "unknown", "The shopper currency is ambiguous and the inspected storefront does not declare a unique ISO currency.", money.evidenceIds);
      if (money.currency !== requestedCurrency) return check(r, "failed", `Displayed ${money.currency} cannot be converted to ${requestedCurrency} without an authorized exchange-rate source.`, money.evidenceIds);
      const target = Number(r.value);
      const passed = r.operator === "is" ? money.amountMinor === target : r.operator === "lt" ? money.amountMinor < target : r.operator === "gte" ? money.amountMinor >= target : r.operator === "between" ? money.amountMinor >= target && money.amountMinor <= Number(r.maxValue) : money.amountMinor <= target;
      return check(r, passed ? "satisfied" : "failed", `Displayed ${money.amountMinor} ${money.currency} minor units; limit ${r.operator} ${target}${r.maxValue !== undefined ? `–${r.maxValue}` : ""}.`, money.evidenceIds);
    }
    case "availability": { const availability = scopedAvailability(variant, knowledge); return check(r, availability === "unknown" ? "unknown" : availability === (r.value === false ? "sold_out" : "available") ? "satisfied" : "failed", `The selected variant is displayed as ${availability}; an unavailable control is not a stock claim, and actual internal sellable stock is a separate fact.`, refs); }
    case "fit": {
      if (r.key === "ease") {
        if (!r.context) return check(r, "unknown", "The shopper's exact body circumference is required to calculate ease.", refs);
        const key = r.context.measurementKey;
        const entry = Object.entries(variant.attributes).find(([name]) => new RegExp(key, "i").test(name) && !/width|body/i.test(name));
        const literal = entry?.[1].match(/^(\d+(?:\.\d+)?)\s*(?:cm)?$/i);
        const unitKnown = Boolean(entry && (/cm/i.test(entry[0] + " " + entry[1]) || /measurements?[^.\n]{0,30}(?:in )?cm/i.test(description)));
        if (!literal || !unitKnown) return check(r, "unknown", `An exact selected-size garment ${key} circumference in cm is required; photos and size labels cannot supply it.`, refs);
        const garment = Number(literal[1]), allowance = garment - r.context.referenceValue;
        return check(r, allowance >= Number(r.value) ? "satisfied" : "failed", `Displayed garment ${key} ${garment} cm minus supplied body ${r.context.referenceValue} cm gives ${allowance} cm ease; required at least ${r.value} cm. Physical comfort remains unverified.`, refs);
      }
      if (["width", "depth", "height", "length", "capacity"].includes(r.key || "")) {
        const measure = scopedMeasure(product, variant, r.key!, knowledge), min = measure && compareMeasure(measure.min, measure.unit, Number(r.value), r.unit || ""), max = measure && compareMeasure(measure.max, measure.unit, Number(r.value), r.unit || "");
        if (!measure || min === undefined || max === undefined) return check(r, "unknown", `The exact selected-variant ${r.key} and a compatible explicit unit were not established.`, refs);
        const passed = r.operator === "exists" || (r.operator === "gte" ? min >= 0 : r.operator === "lt" ? max < 0 : r.operator === "lte" ? max <= 0 : r.operator === "is" ? min === 0 && max === 0 : min <= 0 && max >= 0);
        return check(r, passed ? "satisfied" : "failed", `Displayed selected-variant ${r.key}: ${measure.min}${measure.max !== measure.min ? `–${measure.max}` : ""} ${measure.unit}; requested ${r.operator} ${r.value} ${r.unit}. Only published dimensions are compared, not physical suitability.`, refs);
      }
      const measurement = variant.measurements?.find(m => m.unit === r.unit && (r.key !== "head_circumference" || fieldKey(m.kind) === "headcircumference") && evidenceFor(m.evidenceIds, knowledge).some(e => e.kind === "browser_display"));
      if (!measurement) return check(r, "unknown", `A visible selected-variant ${r.key || "measurement"} in ${r.unit || "the requested unit"} is missing; photographs and “adjustable” do not establish it.`, refs);
      const target = Number(r.value), includes = target >= measurement.min && target <= measurement.max, passed = r.operator === "exists" || includes;
      return check(r, passed ? "satisfied" : "failed", `Displayed range ${measurement.min}–${measurement.max} ${measurement.unit} ${includes ? "includes" : "excludes"} ${target}. This is a displayed claim, not independently verified physical fit.`, measurement.evidenceIds);
    }
    case "exclusion": {
      if (!value) return check(r, "unknown", `The ${r.key || "attribute"} is not stated, so the exclusion cannot be established.`, refs);
      const boolean = ["pockets", "adjustability", "closure", "care", "dishwasher", "microwave"].includes(r.key || "") ? booleanFact(value) : undefined;
      if (boolean !== undefined) return check(r, boolean ? "failed" : "satisfied", `The selected-variant ${r.key} explicitly states ${value}.`, refs);
      const assertions = polarity(value, wanted);
      const status = assertions.positive.length && assertions.negative.length ? "conflict" : assertions.negative.length ? "satisfied" : assertions.positive.length ? "failed" : r.key === "material" && !/100\s*%|\b(?:only|solely|entirely|pure)\b/i.test(value) ? "unknown" : "satisfied";
      return check(r, status, `Selected-variant ${r.key}: ${value}. ${status === "unknown" ? "An explicit exclusion or complete composition is still required." : ""}`, refs);
    }
    case "attribute": case "use": {
      if (r.key === "product_query") {
        const actual = `${product.name} ${product.category || ""} ${Object.values(variant.options).join(" ")} ${Object.values(variant.attributes).join(" ")} `;
        const tokens = words(wanted).split(" ").filter(token => token && !["a", "an", "the", "some", "available", "product", "products"].includes(token));
        const matches = tokens.every(token => contains(actual, token) || (own(categoryAliases, token) || Object.values(categoryAliases).find(aliases => aliases.includes(token)) || []).some(alias => contains(actual, alias)));
        return check(r, matches ? "satisfied" : "failed", matches ? `The visible product identity and selected options match the requested literal product terms “${wanted}”.` : `The selected product/options do not establish every requested literal term in “${wanted}”.`, refs);
      }
      if (r.key === "selected_option") {
        const matches = scopedTokens(variant).includes(normalized(wanted));
        return check(r, matches ? "satisfied" : Object.keys(variant.options).length ? "failed" : "unknown", matches ? `The selected public option explicitly matches “${wanted}”.` : `The requested literal option “${wanted}” was not selected or not stated.`, refs);
      }
      if (r.key === "size") {
        const sizes: Record<string, string> = { xs: "extra small", s: "small", m: "medium", l: "large", xl: "extra large", xxl: "extra extra large" }, expected = normalized(wanted), actual = value ? value.split(/\s*[/|,;]\s*/).map(normalized) : scopedTokens(variant).filter(token => own(sizes, token) || Object.values(sizes).includes(token));
        const matches = actual.some(token => token === expected || own(sizes, token) === expected || own(sizes, expected) === token);
        return check(r, !actual.length ? "unknown" : matches ? "satisfied" : "failed", actual.length ? `Selected option explicitly names ${actual.join(" / ")}; no measurement is inferred from the label.` : "A selected named size was not visible.", refs);
      }
      const specific = r.key === "care" && /dishwasher|microwave/i.test(wanted) ? variantAttribute(product, variant, /dishwasher/i.test(wanted) ? "dishwasher" : "microwave") : value;
      const boolean = booleanFact(specific); if (boolean !== undefined) return check(r, boolean ? "satisfied" : "failed", `The selected-variant ${r.key} field explicitly states ${specific}.`, refs);
      const text = specific || (r.key === "colour" || r.key === "size" ? "" : statements);
      const assertions = polarity(text, wanted);
      if (assertions.positive.length && assertions.negative.length) return check(r, "conflict", `Conflicting visible statements: “${assertions.positive[0]}” / “${assertions.negative[0]}”.`, refs);
      if (assertions.negative.length) return check(r, "failed", `The visible product information explicitly negates “${wanted}”: “${assertions.negative[0]}”.`, refs);
      if (!text || !contains(text, wanted)) return check(r, text && value ? "failed" : "unknown", `No explicit ${r.key || r.kind} statement establishes “${wanted}” for this product/variant.`, refs);
      return check(r, "satisfied", `Visible ${r.key || r.kind} statement includes “${wanted}”.`, refs);
    }
    case "information": {
      if (r.key === "consistency") {
        const assertions = polarity(statements, wanted);
        return check(r, assertions.positive.length && assertions.negative.length ? "conflict" : assertions.positive.length || assertions.negative.length ? "satisfied" : "unknown", assertions.positive.length && assertions.negative.length ? `Conflicting visible statements: “${assertions.positive[0]}” / “${assertions.negative[0]}”.` : "The requested consistency check found no contradictory pair in the inspected product statements; unseen sources remain unknown.", refs);
      }
      if (["dishwasher", "microwave", "care"].includes(r.key || "")) {
        const term = ["dishwasher", "microwave"].includes(r.key || "") ? r.key! : "care";
        const body = value || description;
        const boolean = booleanFact(value); if (boolean !== undefined) return check(r, "satisfied", `The selected-variant ${term} field explicitly states ${value}; a negative answer is still available information.`, refs);
        const unpublished = new RegExp(`${term}.{0,80}(?:not (?:been )?published|unknown|not specified|not provided)|(?:not published|unknown|not specified).{0,80}${term}`, "i").test(body);
        const explicit = term === "care" ? Boolean(value) || /(?:hand[ -]wash|machine[ -]wash|wipe (?:with|clean)|dry[ -]clean|wash at|do not wash)/i.test(body) : new RegExp(`(?:${term}[ -]safe|(?:not|no|avoid) .{0,15}${term}|${term}.{0,30}(?:safe|unsuitable|not recommended|do not|allowed))`, "i").test(body);
        return check(r, explicit && !unpublished ? "satisfied" : "unknown", explicit && !unpublished ? `An explicit product-specific ${term} statement was visible.` : `An explicit product-specific ${term} statement was not published or not observed; a generic guide link does not establish suitability.`, refs);
      }
      if (r.key === "price") { const price = scopedPrice(variant, knowledge); return check(r, price ? "satisfied" : "unknown", price ? `Selected variant displays ${price.amountMinor} ${price.currency} minor units.` : "Selected-variant price was not visible.", price?.evidenceIds || refs); }
      if (["width", "depth", "height", "length", "capacity"].includes(r.key || "")) { const measure = scopedMeasure(product, variant, r.key!, knowledge); return check(r, measure ? "satisfied" : "unknown", measure ? `Selected-variant ${r.key}: ${measure.min}–${measure.max} ${measure.unit}.` : `Selected-variant ${r.key} is not stated with a unit.`, refs); }
      if (r.key === "pockets") return check(r, value && /pockets?|^(?:yes|no|true|false)$/i.test(value) ? "satisfied" : "unknown", value ? `Selected-variant pocket information: ${value}.` : "Selected-variant pocket information was not stated.", refs);
      const text = value || description;
      const signals: Record<string, RegExp> = { material: /\b(?:material|fabric|composition|cotton|linen|ceramic|wood|steel|glass|wool|silk|nylon|polyester)\b/i, care: /\b(?:care|wash|clean|dishwasher|dry[- ]clean|wipe)\b/i, warranty: /\b(?:warranty|guarantee)\b/i };
      return check(r, text && (own(signals, r.key || "")?.test(text) || Boolean(value)) ? "satisfied" : "unknown", text && value ? `Visible ${r.key}: ${value.slice(0, 240)}.` : `The requested ${r.key || "product information"} was ${own(signals, r.key || "")?.test(text) ? "found in visible product text" : "not established by visible product text"}.`, refs);
    }
    case "unknown": return check(r, "unsupported", "The objective does not yet identify a concrete observable requirement.", []);
    default: return check(r, "satisfied", "This requirement is evaluated across the observed page graph.", []);
  }
}
function globalRequirement(r: Requirement) { return ["comparison", "navigation", "campaign", "purchase_readiness", "discovery"].includes(r.kind) || r.kind === "information" && ["returns", "shipping", "warranty"].includes(r.key || ""); }
function globalCheck(r: Requirement, objective: GeneralObjective, knowledge: KnowledgeGraph, journey: JourneyStep[] = [], completeCoverage = false): RequirementCheck {
  const pages = knowledge.pages.filter(page => page.evidenceIds.some(id => evidenceFor([id], knowledge).some(e => e.kind === "browser_display")));
  const refs = unique(pages.flatMap(page => page.evidenceIds));
  if (r.kind === "information" || r.kind === "purchase_readiness") {
    const key = r.kind === "purchase_readiness" ? "returns" : r.key;
    const policy = knowledge.policies.filter(p => p.kind === key || key === "warranty" && /warranty|guarantee/i.test(p.text));
    const signals = key === "returns" ? /\b(?:\d+\s*(?:day|hour)|non[- ]return|no returns|final sale|return window|unused|receipt|required|refund|eligible|except|exclud)\b/i : key === "shipping" ? /\b(?:\d+\s*(?:day|hour)|shipping|delivery|dispatch|postage|freight)\b/i : /warranty|guarantee/i;
    const found = policy.filter(p => signals.test(p.text) && evidenceFor(p.evidenceIds, knowledge).length);
    return check(r, found.length ? "satisfied" : "unknown", found.length ? `Public ${key} information was located: ${found.map(p => p.title).join(", ")}.` : `Substantive public ${key} conditions were not found within this inspection.`, found.flatMap(p => p.evidenceIds).length ? found.flatMap(p => p.evidenceIds) : refs);
  }
  if (r.kind === "navigation" && r.key === "filter") {
    const availability = r.value === "availability", naming = availability ? /stock|availability|available|purchase/i : r.value === "colour" ? /colour|color|shade/i : /filter|stock|colour|color|material|size/i;
    const selected = pages.find(page => page.controls.some(control => naming.test(control.name) && (control.checked === true || control.options?.some(option => option.value === control.value && Boolean(option.value) && !/all|any|unavailable|sold out/i.test(option.label) && (!availability || /available|in stock|purchase|yes/i.test(option.label))))));
    const used = journey.some(step => step.outcome === "succeeded" && ["select_option", "click", "search"].includes(step.action) && /filter|stock|availability|available|colour|color/i.test(step.reason + " " + step.target));
    return check(r, selected && used ? "satisfied" : "unknown", selected && used ? "The requested native filter was actually exercised and its selected state was observed." : "Finding a product does not prove the requested control worked; a successful interaction and selected state are still required.", selected?.evidenceIds || refs);
  }
  if (r.kind === "navigation" && r.key === "sort") {
    const ascending = r.value === "price_ascending", pattern = ascending ? /low.*high|lowest|ascending|price[-_]?asc|\blow\b/i : /high.*low|highest|descending|price[-_]?desc|\bhigh\b/i;
    const page = pages.find(p => p.controls.some(control => /sort|arrange|order/i.test(control.name) && control.options?.some(option => option.value === control.value && pattern.test(option.label + " " + option.value))) || pattern.test(new URL(p.url).search));
    const interacted = journey.some(step => step.outcome === "succeeded" && (step.action === "select_option" || step.action === "follow_link") && /sort|arrange|price|low|high/i.test(step.reason + " " + step.target));
    return check(r, page && interacted ? "satisfied" : "unknown", page && interacted ? "The requested price-order control was exercised and its selected state is visible; exact product prices remain separately checked." : "The requested ordering was not both exercised and confirmed in the visible control state.", page?.evidenceIds || refs);
  }
  if (r.kind === "navigation") return check(r, pages.length > 1 && pages.some(p => p.kind === "product") ? "satisfied" : "unknown", `${pages.length} public pages and their observed navigation relationships were inspected.`, refs);
  if (r.kind === "comparison") {
    const named = knowledge.products.filter(p => normalized(objective.text).includes(normalized(p.name)));
    const targets = Array.isArray(r.value) ? r.value : [];
    const targetProducts = targets.map(target => knowledge.products.find(p => { const name = target.replace(/\b(?:small|medium|large|XS|S|M|L|XL|XXL)\b/gi, "").replace(/\s+/g, " ").trim(); return words(p.name) === words(name) || contains(p.name, name); }));
    const relevant = targets.length ? targetProducts.filter((p): p is ProductObservation => Boolean(p)) : named.length >= 2 ? named : knowledge.products;
    if (targets.length && (relevant.length !== targets.length || new Set(relevant.map(p => p.id)).size < targets.length)) return check(r, "unknown", "Every named comparison product was not independently observed.", relevant.flatMap(p => p.evidenceIds));
    const fields = (p: ProductObservation) => JSON.stringify([p.attributes, p.variants.map(v => [v.options, v.price?.amountMinor, v.availability, v.attributes])]);
    return check(r, relevant.length >= 2 && new Set(relevant.map(fields)).size >= 2 ? "satisfied" : "unknown", relevant.length >= 2 ? `Compared visible specifications, variant prices and availability for ${relevant.length} relevant products; claims remain source-backed.` : "Two identifiable products with visible comparison information were not observed.", relevant.flatMap(p => p.evidenceIds));
  }
  if (r.kind === "campaign") {
    if (String(r.value).startsWith("unknown")) return check(r, "unknown", "The exact advertisement promise was not supplied.", []);
    const matching = pages.filter(p => normalized(p.text).includes(normalized(String(r.value))));
    if (/\b(?:all|every|each)\b/i.test(String(r.value))) {
      const predicates = objective.requirements.filter(requirement => !globalRequirement(requirement) && requirement.kind !== "unknown"), substantive = predicates.filter(requirement => !["category"].includes(requirement.kind) && requirement.key !== "product_query");
      const candidates = knowledge.products.flatMap(product => product.variants.map(variant => ({ product, variant, checks: predicates.map(requirement => productCheck(requirement, product, variant, knowledge)) }))).filter(candidate => !candidate.checks.some(result => predicates.find(requirement => requirement.id === result.requirementId)?.kind === "category" && result.status === "failed"));
      const checks = candidates.flatMap(candidate => candidate.checks), citations = unique([...refs, ...checks.flatMap(result => result.evidenceIds)]);
      if (!substantive.length || !candidates.length) return check(r, "unknown", "A universal campaign promise requires a supported predicate and its exact eligible product/variant scope; a headline alone is insufficient.", citations);
      if (checks.some(result => result.status === "failed" || result.status === "conflict")) return check(r, "failed", "At least one inspected eligible variant contradicts the universal campaign requirement; one positive witness cannot establish an all/every promise.", citations);
      if (!completeCoverage || checks.some(result => result.status !== "satisfied")) return check(r, "unknown", "The universal campaign requirement was not established for every eligible variant within a complete inspected scope.", citations);
    }
    return check(r, matching.length ? "satisfied" : "failed", matching.length ? "The supplied advertisement statement is visible on an inspected page; this does not independently verify the promise." : "The supplied advertisement statement was not found in the inspected landing-page experience.", matching.length ? matching.flatMap(p => p.evidenceIds) : refs);
  }
  if (r.kind === "discovery" && r.key === "search") {
    const searched = pages.filter(p => p.kind === "search" || /[?&](?:q|s|search|query)=/i.test(p.url));
    const resultLinks = searched.flatMap(page => page.links).filter(link => knowledge.products.some(product => canonical(product.url) === canonical(link.url)));
    const empty = searched.some(page => /\b(?:no (?:results|products|matches)|nothing found|0 (?:results|products))\b/i.test(page.text));
    return check(r, searched.length && resultLinks.length && !empty ? "satisfied" : searched.length ? "failed" : "unknown", searched.length ? `Search produced ${knowledge.products.length} inspected product identities; exact constraints are checked separately.` : "The requested search could not be exercised within the observed controls/budget.", searched.flatMap(p => p.evidenceIds));
  }
  if (r.kind === "discovery" && r.key === "alternatives") {
    const first = knowledge.pages[0], reference = first?.kind === "product" ? knowledge.products.find(product => canonical(product.url) === canonical(first.url)) : undefined;
    const initialVariants = reference?.variants.filter(variant => variant.evidenceIds.some(id => first.evidenceIds.includes(id))) || [];
    const alternatives = reference && initialVariants.length === 1 ? knowledge.products.flatMap(product => product.variants).filter(variant => variant.id !== initialVariants[0].id && scopedAvailability(variant, knowledge) === "available") : [];
    return check(r, alternatives.length ? "satisfied" : "unknown", alternatives.length ? "A different displayed available variant was observed after the identifiable starting variant; its exact constraints are checked separately." : "An exact reference variant and a different displayed available alternative were not both established; an arbitrary available product is insufficient.", refs);
  }
  return check(r, "unsupported", "No deterministic verifier supports this requirement yet.", []);
}
export function evaluateObjective(objective: GeneralObjective, knowledge: KnowledgeGraph, options: { completeCoverage?: boolean; automationError?: string; budgetExhausted?: boolean; journey?: JourneyStep[]; selectedProductIds?: string[]; selectedVariantIds?: string[] } = {}): ObjectiveEvaluation {
  const remainingUncertainty = ["Public display observations do not establish actual internal sellable stock, verified materials or physical fit.", "A browser task result does not measure customer frequency, conversion, revenue or contribution margin."];
  const globals = objective.requirements.filter(globalRequirement).map(r => globalCheck(r, objective, knowledge, options.journey, options.completeCoverage && !options.budgetExhausted));
  const productRequirements = objective.requirements.filter(r => !globalRequirement(r));
  let products = options.selectedProductIds?.length ? knowledge.products.filter(product => options.selectedProductIds!.includes(product.id)) : knowledge.products;
  const quoted = [...objective.text.matchAll(/[“"]([^”"]+)[”"]/g)].map(m => normalized(m[1]));
  const named = products.filter(p => normalized(objective.text).includes(normalized(p.name)) || quoted.some(name => normalized(p.name) === name));
  if (named.length) products = named;
  else if (/\bthis (?:product|cap|lamp|dress|one)\b/i.test(objective.text) && knowledge.pages[0]?.kind === "product") products = products.filter(p => canonical(p.url) === canonical(knowledge.pages[0].url));
  const candidates: CandidateEvaluation[] = (productRequirements.length || objective.intent === "compare" ? products : []).flatMap(product => product.variants.filter(variant => !options.selectedVariantIds?.length || options.selectedVariantIds.includes(variant.id)).map(variant => {
    const checks = productRequirements.map(r => productCheck(r, product, variant, knowledge));
    return { productId: product.id, variantId: variant.id, name: `${product.name} · ${variant.label}`, checks, qualifies: checks.every(c => !objective.requirements.find(r => r.id === c.requirementId)?.hard || c.status === "satisfied") };
  }));
  const hardGlobal = globals.filter(c => objective.requirements.find(r => r.id === c.requirementId)?.hard), globalSuccess = hardGlobal.every(c => c.status === "satisfied");
  const matching = candidates.filter(c => c.qualifies), allChecks = [...globals, ...candidates.flatMap(c => c.checks)];
  const concreteAmbiguities = objective.ambiguities.filter(a => (!a.startsWith("Use the selected product page") || products.length !== 1) && (!a.startsWith("Which currency") || !currencyBinding(knowledge)));
  let outcome: InvestigationOutcome;
  if (options.automationError || !knowledge.pages.length) outcome = "inspection_failed";
  else if (knowledge.pages.every(p => (p.status || 200) >= 400)) outcome = "evidence_unavailable";
  else if (objective.intent === "unsupported" || productRequirements.length && productRequirements.every(r => r.kind === "unknown")) outcome = "unsupported";
  else if (concreteAmbiguities.some(a => /clarify|which currency|price limit|exact promise|concrete|exact intended/i.test(a)) ) outcome = "ambiguous";
  else if (objective.intent === "compare" && candidates.some(candidate => !candidate.checks.some(result => objective.requirements.find(requirement => requirement.id === result.requirementId)?.key === "size" && result.status === "failed") && candidate.checks.some(result => ["unknown", "unsupported", "conflict"].includes(result.status)))) outcome = "evidence_unavailable";
  else if (globalSuccess && (!productRequirements.length || matching.length)) outcome = "successful";
  else if (allChecks.some(c => c.status === "conflict")) outcome = "blocked";
  else if (matching.length && !globalSuccess) outcome = "partially_successful";
  else if (candidates.length && candidates.every(c => c.checks.some(check => objective.requirements.find(r => r.id === check.requirementId)?.hard && check.status === "failed")) && options.completeCoverage && !options.budgetExhausted) outcome = "no_qualifying_product";
  else if (allChecks.some(c => c.status === "unknown") || !candidates.length && productRequirements.length) outcome = "evidence_unavailable";
  else if (allChecks.some(c => c.status === "unsupported")) outcome = "unsupported";
  else outcome = "blocked";
  if (!options.completeCoverage) remainingUncertainty.push("Only the pages reached within the authorized inspection budget are covered; unseen products may qualify.");
  if (options.budgetExhausted) remainingUncertainty.push("The configured inspection budget ended before complete coverage.");
  if (options.automationError) remainingUncertainty.push("An automation or transport failure prevents a storefront-problem conclusion.");
  remainingUncertainty.push(...concreteAmbiguities);
  const summaries: Record<InvestigationOutcome, string> = {
    successful: "The inspected public experience supplies evidence satisfying the declared shopping requirements.", partially_successful: "A qualifying product was observed, but another declared information or navigation requirement remains unresolved.",
    blocked: "The observed journey cannot satisfy the task without resolving a supported obstacle or conflict.", no_qualifying_product: "No inspected product variant satisfies all hard requirements in the completed bounded catalogue traversal.", evidence_unavailable: "Required product or policy information was not established by the observed public pages.", ambiguous: "The objective needs clarification before an exact success claim can be made.", unsupported: "This task exceeds the supported public read-only investigation or lacks a verifiable requirement.", inspection_failed: "The browser could not inspect sufficient page content; this is not evidence of a customer-facing defect.",
  };
  return { outcome, summary: summaries[outcome], candidates, checks: globals, selectedProductIds: unique(matching.map(c => c.productId)), selectedVariantIds: unique(matching.map(c => c.variantId)), evidenceIds: unique(allChecks.flatMap(c => c.evidenceIds)), remainingUncertainty: unique(remainingUncertainty) };
}

function finding(input: Partial<Finding> & Pick<Finding, "category" | "title" | "observedBehavior" | "evidenceIds" | "rootCauseKey">, objective: GeneralObjective): Finding {
  const defaults: Finding = {
    id: `finding-${input.rootCauseKey.replace(/[^a-z0-9]+/gi, "-").slice(0, 120)}`, category: input.category, classification: "usability_obstacle", title: input.title,
    rootCauseKey: input.rootCauseKey, pageUrls: [], productIds: [], variantIds: [], objective: objective.text, observedBehavior: input.observedBehavior, evidenceIds: unique(input.evidenceIds), internalEvidenceIds: [],
    whyItMayMatter: "A shopper pursuing this specific task may need another source or additional steps before deciding.",
    alternativeExplanations: ["Relevant information may exist on an unvisited page or in a merchant channel.", "This bounded browser journey may differ from an actual customer's path."],
    observationConfidence: "high", explanationConfidence: "low", potentialMerchantImpact: { status: "unmeasured", description: "Customer frequency and commercial effect require authorized behavioral evidence; no sales loss or uplift is established." },
    recommendation: "Resolve the cited obstacle and repeat the same declared task.", feasibility: "implementation_required", missingInformation: [], verification: "Repeat the original task on mobile and desktop with the same hard requirements and current source evidence.",
    priority: { level: "medium", reasons: ["Observed evidence supports this bounded task obstacle.", "Commercial frequency, demand and financial impact are unknown."], observedSeverity: "friction", measuredFrequency: null, demandEvidence: null, effort: "unknown", reversible: true, adverseEffects: ["Changing wording or controls may obscure another valid shopping path; recheck existing journeys."] },
  };
  return { ...defaults, ...input };
}
export function deduplicateFindings(findings: Finding[]): Finding[] {
  const grouped = new Map<string, Finding>();
  for (const item of findings) {
    const previous = grouped.get(item.rootCauseKey);
    if (!previous) { grouped.set(item.rootCauseKey, structuredClone(item)); continue; }
    previous.pageUrls = unique([...previous.pageUrls, ...item.pageUrls]); previous.productIds = unique([...previous.productIds, ...item.productIds]); previous.variantIds = unique([...previous.variantIds, ...item.variantIds]);
    previous.evidenceIds = unique([...previous.evidenceIds, ...item.evidenceIds]); previous.internalEvidenceIds = unique([...previous.internalEvidenceIds, ...item.internalEvidenceIds]);
    previous.missingInformation = unique([...previous.missingInformation, ...item.missingInformation]);
  }
  return [...grouped.values()].map(item => ({ ...item, priority: { ...item.priority, reasons: unique([...item.priority.reasons, `${item.productIds.length} inspected products and ${item.pageUrls.length} inspected pages are affected; unseen coverage is unknown.`]) } })).sort((a, b) => {
    const rank = { high: 0, medium: 1, low: 2 }; return (own(rank, a.priority.level) ?? 2) - (own(rank, b.priority.level) ?? 2) || b.evidenceIds.length - a.evidenceIds.length;
  });
}
export function diagnoseInvestigation(input: { objective: GeneralObjective; knowledge: KnowledgeGraph; journey: JourneyStep[]; evaluation?: ObjectiveEvaluation }): Finding[] {
  const { objective, knowledge, journey } = input, evaluation = input.evaluation || evaluateObjective(objective, knowledge);
  const known = new Set(knowledge.evidence.filter(e => currentEvidence(e)).map(e => e.id));
  const findings: Finding[] = [], reqs = new Map(objective.requirements.map(r => [r.id, r]));
  for (const candidate of evaluation.candidates) {
    const product = knowledge.products.find(p => p.id === candidate.productId)!, variant = product.variants.find(v => v.id === candidate.variantId)!;
    if (candidate.checks.some(c => c.status === "failed" && reqs.get(c.requirementId)?.hard && ["category", "colour", "price", "availability", "exclusion"].includes(reqs.get(c.requirementId)!.kind))) continue;
    for (const c of candidate.checks) {
      const requirement = reqs.get(c.requirementId);
      if (requirement && c.status === "conflict" && !c.evidenceIds.some(id => knowledge.evidence.find(e => e.id === id)?.kind === "internal_record")) findings.push(finding({ category: "conflicting_information", classification: "missing_product_fact", title: `Conflicting public statements for ${product.name}`, pageUrls: [product.url], productIds: [product.id], variantIds: [variant.id], observedBehavior: c.reason, evidenceIds: c.evidenceIds.filter(id => known.has(id)), rootCauseKey: `public-conflict:${canonical(product.url)}:${requirement.key === "consistency" ? String(requirement.value) : requirement.key || requirement.kind}`, recommendation: "Ask the merchant to verify the cited contradictory wording and its conditions, resolve the sources, then repeat the same product task.", feasibility: "merchant_evidence_required", missingInformation: ["Which product statement is authoritative and under what conditions?"] }, objective));
      if (!requirement || !requirement.hard || c.status !== "unknown" || !["fit", "attribute", "use", "information", "colour", "price", "availability", "exclusion"].includes(requirement.kind)) continue;
      const ids = c.evidenceIds.filter(id => known.has(id)); if (!ids.length) continue;
      const field = requirement.key || requirement.kind;
      const internal = scopeInternal(product, variant, knowledge).filter(e => [fieldKey(field), field === "head_circumference" ? "headcircumference" : fieldKey(field)].includes(fieldKey(e.field || "")));
      findings.push(finding({ category: "missing_product_information", classification: "missing_product_fact", title: `${field.replace(/_/g, " ")} was not established for ${product.name}`,
        pageUrls: [product.url], productIds: [product.id], variantIds: [variant.id], observedBehavior: c.reason, evidenceIds: ids, internalEvidenceIds: internal.map(e => e.id),
        recommendation: internal.length ? "Place the current exact-variant authorized fact beside the relevant decision controls, retain its source and verify the rendered claim." : `Ask the merchant to provide or verify the exact ${field.replace(/_/g, " ")} for this product and variant before publishing a factual claim.`,
        feasibility: internal.length && requirement.kind === "fit" ? "supported_local_preview" : "merchant_evidence_required", missingInformation: internal.length ? [] : [`Current merchant-confirmed ${field.replace(/_/g, " ")} for ${variant.label}.`],
        rootCauseKey: `missing:${canonical(product.url)}:${field}`, priority: { level: "high", reasons: ["A hard declared shopping requirement cannot be established.", "The observation concerns the cited exact variant, not the whole catalogue.", "Customer frequency and commercial impact remain unmeasured."], observedSeverity: "blocking", measuredFrequency: null, demandEvidence: null, effort: internal.length ? "small" : "unknown", reversible: true, adverseEffects: ["Unverified wording could create a misleading product claim."] } }, objective));
    }
  }
  for (const product of knowledge.products) for (const variant of product.variants) {
    const conflicts = observedConflict(product, variant, knowledge);
    for (const internal of conflicts) {
      const field = fieldKey(internal.field || ""), category: FindingCategory = (field.includes("price") || field === "currency") ? "price_inconsistency" : ["availability", "stock", "available", "availabletosell"].includes(field) ? "availability_inconsistency" : "conflicting_information";
      findings.push(finding({ category, classification: "missing_product_fact", title: `Displayed ${internal.field || "product fact"} conflicts with an authorized source`,
        pageUrls: [product.url], productIds: [product.id], variantIds: [variant.id], observedBehavior: `The public selected-variant ${internal.field} disagrees with the current exact-scoped merchant record. Neither source has been silently overwritten.`,
        evidenceIds: unique([...variant.evidenceIds, ...product.evidenceIds]).filter(id => known.has(id)), internalEvidenceIds: [internal.id], rootCauseKey: `conflict:${canonical(product.url)}:${variant.id}:${field}`,
        recommendation: "Have the authorized merchant resolve the two cited sources and revalidate the page before proposing or accepting a factual correction.", feasibility: "merchant_evidence_required", missingInformation: ["Which source is current and authoritative for this exact variant?"],
        priority: { level: "high", reasons: ["Two current sources disagree on a purchase-relevant exact-variant fact.", "Automatic factual correction is withheld until authority is resolved."], observedSeverity: "blocking", measuredFrequency: null, demandEvidence: null, effort: "unknown", reversible: true, adverseEffects: ["Choosing the wrong source could publish an incorrect price, stock or fit claim."] } }, objective));
    }
  }
  for (const c of evaluation.checks) {
    const r = reqs.get(c.requirementId); if (!r || c.status === "satisfied" || !c.evidenceIds.length) continue;
    if (r.kind === "information" || r.kind === "purchase_readiness") findings.push(finding({ category: "unclear_purchasing_conditions", classification: "usability_obstacle", title: `${r.key || "Purchasing conditions"} were not established in the inspected journey`,
      pageUrls: unique(knowledge.pages.map(p => p.url)), observedBehavior: c.reason, evidenceIds: c.evidenceIds.filter(id => known.has(id)), rootCauseKey: `policy:${knowledge.storefrontId}:${r.key || r.kind}`,
      recommendation: "Expose a clearly named public policy link and decision-relevant conditions. Ask the merchant to confirm policy wording before publication.", missingInformation: ["Merchant-approved current policy and any product-specific exclusions."], feasibility: "merchant_evidence_required" }, objective));
    if (r.kind === "campaign" && c.status === "failed") findings.push(finding({ category: "campaign_mismatch", title: "The supplied advertisement promise was not found in the landing-page journey", observedBehavior: c.reason, evidenceIds: c.evidenceIds.filter(id => known.has(id)), pageUrls: knowledge.pages.slice(0, 1).map(p => p.url), rootCauseKey: `campaign:${knowledge.storefrontId}:${String(r.value)}`,
      recommendation: "Verify the exact advertisement/destination pairing, then align the supported promise and public landing-page wording. Do not invent product or delivery facts.", missingInformation: ["Merchant-approved campaign creative/version and authoritative evidence for its promise."] }, objective));
  }
  for (const page of knowledge.pages) {
    if ((page.status || 200) >= 400 && !journey.some(step => step.action === "follow_link" && canonical(step.url) === canonical(page.url))) findings.push(finding({ category: "broken_navigation", classification: "inconclusive", title: "The selected public page returned unavailable content", observedBehavior: `The approved selected page returned HTTP ${page.status}; browser transport completed, but the shopping content was unavailable.`, evidenceIds: page.evidenceIds.filter(id => known.has(id)), pageUrls: [page.url], rootCauseKey: `unavailable-page:${canonical(page.url)}`, recommendation: "Retry the same authorized page and compare with a manual public visit before diagnosing or changing storefront content.", alternativeExplanations: ["The service may be temporarily unavailable.", "The approved URL or test environment may be outdated; no customer-facing cause is established."], priority: { level: "low", reasons: ["Unavailable content prevents an evidence-backed shopping assessment.", "The observation does not establish a persistent functional defect or commercial effect."], observedSeverity: "informational", measuredFrequency: null, demandEvidence: null, effort: "unknown", reversible: true, adverseEffects: ["Changing a page based only on a transient response may create an unnecessary regression."] } }, objective));
    if (page.viewportIssues.length && page.evidenceIds.length) findings.push(finding({ category: "mobile_interaction", classification: "usability_obstacle", title: "The inspected viewport has an observed layout obstacle", observedBehavior: page.viewportIssues.join("; "), evidenceIds: page.evidenceIds.filter(id => known.has(id)), pageUrls: [page.url], rootCauseKey: `viewport:${canonical(page.url)}:${page.viewportIssues.join("|")}`,
      recommendation: "Correct the cited layout/control geometry and repeat this exact viewport journey with keyboard and touch-sized controls.", verification: "Reinspect the same page/variant at the recorded viewport and verify that the cited issue disappears without breaking desktop navigation." }, objective));
    if ((page.status === 404 || page.status === 410) && journey.some(step => step.action === "follow_link" && canonical(step.url) === canonical(page.url))) findings.push(finding({ category: "broken_navigation", classification: "functional_defect", title: "An observed public navigation link leads to unavailable content", observedBehavior: `Following a visible link returned HTTP ${page.status}.`, evidenceIds: page.evidenceIds.filter(id => known.has(id)), pageUrls: [page.url], rootCauseKey: `broken-link:${canonical(page.url)}`,
      recommendation: "Repair or remove the exact cited public link, then repeat the navigation from its source page.", priority: { level: "high", reasons: ["A visible public link reproducibly returned missing-page status.", "The failure is distinct from browser timeout or access restriction."], observedSeverity: "blocking", measuredFrequency: null, demandEvidence: null, effort: "small", reversible: true, adverseEffects: ["Removing a link without a relevant destination may hide needed information."] } }, objective));
    if (journey.some(step => step.action === "search") && page.kind === "search" && /\b(?:no (?:results|products|matches)|nothing found|0 (?:results|products))\b/i.test(page.text)) findings.push(finding({ category: "poor_search", classification: "usability_obstacle", title: "The exercised search showed no matching results", observedBehavior: page.text.slice(0, 700), evidenceIds: page.evidenceIds.filter(id => known.has(id)), pageUrls: [page.url], rootCauseKey: `search:${canonical(page.url)}:${objective.text}`,
      recommendation: "Check whether a qualifying product exists before changing search indexing, synonyms or empty-result alternatives.", missingInformation: ["Verified catalogue coverage for the searched terms; absence of results may be correct."] }, objective));
  }
  const hardProducts = objective.requirements.filter(r => r.hard && !globalRequirement(r));
  if (evaluation.outcome !== "successful" && evaluation.outcome !== "inspection_failed" && hardProducts.length >= 3 && journey.filter(step => step.action === "follow_link").length >= 3) {
    const collections = knowledge.pages.filter(p => p.kind === "collection" && !p.controls.some(c => /filter|sort|colour|color|price|availability|material|size|closure/i.test(c.name)));
    if (collections.length) findings.push(finding({ category: "filtering_limitation", classification: "potential_improvement", title: "Observed collection controls do not narrow the requested combined constraints", observedBehavior: `The journey opened multiple pages while attempting ${hardProducts.length} hard constraints, and no relevant narrowing control was observed on the cited collection.`, evidenceIds: collections.flatMap(p => p.evidenceIds).filter(id => known.has(id)), pageUrls: collections.map(p => p.url), rootCauseKey: `filters:${knowledge.storefrontId}:${hardProducts.map(r => r.kind).sort().join("-")}`,
      recommendation: "Consider a source-backed control for the requested attributes and availability, then compare the same bounded task before and after.", feasibility: "implementation_required", alternativeExplanations: ["The inspected catalogue may have no qualifying product; a filter cannot create one.", "A relevant control may exist outside the pages reached in this budget."] }, objective));
  }
  return deduplicateFindings(findings.filter(f => f.evidenceIds.length || f.internalEvidenceIds.length));
}

import type { GeneralObjective, KnowledgeGraph, Requirement, RequirementKind } from "./types";

const colours = ["black", "white", "navy", "blue", "red", "green", "yellow", "pink", "purple", "orange", "brown", "grey", "gray", "beige", "cream", "ivory", "silver", "gold", "clear", "transparent"];
const categories: Array<[RegExp, string]> = [
  [/\b(?:caps?|hats?|headwear)\b/i, "cap"], [/\b(?:sunglasses?|eyewear|spectacles?|glasses|frames?)\b/i, "eyewear"],
  [/\b(?:t[ -]?shirts?|tees?)\b/i, "t-shirt"], [/\bshirts?\b/i, "shirt"], [/\b(?:dresses|dress)\b/i, "dress"],
  [/\b(?:blouses?|tops?)\b/i, "top"], [/\b(?:trousers?|pants?)\b/i, "trousers"], [/\b(?:bags?|totes?)\b/i, "bag"],
  [/\b(?:scarves|scarf)\b/i, "scarf"], [/\b(?:jackets?|coats?)\b/i, "jacket"], [/\b(?:shoes?|footwear|trainers?)\b/i, "footwear"],
  [/\b(?:mugs?|cups?)\b/i, "mug"], [/\bbowls?\b/i, "bowl"], [/\b(?:lamps?|lighting)\b/i, "lamp"],
  [/\b(?:vases?|planters?)\b/i, "vase"], [/\b(?:plates?|dinnerware)\b/i, "plate"], [/\b(?:chairs?|seating)\b/i, "chair"],
  [/\b(?:bottles?|flasks?)\b/i, "bottle"], [/\b(?:blankets?|throws?)\b/i, "blanket"], [/\b(?:cushions?|pillows?)\b/i, "cushion"],
];
const materials = ["cotton", "linen", "wool", "silk", "leather", "nylon", "polyester", "ceramic", "porcelain", "steel", "wood", "bamboo", "glass", "plastic", "aluminium", "aluminum"];
export const normalized = (value: string) => value.toLowerCase().replace(/[–—]/g, "-").replace(/\s+/g, " ").trim();
export const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Decimal-to-minor conversion never rounds binary floats or invents a currency. */
export function moneyMinor(value: string): number | null {
  const compact = value.replace(/,/g, "").trim();
  if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(compact)) return null;
  const [whole, fraction = ""] = compact.split(".");
  const amount = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(amount) ? amount : null;
}

function negated(text: string, word: string) {
  return new RegExp(`\\b(?:no|not|without|excluding|exclude|avoid|except|non)[ -]+(?:\\w+[ -]+){0,2}${escapeRegExp(word)}\\b`, "i").test(text);
}
function requirementDescription(r: Requirement) {
  const value = Array.isArray(r.value) ? r.value.join(" and ") : String(r.value);
  return `${r.hard ? "Required" : "Preferred"} ${r.kind}${r.key ? ` (${r.key})` : ""}: ${r.operator} ${value}${r.unit ? ` ${r.unit}` : ""}${r.currency ? ` ${r.currency} minor units` : ""}`;
}
export function finalizeObjective(text: string, intent: GeneralObjective["intent"], requirements: Requirement[], ambiguities: string[], source: GeneralObjective["interpretation"]["source"] = "deterministic", provider = "local-rules-v2"): GeneralObjective {
  const unique = [...new Map(requirements.map(r => [JSON.stringify([r.kind, r.key, r.operator, r.value, r.maxValue, r.currency, r.hard]), r])).values()].slice(0, 24).map((r, i) => ({ ...r, id: `requirement-${i + 1}` }));
  return { text, intent, requirements: unique, ambiguities: [...new Set(ambiguities)],
    successCondition: { description: unique.length ? unique.map(requirementDescription).join("; ") : "Identify whether the public page provides sufficient evidence to answer the supplied objective.", requirementIds: unique.filter(r => r.hard).map(r => r.id) },
    interpretation: { source, provider, notes: ["Success requirements are declared before browser actions.", "Publicly displayed claims remain distinct from authorized internal product truth."] } };
}
function identityContext(text: string): { anchors: string[]; comparisonTargets: string[]; semanticText: string } {
  const generic = new Set([...colours, ...materials, "cap", "caps", "hat", "hats", "shirt", "shirts", "overshirt", "dress", "dresses", "bag", "bags", "mug", "mugs", "lamp", "lamps", "vase", "bowl", "bottle", "plate", "top", "t-shirt", "small", "medium", "large", "adjustable", "alternative", "available", "holding", "affordable", "cheap", "today", "fabric", "care", "instructions", "product", "products", "item", "items", "one", "another", "only", "all", "every"]);
  const cleanReference = (value: string) => value.replace(/^[“"\s]+|[”"\s]+$/g, "").split(/\s+(?:by|using|for|on|which|what|how|whose|fabric|material|care|instructions)\b|[:?;,]/i)[0].trim();
  const comparison = /\b(?:compare|versus|difference|distinguish|between these two)\b/i.test(text);
  const quoted = [...text.matchAll(/[“"]([^”"]+)[”"]/g)].map(match => match[1].trim());
  const paired = text.match(/\b(?:compare|between)\s+(?:the\s+)?(.+?)\s+(?:and|versus|vs\.?)\s+(?:the\s+)?(.+?)(?=\s+(?:by|using|for|on|which|what|how|in terms of)\b|[:?.;]|$)/i);
  const comparisonTargets = comparison ? (quoted.length >= 2 ? quoted.slice(0, 2) : paired ? [cleanReference(paired[1]), cleanReference(paired[2])] : []) : [];
  const anchors: string[] = [...comparisonTargets];
  if (!comparison) {
    const command = text.match(/\b(?:find|look for|looking for|show me|get|choose|pick|buy|purchase|want|need|named|called)\s+/i);
    if (command) {
      const rest = text.slice(command.index! + command[0].length).replace(/^(?:(?:only|the|an?|some|available|in[ -]stock)\s+)+/i, "").replace(/^(?:[$₹€£]|(?:INR|USD|EUR|GBP)\s*)\s*\d[\d,]*(?:\.\d+)?\s*/, "");
      const quote = rest.match(/^[“"]([^”"]+)[”"]/);
      const proper = rest.match(/^([A-Z][\p{L}\p{N}'’-]*(?:\s+[A-Z][\p{L}\p{N}'’-]*){0,5})/u);
      if (quote) anchors.push(quote[1].trim());
      else if (proper && proper[1].split(/\s+/).some(word => !generic.has(word.toLowerCase()))) anchors.push(proper[1]);
    }
    const named = text.match(/\b(?:named|called)\s+[“"]?([^”"?.;,]+)[”"]?/i);
    if (named) anchors.push(cleanReference(named[1]));
  }
  let semanticText = text;
  for (const anchor of anchors.filter(Boolean).sort((a, b) => b.length - a.length)) semanticText = semanticText.replace(new RegExp(escapeRegExp(anchor), "g"), " ".repeat(anchor.length));
  return { anchors: [...new Set(anchors.filter(Boolean))], comparisonTargets, semanticText };
}

export function parseObjective(input: string): GeneralObjective {
  const text = input.trim();
  if (!text || text.length > 2000) throw new Error("Describe a shopping objective in 1–2000 characters.");
  const identity = identityContext(text), semanticText = identity.semanticText;
  const lower = normalized(semanticText).replace(/-/g, " "), requirements: Requirement[] = [], ambiguities: string[] = [];
  const add = (kind: RequirementKind, value: Requirement["value"], extra: Partial<Requirement> = {}) => {
    const softClauses = [...text.matchAll(/\b(?:prefer|ideally|preferably|nice to have)\s+([^,.;?]+)/gi)].map(match => normalized(match[1]).replace(/,/g, ""));
    const marker = kind === "availability" ? /available|in stock/ : kind === "price" && typeof value === "number" ? new RegExp(`(?:^|[^0-9])${value / 100}(?:[^0-9]|$)`) : new RegExp(escapeRegExp(String(value)), "i");
    const soft = softClauses.some(clause => marker.test(clause));
    requirements.push({ id: "pending", kind, operator: "contains", value, hard: !soft, sourceText: text, evidenceRequired: ["browser-visible evidence"], ...extra });
  };
  let intent: GeneralObjective["intent"] = /\b(?:compare|comparison|difference|distinguish|versus|vs\.?|between these two)\b/i.test(text) ? "compare" : /\b(?:advert|advertisement|campaign|landing page|ad promises?)\b/i.test(text) ? "campaign" : /\b(?:return|refund|shipping|delivery|warranty|care|conditions|policy|policies)\b/i.test(text) && !/\b(?:find|buy|available)\b/i.test(text) ? "information" : /\b(?:find|buy|shop|browse|look for|looking for|purchase|get|choose|pick|want|need|available|alternatives?)\b/i.test(text) ? "find" : "assess";
  if (intent === "find" && /\b(?:buy|purchase|order)\b/i.test(text)) add("availability", true, { operator: "is", key: "availability" });
  const prohibited = /\b(?:checkout|place an? order|pay (?:for|with)|log ?in|sign ?in|customer account|subscribe|send (?:a )?message|contact (?:the )?customer|purchase (?:it|this|one) now|add .*?cart)\b/i.test(text);
  if (prohibited) { intent = "unsupported"; ambiguities.push("This public read-only investigation cannot submit forms, change a cart/account, contact customers or make a purchase."); }
  const categoryScope = semanticText.split(/\b(?:for|with|that|which|under|below|instead)\b/i)[0].replace(/\b(?:zip|zipper|screw|table|counter|lap|roof)[- ]top\b/gi, " ");
  const foundCategory = intent === "compare" ? undefined : categories.map(entry => ({ entry, index: categoryScope.search(entry[0]) })).filter(item => item.index >= 0).sort((a, b) => a.index - b.index)[0]?.entry;
  if (foundCategory) add("category", foundCategory[1], { operator: "is", key: "category" });
  for (const colour of colours) if (new RegExp(`\\b${colour}\\b`, "i").test(semanticText)) {
    const excluded = negated(text, colour);
    add(excluded ? "exclusion" : "colour", colour === "gray" ? "grey" : colour, { operator: excluded ? "not" : "is", key: "colour" });
  }
  if (/\b(?:available|in stock|not sold out|can (?:be )?(?:buy|bought|purchase)|ready to (?:buy|purchase)|purchasable)\b/i.test(text)) add("availability", true, { operator: "is", key: "availability" });
  if (/\b(?:sold[ -]out|unavailable|out of stock)\b/i.test(text) && !/\b(?:search|filter|sort|button|control|navigation|menu|link|form)\b.{0,35}\bunavailable\b/i.test(text) && !/\b(?:alternative|instead|another|other|when|if|not sold out)\b/i.test(text)) add("availability", false, { operator: "is", key: "availability" });
  if (/\b(?:sold[ -]out|unavailable|out of stock)\b/i.test(text) && /\b(?:alternative|instead|another|other|when|if)\b/i.test(text)) {
    add("availability", true, { operator: "is", key: "availability" }); add("discovery", "alternatives", { operator: "exists", key: "alternatives" });
  }
  if (/\balternatives?\b/i.test(semanticText) && !requirements.some(requirement => requirement.key === "alternatives")) add("discovery", "alternatives", { key: "alternatives", operator: "exists", evidenceRequired: ["Identifiable reference variant", "A different observed available variant"] });
  if (/\badjustable\b/i.test(text)) { const excluded = negated(text, "adjustable"); add(excluded ? "exclusion" : "attribute", "adjustable", { key: /\b(?:closure|fastening)\b/i.test(semanticText) ? "closure" : "adjustability", operator: excluded ? "not" : "is" }); }
  if (/\bfixed[ -](?:size|fit)\b/i.test(text)) add("attribute", "fixed", { key: "closure", operator: "is" });
  for (const material of materials) if (new RegExp(`\\b${material}\\b`, "i").test(semanticText)) {
    const excluded = negated(text, material);
    add(excluded ? "exclusion" : "attribute", material, { key: "material", operator: excluded ? "not" : "contains" });
  }
  for (const [phrase, key] of [["waterproof", "waterproof"], ["dishwasher safe", "care"], ["microwave safe", "care"], ["uv protection", "uv protection"], ["polarised", "polarisation"], ["polarized", "polarisation"], ["dimmable", "dimmable"]]) {
    if (lower.includes(phrase)) { const excluded = negated(text, phrase); add(excluded ? "exclusion" : "attribute", phrase, { key, operator: excluded ? "not" : "contains" }); }
  }
  const size = text.match(/\b(?:size|in|an?|the)\s+(XXS|XS|S|M|L|XL|XXL|small|medium|large)\b|\b(small|medium|large)[ -]sized?\b/i);
  if (size) add("attribute", size[1] || size[2], { key: "size", operator: "is" });
  const comparisonSizes = [...text.matchAll(/\b(?:compare|and|versus|vs)\s+(small|medium|large|XS|S|M|L|XL|XXL)\s+/gi)].map(match => match[1].toLowerCase());
  if (!size && new Set(comparisonSizes).size === 1) add("attribute", comparisonSizes[0], { key: "size", operator: "is" });
  if (new Set(comparisonSizes).size > 1) ambiguities.push("Clarify separate product-and-size comparison contexts; the current objective cannot apply conflicting size requirements to every product.");
  const fit = text.match(/\b(\d{1,3}(?:\.\d{1,2})?)\s*(cm|centimet(?:er|re)s?|mm|millimet(?:er|re)s?|inches?|inch)\b/i);
  if (fit && !/\bease\b/i.test(text) && /\b(?:fit|head|circumference|size|wide|width|tall|height|compatible|suitable)\b/i.test(text)) {
    const unit = /^(cm|cent)/i.test(fit[2]) ? "cm" : /^(mm|milli)/i.test(fit[2]) ? "mm" : "in";
    add("fit", Number(fit[1]), { key: /\b(?:head|circumference|cap|hat)\b/i.test(text) ? "head_circumference" : "dimensions", unit, operator: intent === "find" ? "contains" : "exists", evidenceRequired: ["exact-variant visible measurement", "authorized merchant measurement if factual suitability is asserted"] });
  }
  const axes: Record<string, string> = { wide: "width", width: "width", deep: "depth", depth: "depth", tall: "height", height: "height", long: "length", length: "length" };
  const axisMatches = [...text.matchAll(/(\d+(?:\.\d+)?)\s*(cm|mm|inches?|inch|m)\s*(?:in\s+)?(wide|width|deep|depth|tall|height|long|length)\b/gi), ...text.matchAll(/\b(width|depth|height|length)\s*(?:of|is|:|at most|at least|under|below|no more than)?\s*(\d+(?:\.\d+)?)\s*(cm|mm|inches?|inch|m)\b/gi)];
  if (axisMatches.length) {
    for (let index = requirements.length - 1; index >= 0; index--) if (requirements[index].kind === "fit" && requirements[index].key === "dimensions") requirements.splice(index, 1);
    for (const match of axisMatches) { const namedFirst = /^[a-z]/i.test(match[1]), number = Number(namedFirst ? match[2] : match[1]), unit = (namedFirst ? match[3] : match[2]).toLowerCase(), axis = (namedFirst ? match[1] : match[3]).toLowerCase(), prefix = text.slice(Math.max(0, match.index! - 45), match.index! + match[0].length); const operator = /at least|minimum/i.test(prefix) ? "gte" : /under|below|less than/i.test(prefix) ? "lt" : /fit|max(?:imum)?|at most|no more than|shelf|space|limit/i.test(text) ? "lte" : "is"; add("fit", number, { key: axes[axis], unit: /inch/.test(unit) ? "in" : unit, operator, evidenceRequired: ["Exact selected-variant dimension with an explicit unit"] }); }
  }
  const capacity = text.match(/(?:at least|minimum(?: of)?|holds?|holding|capacity(?: of)?)\s*(?:at least\s*)?(\d+(?:\.\d+)?)\s*(ml|millilit(?:er|re)s?|lit(?:er|re)s?|l)\b/i);
  if (capacity) add("fit", Number(capacity[1]), { key: "capacity", operator: "gte", unit: /^(?:l|lit)/i.test(capacity[2]) ? "l" : "ml", evidenceRequired: ["Explicit selected-variant capacity and unit"] });
  const amount = "([0-9][0-9,]*(?:\\.[0-9]{1,2})?)", currency = "(?:₹|Rs\\.?\\s*|INR\\s*|USD\\s*|EUR\\s*|GBP\\s*|£|€|\\$)";
  const currencyFor = (match: string) => /₹|\b(?:Rs\.?|INR|rupees?)\b/i.test(match + " " + text) ? "INR" : /£|\bGBP\b/i.test(match) ? "GBP" : /€|\bEUR\b/i.test(match) ? "EUR" : /\bUSD\b/i.test(match) ? "USD" : undefined;
  const between = text.match(new RegExp(`\\bbetween\\s*(${currency})?\\s*${amount}\\s*(?:and|to|-)\\s*(${currency})?\\s*${amount}`, "i"));
  if (between) {
    const min = moneyMinor(between[2]), max = moneyMinor(between[4]), code = currencyFor(between[0]);
    if (min !== null && max !== null && max >= min && code) add("price", min, { operator: "between", maxValue: max, currency: code, key: "price" });
    else ambiguities.push("Clarify the price range and ISO currency.");
  } else {
    const bounded = text.match(new RegExp(`\\b(under|below|less than|at most|up to|not (?:more than|over)|within|over|above|at least)\\s*(${currency})?\\s*${amount}(?:\\s*(rupees?|INR|USD|GBP|EUR))?`, "i"));
    if (bounded && (bounded[2] || bounded[4] || /\b(?:price|cost|budget|spend|rupees?|dollars?)\b/i.test(text)) && !new RegExp(`${escapeRegExp(bounded?.[0] || "")}\\s*(?:cm|mm|inches?|metres?|meters?)\\b`, "i").test(text)) {
      const value = moneyMinor(bounded[3]), code = currencyFor(bounded[0]);
      if (value !== null) add("price", value, { key: "price", currency: code, operator: /^(?:under|below|less)/i.test(bounded[1]) ? "lt" : /^(?:over|above|at least)/i.test(bounded[1]) ? "gte" : "lte" });
      if (!code) ambiguities.push("Which currency should the price limit use? An explicit storefront currency declaration may resolve it.");
    }
  }
  if (!requirements.some(r => r.kind === "price")) { const exactPrice = text.match(/\b(?:only\s+)?the\s+([$₹€£])\s*(\d[\d,]*(?:\.\d{1,2})?)\s+(?=[A-Z])/); if (exactPrice) { const value = moneyMinor(exactPrice[2]), code = currencyFor(exactPrice[0]); if (value !== null) add("price", value, { key: "price", operator: "is", currency: code }); if (!code) ambiguities.push("Which currency should the price limit use? An explicit storefront currency declaration may resolve it."); } }
  const ease = text.match(/\b(?:at least|minimum(?: of)?)\s+(\d+(?:\.\d+)?)\s*cm\s+(?:of\s+)?ease\b/i), body = text.match(/\b(\d+(?:\.\d+)?)\s*cm\s+(?:body\s+)?(chest|bust|waist|hip)\b/i);
  if (ease) add("fit", Number(ease[1]), { key: "ease", operator: "gte", unit: "cm", ...(body ? { context: { measurementKey: body[2].toLowerCase(), referenceValue: Number(body[1]), unit: "cm" } } : {}), evidenceRequired: ["Explicit shopper body measurement", "Exact selected-size garment circumference in the same unit"] });
  if (/\b(?:exact|amount|how much)\b.{0,100}\b(?:save|savings|electricity bill|profit|margin|revenue|conversion)\b|\b(?:electricity bill|next (?:electricity )?bill)\b/i.test(text)) { intent = "unsupported"; add("unknown", "External usage, tariff or behavioral outcome evidence is required", { key: "external_calculation", operator: "exists" }); ambiguities.push("An exact personal or commercial outcome cannot be established from public product pages without authorized usage, tariff, baseline and comparison evidence."); }
  if (/\b(?:price|cost)\b/i.test(text) && !requirements.some(r => r.kind === "price") && intent !== "campaign") add("information", "price", { key: "price", operator: "exists" });
  if (intent !== "compare") for (const anchor of identity.anchors) add("attribute", anchor, { key: "product_query", operator: "contains" });
  const literalOption = text.match(/\bin\s+(?:the\s+)?[“"]?([A-Z][A-Za-z-]{1,30}|small|medium|large)[”"]?(?=\s+(?:and|under|below|available|size|that|for)|[?.;,]|$)/);
  if (intent === "find" && literalOption && !/^(?:stock|mobile|desktop|USD|INR|EUR|GBP|public|store|collection|size)$/i.test(literalOption[1]) && !requirements.some(r => r.key === "size" && normalized(String(r.value)) === normalized(literalOption[1]))) add("attribute", literalOption[1], { key: "selected_option", operator: "is" });
  if (/\b(?:use|apply|exercise|operate|test|find)\b.{0,90}\b(?:filter|controls?)\b|\b(?:availability|available|in[ -]stock)\s+filter\b/i.test(semanticText)) add("navigation", /\b(?:availability|available|in[ -]stock)\b/i.test(semanticText) ? "availability" : /\b(?:colour|color)\b/i.test(semanticText) ? "colour" : "requested filter", { key: "filter", operator: "exists", evidenceRequired: ["Visible native control", "Recorded successful interaction", "Observed selected state"] });
  if (/\b(?:sort|sorted|sorting|lowest|highest|ascending|descending)\b/i.test(text) && /\b(?:price|cost)\b/i.test(text)) add("navigation", /highest|descending|high to low/i.test(text) ? "price_descending" : "price_ascending", { key: "sort", operator: "exists" });
  if (/\b(?:agrees?|consistent|contradict|conflict)\b/i.test(semanticText)) add("information", /waterproof/i.test(text) ? "waterproof" : /dishwasher/i.test(text) ? "dishwasher" : "product statements", { key: "consistency", operator: "exists" });
  if (/\bdishwasher\b/i.test(semanticText) && !requirements.some(r => r.key === "care")) add("information", "dishwasher", { key: "dishwasher", operator: "exists" });
  if (/\bpockets?\b/i.test(semanticText)) { const excluded = /\b(?:no|not|without|excluding|avoid)\s+pockets?\b/i.test(semanticText); add(excluded ? "exclusion" : intent === "find" ? "attribute" : "information", "pockets", { key: "pockets", operator: excluded ? "not" : intent === "find" ? "contains" : "exists" }); }
  if (/\bmicrowave\b/i.test(semanticText) && !requirements.some(r => r.key === "care")) add("information", "microwave", { key: "microwave", operator: "exists" });
  const use = text.match(/\b(?:suitable|good|ideal|intended|designed)\s+for\s+([^?.;,]+)|\bfor\s+(travel|hiking|running|camping|outdoor use|hot drinks|daily use|work|reading)\b/i);
  if (use) {
    const value = (use[1] || use[2]).split(/\b(?:that|which|and|under|below|with)\b/i)[0].trim();
    if (value && !/\d/.test(value)) add("use", value, { key: "intended_use", operator: "contains" });
  }
  if (/\b(?:return|returns|refund|refundable)\b/i.test(semanticText)) add("information", "returns", { key: "returns", operator: "exists" });
  if (/\b(?:shipping|delivery|dispatch)\b/i.test(semanticText)) add("information", "shipping", { key: "shipping", operator: "exists" });
  if (/\b(?:warranty|guarantee)\b/i.test(semanticText)) add("information", "warranty", { key: "warranty", operator: "exists" });
  if (/\b(?:material|fabric|composition|made (?:of|from))\b/i.test(semanticText) && !requirements.some(r => r.key === "material")) add("information", "material", { key: "material", operator: "exists" });
  if (/\b(?:care|clean(?:ing)?|wash(?:ing)?)\b/i.test(semanticText) && !requirements.some(r => ["care", "dishwasher", "microwave"].includes(r.key || ""))) add("information", "care", { key: "care", operator: "exists" });
  if (intent === "compare") {
    add("comparison", identity.comparisonTargets.length >= 2 ? identity.comparisonTargets : "relevant product differences", { operator: "compare", key: "comparison" });
  }
  if (intent === "campaign") {
    const promise = text.match(/\b(?:promises?|advertises?|claims?)\s+["“]?([^"”?.]+)["”]?/i);
    if (promise) add("campaign", promise[1].trim(), { key: "advertisement_claim", operator: "contains", evidenceRequired: ["merchant-supplied advertisement claim", "visible landing-page statement"] });
    else { add("campaign", "unknown advertisement promise", { key: "advertisement_claim", operator: "exists" }); ambiguities.push("Provide the advertisement's exact promise and destination so they can be compared."); }
  }
  if (/\b(?:navigate|navigation|homepage|home page|menu|link)\b/i.test(text)) add("navigation", "working relevant navigation", { key: "navigation", operator: "exists" });
  if (/\b(?:purchase readiness|purchasing conditions|purchase conditions|ready to buy)\b/i.test(text)) add("purchase_readiness", "public purchasing conditions", { key: "purchase_readiness", operator: "exists" });
  const search = text.match(/\bsearch(?:ing)?\s+(?:for\s+)?["“]([^"”]+)["”]/i);
  if (search) add("discovery", search[1], { key: "search", operator: "contains" });
  if (/\b(?:cheap|affordable|budget[- ]friendly|not expensive)\b/i.test(text) && !requirements.some(r => r.kind === "price")) ambiguities.push("What price limit and currency count as affordable?");
  if (/\b(?:best|nice|stylish|comfortable)\b/i.test(text) || /\bgood\b/i.test(text) && !/\bgood for\b/i.test(text)) ambiguities.push("Clarify the subjective preference or the evidence that should establish it.");
  if (/\b(?:these two|this one|this product|this cap|this lamp|this dress)\b/i.test(text)) ambiguities.push("Use the selected product page as context; if multiple products are present, the exact intended product remains uncertain.");
  if (!requirements.length && intent !== "unsupported") {
    add("unknown", text, { operator: "exists" }); ambiguities.push("The request needs a concrete observable product, information or navigation requirement.");
  }
  return finalizeObjective(text, intent, requirements, ambiguities);
}

/** Review tasks are chosen from observed structure, never benchmark labels or a category-specific template. */
export function suggestReviewObjectives(knowledge: KnowledgeGraph, maxTasks = 3): Array<{ objective: string; reason: string }> {
  const tasks: Array<{ objective: string; reason: string }> = [];
  if (knowledge.products.length) tasks.push({ objective: "Find an available product with a displayed price.", reason: `The observed storefront exposes ${knowledge.products.length} product pages; price and availability are decision-critical.` });
  const hasReturns = knowledge.policies.some(p => p.kind === "returns");
  tasks.push({ objective: "Can a shopper understand the return conditions before purchasing?", reason: hasReturns ? "A public return-policy page was observed and can be tested for discoverability." : "Return conditions were not observed in the bounded starting-page inspection; test whether relevant navigation exposes them." });
  if (knowledge.products.length >= 2) tasks.push({ objective: `Compare ${knowledge.products.slice(0, 2).map(p => `“${p.name}”`).join(" and ")} using their displayed specifications.`, reason: "At least two observed products permit a comparison task without inventing shopper preferences." });
  else if (knowledge.products[0] && knowledge.pages.some(p => p.controls.some(c => c.role === "searchbox" || /search/i.test(c.name)))) tasks.push({ objective: `Can a shopper search for “${knowledge.products[0].name}”?`, reason: "A search control and an actual observed product name are available; test that explicit query." });
  else tasks.push({ objective: "Can a shopper navigate from the starting page to a product and its specifications?", reason: "Relevant page links can be tested without assuming a product category or commercial problem." });
  return tasks.slice(0, Math.max(1, Math.min(5, maxTasks)));
}

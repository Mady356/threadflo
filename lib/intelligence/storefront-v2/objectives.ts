import type { GeneralObjective, KnowledgeGraph, Requirement, RequirementKind } from "./types";

const colours = ["black", "white", "navy", "blue", "red", "green", "yellow", "pink", "purple", "orange", "brown", "grey", "gray", "beige", "cream", "ivory", "silver", "gold", "clear", "transparent"];
const categories: Array<[RegExp, string]> = [
  [/\b(?:caps?|hats?|headwear)\b/i, "cap"], [/\b(?:sunglasses?|eyewear|spectacles?|glasses|frames?)\b/i, "eyewear"],
  [/\b(?:t[ -]?shirts?|tees?)\b/i, "t-shirt"], [/\bshirts?\b/i, "shirt"], [/\b(?:dresses|dress)\b/i, "dress"],
  [/\b(?:blouses?|tops?)\b/i, "top"], [/\b(?:trousers?|pants?)\b/i, "trousers"], [/\b(?:bags?|totes?|carryalls?|rucksacks?|backpacks?)\b/i, "bag"],
  [/\b(?:scarves|scarf)\b/i, "scarf"], [/\b(?:jackets?|coats?)\b/i, "jacket"], [/\b(?:shoes?|footwear|trainers?)\b/i, "footwear"],
  [/\b(?:mugs?|cups?)\b/i, "mug"], [/\bbowls?\b/i, "bowl"], [/\b(?:lamps?|lighting)\b/i, "lamp"],
  [/\bvases?\b/i, "vase"], [/\bplanters?\b/i, "planter"], [/\b(?:plates?|dinnerware)\b/i, "plate"], [/\b(?:chairs?|seating)\b/i, "chair"],
  [/\b(?:bottles?|flasks?)\b/i, "bottle"], [/\b(?:blankets?|throws?)\b/i, "blanket"], [/\b(?:cushions?|pillows?)\b/i, "cushion"],
];
const materials = ["cotton", "linen", "wool", "silk", "leather", "nylon", "polyester", "ceramic", "porcelain", "steel", "wood", "bamboo", "glass", "plastic", "aluminium", "aluminum", "synthetic", "vegan", "latex", "rattan", "willow", "polypropylene", "stainless steel"];
export const normalized = (value: string) => value.toLowerCase().replace(/[–—]/g, "-").replace(/\s+/g, " ").trim();
export const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Decimal-to-minor conversion never rounds binary floats or invents a currency. */
export function moneyMinor(value: string): number | null {
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.\d{1,2})?$/.test(value.trim())) return null;
  const compact = value.replace(/,/g, "").trim();
  if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(compact)) return null;
  const [whole, fraction = ""] = compact.split(".");
  const amount = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(amount) ? amount : null;
}

function negated(text: string, word: string) {
  for (const match of text.matchAll(new RegExp(`\\b${escapeRegExp(word).replace(/ /g, "[ -]")}\\b`, "gi"))) {
    if (/^[ -]free\b/i.test(text.slice((match.index || 0) + match[0].length))) return true;
    const before = text.slice(Math.max(0, (match.index || 0) - 90), match.index).split(/[.;!?]/).at(-1) || "";
    const preference = before.match(/\b(?:do not|don['’]t)\s+(?:want|need|require)\s+([^.;!?]*)$/i);
    if (preference && preference[1].trim().split(/\s+/).length <= 7 && !/\b(?:supply|provide|buy|purchase|install|but|for|with|under|below|above)\b/i.test(preference[1])) return true;
    const unsafe = before.match(/\b(?:not|never)\s+(?:safe|suitable|compatible)\s+for\s+([^.;!?]*)$/i);
    if (unsafe && unsafe[1].trim().split(/\s+/).length <= 5 && !/\b(?:but|with)\b/i.test(unsafe[1])) return true;
    const prefix = before.match(/\b(?:no|not|without|free of|excluding|exclude|avoid|except|non|cannot|can't)[ -]+([^.;!?]*)$/i);
    if (prefix && !/\b(?:prefer|want|need|require|but|with|for|under|below|over|above)\b/i.test(prefix[1]) && prefix[1].trim().split(/\s+/).length <= 7) return true;
  }
  return false;
}
const numberWords: Record<string, number> = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const cardinal = `(?:${Object.keys(numberWords).join("|")}|hundred|thousand|million)`;
function verbalNumber(value: string): number | undefined {
  let total = 0, group = 0;
  for (const token of normalized(value).replace(/-/g, " ").split(/\s+/)) {
    if (token === "and") continue;
    if (token === "hundred") { if (!group) return undefined; group *= 100; }
    else if (token === "thousand" || token === "million") { if (!group) return undefined; total += group * (token === "thousand" ? 1000 : 1000000); group = 0; }
    else if (Object.prototype.hasOwnProperty.call(numberWords, token)) group += numberWords[token];
    else return undefined;
  }
  return Number.isSafeInteger(total + group) ? total + group : undefined;
}
/** Normalize only explicit numerical contexts; product names such as “Studio One” stay literal. */
function numericalText(text: string): string {
  const unit = "(?:cm|centimet(?:er|re)s?|mm|millimet(?:er|re)s?|inches?|inch|met(?:er|re)s?|ml|millilit(?:er|re)s?|lit(?:er|re)s?|rupees?|dollars?|euros?|pounds?|hours?|minutes?|seconds?|cells?|days?|kHz|Hz|INR|USD|EUR|GBP)\\b";
  const sequence = `${cardinal}(?:[ -]+(?:and[ -]+)?${cardinal}){0,7}`;
  let result = text.replace(new RegExp(`\\bbetween\\s+(${sequence})\\s+and\\s+(${sequence})(?=\\s*${unit})`, "gi"), (whole, left: string, right: string) => { const min = verbalNumber(left), max = verbalNumber(right); return min === undefined || max === undefined ? whole : `between ${min} and ${max}`; });
  result = result.replace(new RegExp(`\\b(${sequence})(?=\\s*${unit})`, "gi"), (whole: string) => { const value = verbalNumber(whole); return value === undefined ? whole : String(value); });
  return result;
}
function requirementDescription(r: Requirement) {
  const value = Array.isArray(r.value) ? r.value.join(" and ") : String(r.value);
  return `${r.hard ? "Required" : "Preferred"} ${r.kind}${r.key ? ` (${r.key})` : ""}${r.scope ? ` for ${[r.scope.product, r.scope.variant].filter(Boolean).join(" / ")}` : ""}: ${r.operator} ${value}${r.unit ? ` ${r.unit}` : ""}${r.currency ? ` ${r.currency} minor units` : ""}`;
}
export function finalizeObjective(text: string, intent: GeneralObjective["intent"], requirements: Requirement[], ambiguities: string[], source: GeneralObjective["interpretation"]["source"] = "deterministic", provider = "local-rules-v2"): GeneralObjective {
  const distinct = [...new Map(requirements.map(r => [JSON.stringify([r.kind, r.key, r.operator, r.value, r.maxValue, r.currency, r.unit, r.context, r.hard, r.scope, r.quantifier, r.sourceScope]), r])).values()];
  const bounded:Requirement[]=distinct.length>24?[...distinct.filter(r=>r.hard).slice(0,23),...distinct.filter(r=>!r.hard).slice(0,Math.max(0,23-distinct.filter(r=>r.hard).length)),{id:"pending",kind:"unknown",key:"objective_budget",operator:"exists",value:"The bounded objective cannot safely represent every supplied condition",hard:true,sourceText:text,evidenceRequired:["A narrower task retaining all necessary conditions"]}]:distinct;
  const unique=bounded.map((r,i)=>({...r,id:`requirement-${i+1}`}));
  return { text, intent, requirements: unique, ambiguities: [...new Set(ambiguities)],
    successCondition: { description: unique.length ? unique.map(requirementDescription).join("; ") : "Identify whether the public page provides sufficient evidence to answer the supplied objective.", requirementIds: unique.filter(r => r.hard).map(r => r.id) },
    interpretation: { source, provider, notes: ["Success requirements are declared before browser actions.", "Publicly displayed claims remain distinct from authorized internal product truth."] } };
}
function crossSourceRequested(text: string): boolean {
  return /\b(?:against|between|compare|both|with)\b/i.test(text) && /\b(?:catalogue|catalog|collection|product page|PDP|guide|notes|data[ -]sheet)\b/i.test(text) && /\b(?:agree|agreement|consistent|consistently|specifications?|price|stock|availability|wavelength|rated|published)\b/i.test(text);
}
function identityContext(text: string): { anchors: string[]; comparisonTargets: string[]; variantTargets: string[]; variantProduct?: string; options: {product: string; option: string}[]; semanticText: string } {
  const generic = new Set([...colours, ...materials, "cap", "caps", "hat", "hats", "shirt", "shirts", "overshirt", "dress", "dresses", "bag", "bags", "mug", "mugs", "lamp", "lamps", "vase", "bowl", "bottle", "plate", "top", "t-shirt", "small", "medium", "large", "adjustable", "alternative", "available", "holding", "affordable", "cheap", "today", "fabric", "care", "instructions", "product", "products", "item", "items", "one", "another", "only", "all", "every"]);
  const references: {source: string; product: string; option?: string}[] = [];
  const reference = (raw: string, literal = false) => {
    const source = raw.trim();
    let product = source.replace(/^[“"\s]+|[”"\s]+$/g, "").replace(/^(?:the\s+)?(?:prices?|costs?|diameters?|measurements?|specifications?)\s+(?:of|for)\s+(?:the\s+)?/i, "").replace(/^(?:(?:the|only|currently|selected)\s+)+/i, "");
    if (!literal) product = product.split(/\s+(?:by|using|for|on|which|what|how|whose)\b|\s+(?:fabric|material|care|instructions)\b|[:?;,]/)[0].trim();
    let option: string | undefined;
    if (!literal) {
      const suffix = product.match(/\s+in\s+(?:size\s+)?([\p{L}\p{N}-]+)$/u) || product.match(/\s+(\d+(?:\.\d+)?\s*(?:litres?|liters?|ml|l|cm|mm|kg|g))$/i);
      if (suffix) { option = suffix[1]; product = product.slice(0, suffix.index).trim(); }
      const prefix = product.match(/^(XXS|XS|S|M|L|XL|XXL|Small|Medium|Large|Black|White|Navy|Blue|Red|Green)\s+(.+)$/);
      if (prefix && !option) { option = prefix[1]; product = prefix[2]; }
    }
    references.push({source, product, option}); return product;
  };
  const variantPair = text.match(/\bhow\s+(?:does|do)\s+(?:the\s+)?(.+?)\s+(?:prices?|costs?)\s+(?:change|differ)\s+between\s+([^,.?;]+?)\s+and\s+([^,.?;]+)/i);
  const variantProduct = variantPair ? reference(variantPair[1]) : undefined;
  const variantTargets = variantPair ? [variantPair[2], variantPair[3]].map(value => value.split(/\s+and\s+(?:can|could|do|does|is|are)\b|[?.;,]/i)[0].replace(/\s+today$/i, "").trim()) : [];
  let comparison = Boolean(variantPair) || /\b(?:compare|versus|difference|distinguish|between these two)\b/i.test(text);
  const quoted = [...text.matchAll(/[“"]([^”"]+)[”"]/g)].map(match => match[1].trim());
  const paired = text.match(/\b(?:compare|between)\s+(?:the\s+)?(.+?)\s+(?:and|versus|vs\.?|with)\s+(?:the\s+)?(.+?)(?=\s+(?:by|using|for|on|which|what|how|in terms of)\b|[:?.;]|$)/i);
  let comparisonTargets = comparison && !variantPair ? quoted.length >= 2 ? quoted.slice(0, 2).map(value => reference(value, true)) : paired ? [reference(paired[1]), reference(paired[2])] : [] : [];
  if (crossSourceRequested(text) && !variantPair && !comparisonTargets.every(value => /^[A-Z]/u.test(value))) { comparison = false; comparisonTargets = []; }
  const anchors: string[] = variantProduct ? [variantProduct] : [...comparisonTargets];
  if (!comparison) {
    const explicitOption = text.match(/\b(?:[Cc]hoose|[Ss]elect|[Pp]ick)\s+(?:the\s+)?([^:;!?]{1,70}?)\s+(?:option|variant|configuration)\s+(?:of|for)\s+(?:the\s+)?([A-Z][\p{L}\p{N}'’-]*(?:\s+[A-Z][\p{L}\p{N}'’-]*){0,5})/u);
    const prefixedOption = text.match(/\b(?:[Aa]ssess|[Cc]heck|[Cc]hoose|[Ss]elect|[Pp]ick|[Bb]uy|[Nn]eed)\s+(?:(?:only|the|a|an|currently|selected)\s+)*((?:[A-Z][\p{L}-]*\s+)?\d+(?:\.\d+)?\s*(?:kg|g|litres?|liters?|l|ml|cm|mm)|[A-Z][\p{L}-]*\s+(?!(?:of|the|and|for|with|in|on|to|by|from)\b)[a-z][\p{L}-]*)\s+([A-Z][\p{L}\p{N}'’-]*(?:\s+[A-Z][\p{L}\p{N}'’-]*){0,5})/u);
    const mixed = explicitOption || prefixedOption;
    if (mixed) { anchors.push(reference(mixed[2], true)); references.push({source:mixed[0],product:mixed[2],option:mixed[1].trim()}); }
    const command = text.match(/\b(?:find|look for|looking for|show me|get|choose|pick|buy|purchase|return|want|need|named|called)\s+/i);
    if (command && !mixed) {
      const rest = text.slice(command.index! + command[0].length).replace(/^(?:(?:only|the|an?|some|any|currently|selected|unused|unworn|worn|available|in[ -]stock)\s+)+/i, "").replace(/^(?:[$₹€£]|(?:INR|USD|EUR|GBP)\s*)\s*\d[\d,]*(?:\.\d+)?\s*/, "");
      const describedName = rest.match(/^(?:large|small|little|big|compact|lightest|heaviest)\s+([A-Z][\p{L}\p{N}'’-]*(?:\s+[A-Z][\p{L}\p{N}'’-]*){0,5})/u);
      if (describedName) anchors.push(reference(describedName[1], true));
      const quote = rest.match(/^[“"]([^”"]+)[”"]/), proper = rest.match(/^([A-Z][\p{L}\p{N}'’-]*(?:\s+[A-Z][\p{L}\p{N}'’-]*){0,5})/u), quantity = rest.match(/^(\d+(?:\.\d+)?\s*(?:litres?|liters?|ml|l|cm|mm|kg|g))\s+([A-Z][\p{L}\p{N}'’-]*(?:\s+[A-Z][\p{L}\p{N}'’-]*){0,5})/u);
      if (describedName) { /* Literal product name retained above; qualifier needs clarification. */ }
      else if (quote) anchors.push(reference(quote[1], true));
      else if (quantity) { anchors.push(reference(quantity[2])); references.push({source:quantity[0], product:quantity[2], option:quantity[1]}); }
      else if (proper && proper[1].split(/\s+/).some(word => !generic.has(word.toLowerCase()))) anchors.push(reference(proper[1]));
    }
    const questionName = text.match(/\b(?:[Ii]s|[Dd]oes|[Ww]ill|rely on|[Ww]hat is|[Ww]hat [a-z-]+ does|[Aa]re|[Aa]ssess|[Cc]heck|[Cc]onfirm that|[Cc]an (?:an?|the))\s+(?:(?:only|the|currently|selected|unused|unworn|worn)\s+)*([A-Z][\p{L}\p{N}'’-]*(?:\s+[A-Z][\p{L}\p{N}'’-]*){0,5})/u);
    if (!mixed && questionName && questionName[1].split(/\s+/).some(word => !generic.has(word.toLowerCase()) && !["i", "there", "this", "that", "someone", "shopper"].includes(word.toLowerCase()))) anchors.push(reference(questionName[1]));
    const universalName = text.match(/\b(?:all|every|each|both)\s+(?:(?:the|listed|linked|colour|color|size|product)\s+)*(?:options?|variants?|colours?|colors?|sizes?)\s+(?:of|for)\s+(?:the\s+)?([A-Z][\p{L}\p{N}'’-]*(?:\s+[A-Z][\p{L}\p{N}'’-]*){0,5})/u);
    if (universalName) anchors.push(reference(universalName[1]));
    const named = text.match(/\b(?:named|called)\s+[“"]?([^”"?.;,]+)[”"]?/i); if (named) anchors.push(reference(named[1]));
  }
  let semanticText = text;
  for (const source of [...references.map(item => item.source), ...anchors, ...variantTargets].filter(Boolean).sort((a, b) => b.length - a.length)) semanticText = semanticText.replace(new RegExp(escapeRegExp(source), "g"), " ".repeat(source.length));
  return { anchors: [...new Set(anchors.filter(Boolean))], comparisonTargets, variantTargets, variantProduct, options: references.filter((item): item is {source: string; product: string; option: string} => Boolean(item.option)).map(({product,option}) => ({product,option})), semanticText };
}

export function parseObjective(input: string): GeneralObjective {
  const originalText = input.trim(), text = numericalText(originalText);
  if (!originalText || originalText.length > 2000) throw new Error("Describe a shopping objective in 1–2000 characters.");
  const identity = identityContext(text), semanticText = identity.semanticText;
  const lower = normalized(semanticText).replace(/-/g, " "), requirements: Requirement[] = [], ambiguities: string[] = [];
  const add = (kind: RequirementKind, value: Requirement["value"], extra: Partial<Requirement> = {}) => {
    const softClauses = [...text.matchAll(/\b(?:prefer|ideally|preferably|nice to have)\s+([^,.;?]+)/gi)].map(match => normalized(match[1]).replace(/,/g, ""));
    const marker = kind === "availability" ? /available|in[ -]stock/ : kind === "price" && typeof value === "number" ? new RegExp(`(?:^|[^0-9])${value / 100}(?:[^0-9]|$)`) : new RegExp(escapeRegExp(String(value)), "i");
    const soft = softClauses.some(clause => marker.test(clause));
    requirements.push({ id: "pending", kind, operator: "contains", value, hard: !soft, sourceText: originalText, evidenceRequired: ["browser-visible evidence"], ...extra });
  };
  const addPredicate = (key: string, value: string, sourceTerm: string, operator: Requirement["operator"] = "contains") => {
    const excluded = negated(semanticText, sourceTerm);
    add(excluded ? "exclusion" : "attribute", value, { key, operator: excluded ? "not" : operator });
  };
  let intent: GeneralObjective["intent"] = /\b(?:compare|comparison|difference|distinguish|versus|vs\.?|between these two)\b/i.test(text) ? "compare" : /\b(?:advert|advertisement|advertised|campaign|landing page|ad promises?)\b/i.test(text) ? "campaign" : /\b(?:return(?:s|ed|ing|able)?|refund(?:s|ed|able)?|shipping|delivery|warranty|care|conditions|policy|policies)\b/i.test(text) && !/\b(?:find|buy|available)\b/i.test(text) ? "information" : /\b(?:find|buy|shop|browse|look for|looking for|purchase|get|choose|pick|want|need|available|alternatives?)\b/i.test(text) ? "find" : "assess";
  const policyBody = text.replace(/^\s*(?:before|prior to)\s+(?:I|we|a shopper)\s+(?:buy|purchase|order)\s*,?\s*/i, "");
  const policyQuestion = /\b(?:return(?:s|ed|ing|able)?|refund(?:s|ed|able)?|shipping|delivery|warranty|polic(?:y|ies))\b/i.test(text) && /^(?:how\s+long|when\b|what\b|does?\b|is\b|are\b|can\s+(?:I|we|a shopper|someone)\s+(?:find|understand|learn|read|see)\s+(?:the\s+)?(?:return(?:s|ed|ing|able)?|refund(?:s|ed|able)?|shipping|delivery|warranty|polic(?:y|ies))\b)/i.test(policyBody);
  if (policyQuestion && intent !== "compare" && intent !== "campaign") intent = "information";
  if (crossSourceRequested(text) && identity.comparisonTargets.length < 2 && !identity.variantProduct) intent = "information";
  if (identity.variantTargets.length >= 2) intent = "compare";
  const controlCommand = /^\s*(?:sort|order|filter|use|apply|exercise|operate|test)\b/i.test(text) && /\b(?:sort|sorting|filter|controls?|search|price|cost|cheapest|ascending|descending)\b/i.test(text) && !/\b(?:find|buy|choose|pick|need|want)\b/i.test(text);
  if (controlCommand && intent !== "compare" && intent !== "campaign") intent = "navigate";
  if (intent === "find" && /\b(?:buy|purchase|order)\b/i.test(text)) add("availability", true, { operator: "is", key: "availability" });
  const informationQuestion = /^(?:on mobile,?\s*)?(?:can (?:a |the )?shopper|can (?:i|someone)|does?|is|what|how)/i.test(text) && /\b(?:whether|capacity|percentage|shrinkage|wavelength|specifications?|information|care|instructions|conditions|rating|restrictions)\b/i.test(text) && !/\b(?:find|choose|buy|need|want)\s+(?:an?|another|some|only the)\s+/i.test(text);
  if (informationQuestion && intent !== "compare" && intent !== "campaign") intent = "information";
  const prohibited = /\b(?:checkout|place an? order|pay (?:for|with)|log ?in|sign ?in|customer account|subscribe|send (?:a )?message|contact (?:the )?customer|purchase (?:it|this|one) now|add .*?cart|charge (?:the |my )?(?:payment |saved )?card|(?:download|export).{0,45}(?:invoices|orders|customers)|email (?:them|invoices)|change.{0,35}delivery address|reserve (?:a|an|the))\b/i.test(text);
  if (prohibited) { intent = "unsupported"; add("unknown",originalText,{key:"restricted_action",operator:"exists",evidenceRequired:["Separate authorized account, payment, order, export or communication capability; public read-only inspection cannot execute this request"]}); ambiguities.push("This public read-only investigation cannot submit forms, change a cart/account, contact customers or make a purchase."); }
  if (prohibited) return finalizeObjective(originalText,"unsupported",requirements.filter(requirement=>requirement.key==="restricted_action"),ambiguities);
  const requestedObject = semanticText.match(/\b(?:find|look for|looking for|show me|choose|pick|buy|purchase|want|need|is there)\s+([^.;!?]+)/i)?.[1] || semanticText;
  const categoryScope = requestedObject.split(",")[0].replace(/\b(?:big|large|small)\s+enough\b/gi, "").replace(/\b(?:large|small|little|compact|lightest|heaviest)\b/g, "").split(/\b(?:for|with|that|which|under|below|instead|into|costing|priced|weighing|weighs|i can|and (?:buy|purchase))\b/i)[0].replace(/\b(?:zip|zipper|screw|table|counter|lap|roof)[- ]top\b/gi, " ");
  const foundCategory = intent === "compare" ? undefined : categories.map(entry => ({ entry, index: categoryScope.search(entry[0]) })).filter(item => item.index >= 0).sort((a, b) => a.index - b.index)[0]?.entry;
  if (foundCategory) add("category", foundCategory[1], { operator: "is", key: "category" });
  else if (intent !== "campaign" && /\b(?:all|every|each|both)\b/i.test(text) && !identity.anchors.length) {
    const target = text.match(/\b(?:all|every|each|both)\s+(?:(?:the|listed|linked|available|\d+|one|two|three|four|five|six)\s+)*(.+?)(?=\s+(?:are|is|have|has|currently|in[ -]stock|available|sold|not|priced|explicitly|below|under|costs?|satisfy)\b|[?.;]|$)/i)?.[1].replace(/\s+(?:(?:colour|color|size)\s+)?(?:products?|items?|pieces?|options?|variants?|colours?|colors?|sizes?)$/i, "").trim();
    if (target && !/^(?:(?:published|relevant|listed)\s+)*(?:products?|items?|pieces?|options?|variants?|colours?|colors?|sizes?|sources?|statements?|limits?|conditions?|prices?|costs?|measurements?|ratings?|information)\b|\b(?:of|in)\b/i.test(target)) add("category", target, {key:"category",operator:"contains"});
  }
  else if (intent === "find" && !identity.anchors.length) {
    const head = categoryScope.replace(/^(?:(?:only|the|an?|some|any|currently|selected|available|in[ -]stock|preferably|ideally)\s+)+/i, "").replace(new RegExp(`\\b(?:${[...colours, ...materials, "affordable", "cheap", "adjustable", "foldable", "waterproof", "wired", "wireless", "outdoor", "indoor"].map(escapeRegExp).join("|")})\\b`, "gi"), " ").replace(/\s+/g, " ").trim().replace(/^(?!nice\b|best\b|good\b|stylish\b|comfortable\b)(.+?)\s+(?:products?|items?|options?)$/i, "$1");
    if (head && head.split(/\s+/).length <= 6 && !/\b(?:something|anything|it|this|that|one|another|alternative|product|item|option|whether|someone|shopper|can|could|must|should|i|my)\b/i.test(head) && !/\d/.test(head)) add("category", head, { key: "category", operator: "contains", evidenceRequired: ["Visible product identity/category establishing the literal requested product type"] });
    else if (head && !/^(?:something|anything|one|another|alternative|product|item|option|it|this|that)(?: in[ -]stock)?$/i.test(head)) add("unknown", head, { key: "unresolved_product_request", operator: "exists" });
  }
  const colourScope = semanticText.replace(/\b(?:warm|cool|neutral)[ -]white\b(?:\s+(?:light|lighting))?/gi, " ").replace(/\b(?:black[ -]and[ -]white|colou?r)\s+(?:photographic\s+)?(?:paper|film|prints?|media)\b/gi," ");
  for (const colour of colours) if (new RegExp(`\\b${colour}\\b`, "i").test(colourScope)) {
    const excluded = negated(text, colour);
    add(excluded ? "exclusion" : "colour", colour === "gray" ? "grey" : colour, { operator: excluded ? "not" : "is", key: "colour" });
  }
  if (/\b(?:available|in[ -]stock|not sold[ -]out|can (?:be )?(?:buy|bought|purchase)|ready to (?:buy|purchase)|purchasable)\b/i.test(text)) {
    const relativeAvailabilityQuestion = intent === "compare" && /\b(?:their|its|the)\s+available\s+(?:finishes|options|variants|sizes|colours?|colors?)\b/i.test(text) && !/\b(?:must|need|require|only)\b[^.;!?]{0,35}\b(?:available|in[ -]stock)\b/i.test(text);
    add(relativeAvailabilityQuestion ? "information" : "availability", relativeAvailabilityQuestion ? "availability" : true, {operator:relativeAvailabilityQuestion ? "exists" : "is",key:"availability"});
  }
  if (/\b(?:sold[ -]out|unavailable|out of stock)\b/i.test(text) && !/\b(?:search|filter|sort|button|control|navigation|menu|link|form)\b.{0,35}\bunavailable\b/i.test(text) && !/\b(?:alternative|instead|another|other|when|if|not sold out)\b/i.test(text)) add("availability", false, { operator: "is", key: "availability" });
  if (/\b(?:sold[ -]out|unavailable|out of stock)\b/i.test(text) && /\b(?:alternative|instead|another|other|when|if)\b/i.test(text)) {
    add("availability", true, { operator: "is", key: "availability" }); add("discovery", "alternatives", { operator: "exists", key: "alternatives" });
  }
  if (/\balternatives?\b/i.test(semanticText) && !requirements.some(requirement => requirement.key === "alternatives")) add("discovery", "alternatives", { key: "alternatives", operator: "exists", evidenceRequired: ["Identifiable reference variant", "A different observed available variant"] });
  if (/\badjustable\b/i.test(text)) { const excluded = negated(text, "adjustable"); add(excluded ? "exclusion" : "attribute", "adjustable", { key: /\b(?:closure|fastening)\b/i.test(semanticText) ? "closure" : "adjustability", operator: excluded ? "not" : "is" }); }
  if (/\bfixed[ -](?:size|fit)\b/i.test(text)) add("attribute", "fixed", { key: "closure", operator: "is" });
  const materialPattern = [...materials].sort((a,b)=>b.length-a.length).map(escapeRegExp).join("|");
  const components = "rim|chamber|lining|shell|outer|handle|body|base|frame|housing|cuff|surface|mesh|panel|sole|upper|blade|trim|strap";
  for (const mention of semanticText.matchAll(new RegExp(`\\b((?:(?:unbleached|bleached|recycled|organic|uncoated|coated)\\s+)?(?:${materialPattern}))\\b`,"gi"))) {
    const material=mention[1].toLowerCase(),after=semanticText.slice(mention.index!+mention[0].length),before=semanticText.slice(Math.max(0,mention.index!-45),mention.index!);
    const component=after.match(new RegExp(`^\\s+(${components})\\b`,"i"))?.[1] || before.match(new RegExp(`\\b(${components})\\s+(?:made (?:of|from)|material(?: is)?|is|:)\\s*$`,"i"))?.[1];
    const excluded=negated(semanticText,mention[1]); add(excluded?"exclusion":"attribute",material,{key:"material",operator:excluded?"not":"contains",...(component?{scope:{component:component.toLowerCase()}}:{})});
  }
  const shape = semanticText.match(/\b(round|oval|square|rectangular|circular)\s+(?:shape|shaped)\b|\bshape\s+(?:is\s+)?(round|oval|square|rectangular|circular)\b/i);
  if(shape)addPredicate("shape",(shape[1]||shape[2]).toLowerCase(),shape[0]);
  for (const [phrase, key] of [["waterproof", "waterproof"], ["dishwasher safe", "care"], ["microwave safe", "care"], ["uv protection", "uv protection"], ["polarised", "polarisation"], ["polarized", "polarisation"], ["dimmable", "dimmable"]]) {
    if (lower.includes(phrase)) { const excluded = negated(text, phrase); add(excluded ? "exclusion" : "attribute", phrase, { key, operator: excluded ? "not" : "contains" }); }
  }
  for (const closure of semanticText.matchAll(/\b(zip(?:ped|pers?)?|snaps?|press[ -]studs?|buckles?|drawstrings?|velcro|hook[ -]and[ -]loop|magnetic (?:closure|fastening|clasp)|buttons?)(?:\s+(?:closure|fastening))?\b/gi)) {
    if (intent === "navigate") continue;
    const value = /^zip/i.test(closure[1]) ? "zip" : /^(?:snap|press)/i.test(closure[1]) ? "snap" : /^buckle/i.test(closure[1]) ? "buckle" : /^(?:velcro|hook)/i.test(closure[1]) ? "hook-and-loop" : /^magnetic/i.test(closure[1]) ? "magnetic" : /^button/i.test(closure[1]) ? "button" : "drawstring";
    addPredicate("closure", value, closure[1]);
  }
  const folding = semanticText.match(/\b(?:foldable|packable|fold (?:it |this |into |flat)|can fold)\b/i);
  if (folding) addPredicate("foldability", "foldable", folding[0]);
  if (/\btighten\b/i.test(semanticText)) addPredicate(/\bstrap\b/i.test(semanticText) && !/\bhead\b/i.test(semanticText) ? "strap_adjustability" : "adjustability", "adjustable", "tighten");
  const carry = semanticText.match(/\b(?:shoulder (?:bag|carryall)|crossbody|cross[ -]body)\b/i);
  if (carry) addPredicate("carry_style", /cross[ -]?body/i.test(carry[0]) ? "crossbody" : "shoulder", carry[0]);
  const machineWash = semanticText.match(/\bmachine[ -]wash(?:able|ing)?\b/i);
  if (machineWash) addPredicate("machine_wash", "machine wash", machineWash[0]);
  const mediaSize = text.match(/\b(\d+(?:\.\d+)?)\s*[×x]\s*(\d+(?:\.\d+)?)\s*(cm|mm|inches?|in)\s+(?:prints?|paper|film|media|photos?)\b/i);
  if(mediaSize)add("attribute",`${mediaSize[1]} × ${mediaSize[2]}`,{key:"media_size",unit:/^in/i.test(mediaSize[3])?"in":mediaSize[3].toLowerCase(),operator:"contains",evidenceRequired:["Explicit supported media/format or inner usable area; outer dimensions cannot establish fit"]});
  if(/\b(?:shrink|shrinkage|shrinking)\b/i.test(semanticText)) {
    const percentage=text.match(/\b(at most|under|below|less than|at least|exactly)\s*(\d+(?:\.\d+)?)\s*(?:%|percent)\b/i);
    if(percentage)add("attribute",Number(percentage[2]),{key:"shrinkage",unit:"%",operator:/at least/i.test(percentage[1])?"gte":/under|below|less/i.test(percentage[1])?"lt":/exactly/i.test(percentage[1])?"is":"lte"});
    else add("information","measured shrinkage percentage",{key:"shrinkage",unit:"%",operator:"exists",evidenceRequired:["A published measured percentage and its stated washing/test condition; washing temperature is not shrinkage"]});
  }
  if(/\bwavelength\b/i.test(semanticText)) {
    const wavelength=text.match(/\b(\d+(?:\.\d+)?)\s*nm\b/i);if(wavelength)add("attribute",Number(wavelength[1]),{key:"wavelength",unit:"nm",operator:"is"});else add("information","rated wavelength",{key:"wavelength",unit:"nm",operator:"exists"});
  }
  const lightColour = semanticText.match(/\b(warm|cool|neutral)[ -]white\b/i);
  if (lightColour) addPredicate("light_colour", `${lightColour[1].toLowerCase()} white`, lightColour[0]);
  for (const connector of semanticText.matchAll(/\b(USB[ -][AC]|HDMI|DisplayPort|Lightning)\b/gi)) addPredicate("connector", connector[1].replace(/usb[ -]/i, "USB-"), connector[1]);
  const inclusionInformation = ["compare", "information"].includes(intent) && !/\b(?:must|need|require|want|only)\b[^.;!?]{0,35}\b(?:include|included|supplied|provided|comes? with)\b/i.test(semanticText);
  for (const name of ["plug", "adapter", "bulb"]) for (const mention of semanticText.matchAll(new RegExp(`\\b${name}\\b`, "gi"))) {
    const before = semanticText.slice(Math.max(0, mention.index! - 70), mention.index!).split(/[.;!?]/).at(-1) || "";
    const after = semanticText.slice(mention.index! + name.length).split(/[.;!?]/)[0];
    const suppliedElsewhere = /\b(?:supply|provide|buy|purchase|install)\b/i.test(before) && /\b(?:do not|don't|without|no need)\b/i.test(before);
    const excluded = !suppliedElsewhere && (negated(semanticText, name) || /^\s*(?:(?:is|must be|should be)\s+)?(?:not|never)\s+(?:included|supplied|provided)\b/i.test(after));
    const included = /\b(?:included|supplied|provided)\s+(?:[\w-]+\s+){0,3}$/i.test(before) || /\b(?:comes? with|includes?)\s+(?:an?\s+)?(?:[\w-]+\s+){0,3}$/i.test(before) || /^\s*(?:(?:is|must be|should be)\s+)?(?:included|supplied|provided)\b/i.test(after);
    if (inclusionInformation && (excluded || included || /\b(?:which|whether|included|supplied|provided)\b/i.test(semanticText))) add("information", "inclusion status", {key:name,operator:"exists",evidenceRequired:["Explicit selected-variant included-item status; a published negative answer is valid information"]});
    else if (excluded) add("exclusion", "included", { key: name, operator: "not" });
    else if (included) add("attribute", "included", { key: name, operator: "is" });
  }
  if (/\b(?:do not|don't|without|no need to)\b.{0,35}\b(?:supply|buy|provide|require|need)\b.{0,25}\b(?:separate |power )?adapter\b/i.test(semanticText)) add("attribute", "included", { key: "adapter", operator: "is" });
  if (/\b(?:EU|UK|US|AU)\s+(?:mains?\s+)?plug\b/i.test(semanticText)) add("attribute", semanticText.match(/\b(EU|UK|US|AU)\s+(?:mains?\s+)?plug\b/i)![0].replace(/\s+plug$/i, "").toUpperCase(), { key: "plug", operator: "contains" });
  if (/\bip[ -]?rating\b/i.test(semanticText)) add("information", "IP rating", { key: "ip_rating", operator: "exists" });
  const ipRating = semanticText.match(/\bIP\s*(\d{2})\b/i); if (ipRating) add("attribute", `IP${ipRating[1]}`, { key: "ip_rating", operator: "is" });
  if (/\b(?:installation|installing|installation restrictions)\b/i.test(semanticText)) add("information", "installation conditions", { key: "installation", operator: "exists" });
  if (/\b(?:capacity|volume)\b/i.test(semanticText) && !/\b\d+(?:\.\d+)?\s*(?:ml|litres?|liters?|l)\b/i.test(semanticText)) add("information", "capacity", { key: "capacity", operator: "exists" });
  const carePredicate = /\b(?:safe for|suitable for|can (?:go|be put|be used) in|go(?:es)? in)\b/i.test(semanticText) && intent === "find";
  if (carePredicate) for (const name of ["dishwasher", "microwave"]) if (new RegExp(`\\b${name}\\b`, "i").test(semanticText)) addPredicate(name, `${name} safe`, name);
  const strap = semanticText.match(/\bstrap\b[^.;!?]{0,55}?\b(at least|up to|reaches?|extends? to|maximum(?: of)?)\s*(\d+(?:\.\d+)?)\s*(cm|mm|inches?|inch)\b/i);
  if (strap) add("fit", Number(strap[2]), { key: "strap_length", operator: "gte", unit: /inch/i.test(strap[3]) ? "in" : strap[3].toLowerCase(), evidenceRequired: ["Exact selected-variant strap-length range with explicit unit; maximum reach must meet the requested length"] });
  for (const connectivity of semanticText.matchAll(/\b(wired|wireless)\b/gi)) addPredicate("connectivity", connectivity[1].toLowerCase(), connectivity[1]);
  if (/\bwith\s+(?:an?\s+)?(?:no\s+|without\s+)?microphone\b|\b(?:no|without)\s+(?:an?\s+)?microphone\b/i.test(semanticText)) addPredicate("microphone", "present", "microphone");
  for (const useWord of semanticText.matchAll(/\b(outdoor|indoor)\b/gi)) addPredicate("intended_use", useWord[1].toLowerCase(), useWord[1]);
  const numericOperator = (prefix: string, fallback: Requirement["operator"] = "is"): Requirement["operator"] => /at least|minimum|not less than|no less than/i.test(prefix) ? "gte" : /at most|maximum|no (?:more|greater) than|not (?:more|greater) than/i.test(prefix) ? "lte" : /under|below|less than/i.test(prefix) ? "lt" : fallback;
  const battery = text.match(/\b(?:at least|minimum(?: of)?|no less than)\s*(\d+(?:\.\d+)?)\s*(hours?|h|minutes?|min|seconds?|s)\b[^.;!?]{0,25}\b(?:battery|runtime|running time)\b|\b(?:battery life|runtime|running time)\b[^.;!?]{0,25}?(?:at least|minimum(?: of)?|no less than)\s*(\d+(?:\.\d+)?)\s*(hours?|h|minutes?|min|seconds?|s)\b/i);
  if (battery) add("attribute", Number(battery[1] || battery[3]), { key: "battery_life", unit: /^h/i.test(battery[2] || battery[4]) ? "h" : /^m/i.test(battery[2] || battery[4]) ? "min" : "s", operator: "gte" });
  const weight = text.match(/\b(?:weight|weighs|weighing|mass|load)\b[^.;!?]{0,30}?(\d+(?:\.\d+)?)\s*(pounds?|lbs?|kg|grams?|g)\b/i);
  if (weight) add("attribute", Number(weight[1]), {key:"weight",unit:/^(?:pound|lb)/i.test(weight[2]) ? "lb" : /^kg/i.test(weight[2]) ? "kg" : "g",operator:numericOperator(weight[0])});
  const count = text.match(/\b(at least|minimum(?: of)?|at most|no more than|exactly)\s*(\d+(?:\.\d+)?)\s+(cells?|compartments?|slots?)\b/i);
  if (count) add("attribute", Number(count[2]), { key: /^cells?$/i.test(count[3]) ? "cells" : count[3].toLowerCase().replace(/s$/, ""), unit: "count", operator: numericOperator(count[1]) });
  const temperature = text.match(/\b(?:oven|temperature|heat)\b[^.;!?]{0,70}?\b(?:at|to|of|above|below|over|under|least|maximum)?\s*(-?\d+(?:\.\d+)?)\s*°?\s*(C|F|celsius|fahrenheit)\b/i);
  if (temperature) add("attribute", Number(temperature[1]), { key: /\boven\b/i.test(text) ? "oven_temperature" : "temperature", unit: /^(?:c|celsius)$/i.test(temperature[2]) ? "C" : "F", operator: numericOperator(temperature[0], /\b(?:safe|suitable)\b/i.test(text) ? "gte" : "is") });
  const frequency = text.match(/\b(?:at|exactly|of|sample[ -]rate|frequency)\s*(?:exactly\s*)?(\d+(?:\.\d+)?)\s*(kHz|Hz)\b/i);
  if (frequency) add("attribute", Number(frequency[1]), { key: /\bsample[ -]rate\b|\brecords?\b/i.test(text) ? "sample_rate" : "frequency", unit: /^k/i.test(frequency[2]) ? "kHz" : "Hz", operator: "is" });
  const certified = semanticText.match(/\bcertified\s+([^.;!?]+?)(?=\s+(?:before|please|only if|and|in stock)|[.;!?]|$)/i);
  if (certified) add("attribute", certified[1].trim(), { key: "certification", operator: "contains", evidenceRequired: ["Explicit certification identifying this exact product or variant and claimed certified property"] });
  const size = semanticText.match(/\bsize\s*[:=]?\s*(XXS|XS|S|M|L|XL|XXL|small|medium|large)\b|\bin\s+(?:the\s+)?(XXS|XS|S|M|L|XL|XXL|small|medium|large)\b/i);
  if (size && intent !== "compare") add("attribute", size[1] || size[2], { key: "size", operator: "is" });
  else if (intent !== "compare" && /\b(?:small|little|large|compact|big enough|lightest|fit me)\b/i.test(text) && !identity.options.some(option => /^(?:small|medium|large)$/i.test(option.option))) {
    ambiguities.push("Clarify the desired size, capacity, weight or fit criterion with a measured limit or exact option; a qualitative descriptor alone cannot establish suitability.");
  }
  const comparisonSizes = [...text.matchAll(/\b(?:compare|and|versus|vs)\s+(small|medium|large|XS|S|M|L|XL|XXL)\s+/gi)].map(match => match[1].toLowerCase());
  if (!size && new Set(comparisonSizes).size === 1) add("attribute", comparisonSizes[0], { key: "size", operator: "is" });
  if (new Set(comparisonSizes).size > 1) ambiguities.push("Clarify separate product-and-size comparison contexts; the current objective cannot apply conflicting size requirements to every product.");
  const requestedRanges = [...text.matchAll(/\b(\d+(?:\.\d+)?)\s*(?:[–—-]|to)\s*(\d+(?:\.\d+)?)\s*(cm|centimet(?:er|re)s?|mm|millimet(?:er|re)s?|inches?|inch)\b/gi)];
  const measures = [...text.matchAll(/\b(\d+(?:\.\d+)?)\s*(cm|centimet(?:er|re)s?|mm|millimet(?:er|re)s?|inches?|inch)\b/gi)];
  for (const fit of measures) {
    if (/\bease\b/i.test(text)) continue;
    const vicinity = text.slice(Math.max(0, fit.index! - 65), fit.index! + fit[0].length + 35);
    if (/\b(?:strap|wide|width|deep|depth|tall|height|length|diameter)\b/i.test(vicinity)) continue;
    const before = text.slice(Math.max(0, fit.index! - 65), fit.index!), after = text.slice(fit.index! + fit[0].length, fit.index! + fit[0].length + 30);
    const subject = [...before.matchAll(/\b(head|palm|wrist|chest|bust|waist|hip|neck|hand|finger|foot)\b/gi)].at(-1)?.[1] || after.match(/^\s*(?:for (?:an? |the )?)?(head|palm|wrist|chest|bust|waist|hip|neck|hand|finger|foot)\b/i)?.[1];
    if (!subject && !/\b(?:fit|circumference|measurement)\b/i.test(vicinity)) continue;
    const key = subject ? `${subject.toLowerCase()}_circumference` : /\bcircumference\b/i.test(vicinity) ? "circumference" : "dimensions";
    const requestedRange=requestedRanges.find(range=>range.index! <= fit.index! && range.index!+range[0].length===fit.index!+fit[0].length);
    add("fit", Number(requestedRange?.[1] || fit[1]), { ...(requestedRange?{maxValue:Number(requestedRange[2])}:{}),key, unit: /^(?:cm|cent)/i.test(fit[2]) ? "cm" : /^(?:mm|milli)/i.test(fit[2]) ? "mm" : "in", operator: requestedRange || intent === "find" ? "contains" : "exists", evidenceRequired: ["Exact requested measurement subject on the exact selected variant with an explicit unit"] });
  }
  const axes: Record<string, string> = { wide: "width", width: "width", deep: "depth", depth: "depth", tall: "height", height: "height", long: "length", length: "length", diameter: "diameter" };
  const axisMatches = [...text.matchAll(/(\d+(?:\.\d+)?)\s*(cm|mm|inches?|inch|m)\s*(?:in\s+)?(wide|width|deep|depth|tall|height|long|length|diameter)\b/gi), ...text.matchAll(/\b(width|depth|height|length|diameter)\s*(?:of|is|:|at most|at least|under|below|no more than|no greater than)?\s*(\d+(?:\.\d+)?)\s*(cm|mm|inches?|inch|m)\b/gi)];
  if (axisMatches.length) {
    for (let index = requirements.length - 1; index >= 0; index--) if (requirements[index].kind === "fit" && requirements[index].key === "dimensions") requirements.splice(index, 1);
    for (const match of axisMatches) { const namedFirst = /^[a-z]/i.test(match[1]), number = Number(namedFirst ? match[2] : match[1]), unit = (namedFirst ? match[3] : match[2]).toLowerCase(), axis = (namedFirst ? match[1] : match[3]).toLowerCase(), prefix = text.slice(Math.max(0, match.index! - 45), match.index! + match[0].length); const operator = /at least|minimum/i.test(prefix) ? "gte" : /under|below|less than/i.test(prefix) ? "lt" : /fit|max(?:imum)?|at most|no more than|no greater than|shelf|space|limit/i.test(text) ? "lte" : "is"; add("fit", number, { key: axes[axis], unit: /inch/.test(unit) ? "in" : unit, operator, evidenceRequired: ["Exact selected-variant dimension with an explicit unit"] }); }
  }
  const capacity = text.match(/(?:at least|minimum(?: of)?|holds?|holding|capacity(?: of)?)\s*(?:at least\s*)?(\d+(?:\.\d+)?)\s*(ml|millilit(?:er|re)s?|lit(?:er|re)s?|l)\b/i);
  if (capacity) add("fit", Number(capacity[1]), { key: "capacity", operator: "gte", unit: /^(?:l|lit)/i.test(capacity[2]) ? "l" : "ml", evidenceRequired: ["Explicit selected-variant capacity and unit"] });
  const amount = "([0-9]+(?:[,.][0-9]+)*)", currency = "(?:₹|Rs\\.?\\s*|INR\\s*|USD\\s*|CAD\\s*|AUD\\s*|NZD\\s*|SGD\\s*|EUR\\s*|GBP\\s*|£|€|\\$)", suffix = "(?:rupees?|(?:US|Canadian|Australian|New Zealand|Singapore)\\s+dollars?|dollars?|euros?|pounds?(?: sterling)?|INR|USD|CAD|AUD|NZD|SGD|GBP|EUR)";
  const currencyFor = (value: string) => /₹|\b(?:Rs\.?|INR|rupees?)\b/i.test(value) ? "INR" : /£|\b(?:GBP|pounds?(?: sterling)?)\b/i.test(value) ? "GBP" : /€|\b(?:EUR|euros?)\b/i.test(value) ? "EUR" : /\b(?:USD|US dollars?)\b/i.test(value) ? "USD" : /\b(?:CAD|Canadian dollars?)\b/i.test(value) ? "CAD" : /\b(?:AUD|Australian dollars?)\b/i.test(value) ? "AUD" : /\b(?:NZD|New Zealand dollars?)\b/i.test(value) ? "NZD" : /\b(?:SGD|Singapore dollars?)\b/i.test(value) ? "SGD" : undefined;
  const physicalUnit = /^\s*(?:cm|mm|inches?|inch|metres?|meters?|m|ml|litres?|liters?|l|kg|grams?|g|watts?|w|volts?|v|hours?|h|minutes?|min|seconds?|s|days?|cells?|kHz|Hz|°?C|°?F)\b/i;
  const ranges = [...text.matchAll(new RegExp(`\\bbetween\\s*(${currency})?\\s*${amount}\\s*(${suffix})?\\s*(?:and|to|-)\\s*(${currency})?\\s*${amount}\\s*(${suffix})?`, "gi"))];
  for (const range of ranges) {
    if (physicalUnit.test(text.slice(range.index! + range[0].length)) || /\bpounds?\b/i.test(range[0]) && /\b(?:weigh|weight|mass|load)\b/i.test(text.slice(Math.max(0, range.index! - 35), range.index))) continue;
    if (!range[1] && !range[3] && !range[4] && !range[6] && !/\b(?:price|cost|budget|spend|priced)\b/i.test(text.slice(Math.max(0, range.index! - 35), range.index))) continue;
    const min = moneyMinor(range[2]), max = moneyMinor(range[5]), code = currencyFor(range[0]);
    const firstCode = currencyFor((range[1] || "") + (range[3] || "")), secondCode = currencyFor((range[4] || "") + (range[6] || ""));
    if (min !== null && max !== null && max >= min && !(firstCode && secondCode && firstCode !== secondCode)) { add("price", min, { operator: "between", maxValue: max, currency: code, key: "price" }); if (!code) ambiguities.push("Which currency should the price range use? An explicit storefront currency declaration may resolve it."); }
    else { add("unknown", range[0], { key: "price_range", operator: "exists" }); ambiguities.push("Clarify the price range and one common currency; no exchange rate is inferred."); }
  }
  const bounds = [...text.matchAll(new RegExp(`\\b(under|below|less than|at most|up to|not (?:more than|over)|no more than|within|over|above|at least)\\s*(${currency})?\\s*${amount}(?:\\s*(${suffix}))?`, "gi"))];
  for (const bounded of bounds) {
    const tail = text.slice(bounded.index! + bounded[0].length), nearby = text.slice(Math.max(0, bounded.index! - 35), bounded.index!);
    if (physicalUnit.test(tail)) continue;
    if (/\bpounds?\b/i.test(bounded[4] || "")) {
      if (/\b(?:weigh|weighs|weighing|weight|mass|load)\b/i.test(nearby)) continue;
      if (!/sterling/i.test(bounded[4]) && !/\b(?:price|cost|costing|costs|budget|spend|priced|pay)\b|\bfor\s*$/i.test(nearby)) { add("unknown", bounded[0], {key:"price_or_weight",operator:"exists"}); ambiguities.push("Clarify whether pounds means a monetary budget or a physical weight limit."); continue; }
    }
    if (!bounded[2] && !bounded[4] && !/\b(?:price|cost|costing|costs|budget|spend|priced)\b/i.test(nearby) && !/^\s*(?:[,.;!?]|$|and\b|with\b|that\b|which\b|for\b)/i.test(tail)) continue;
    const value = moneyMinor(bounded[3]), code = currencyFor(bounded[0]);
    if (value !== null) add("price", value, { key: "price", currency: code, operator: /^(?:under|below|less)/i.test(bounded[1]) ? "lt" : /^(?:over|above|at least)/i.test(bounded[1]) ? "gte" : "lte" });
    else { add("unknown", bounded[0], { key: "price_limit", operator: "exists" }); ambiguities.push("Clarify the exact decimal and grouping format of the price limit; no ambiguous amount is guessed."); }
    if (!code) ambiguities.push("Which currency should the price limit use? An explicit storefront currency declaration may resolve it.");
  }
  if (!requirements.some(r => r.kind === "price")) { const exactPrice = text.match(/\b(?:only\s+)?the\s+([$₹€£])\s*(\d+(?:[,.]\d+)*)\s+(?=[A-Z])/); if (exactPrice) { const value = moneyMinor(exactPrice[2]), code = currencyFor(exactPrice[0]); if (value !== null) add("price", value, { key: "price", operator: "is", currency: code }); else add("unknown",exactPrice[0],{key:"price_limit",operator:"exists"}); if (!code) ambiguities.push("Which currency should the price limit use? An explicit storefront currency declaration may resolve it."); } }
  const ease = text.match(/\b(?:at least|minimum(?: of)?)\s+(\d+(?:\.\d+)?)\s*cm\s+(?:of\s+)?ease\b/i), body = text.match(/\b(\d+(?:\.\d+)?)\s*cm\s+(?:body\s+)?(chest|bust|waist|hip)\b/i);
  if (ease) add("fit", Number(ease[1]), { key: "ease", operator: "gte", unit: "cm", ...(body ? { context: { measurementKey: body[2].toLowerCase(), referenceValue: Number(body[1]), unit: "cm" } } : {}), evidenceRequired: ["Explicit shopper body measurement", "Exact selected-size garment circumference in the same unit"] });
  if (/\b(?:power|compatible|compatibility|work with)\b/i.test(semanticText) && /\b(?:my|unspecified|unknown)\b.{0,35}\b(?:laptop|port|device|phone|tablet|computer)\b/i.test(semanticText) && !/\b\d+(?:\.\d+)?\s*(?:V|volts?|A|amperes?|W|watts?)\b/i.test(semanticText)) {
    add("unknown", "The shopper's device capability or exact compatibility is not established", { key: "compatibility_context", operator: "exists", evidenceRequired: ["Supplied exact external device model and relevant capability or an authoritative matching compatibility statement"] });
    ambiguities.push("Provide the external device model and relevant port/power capability; a matching connector alone does not establish compatibility.");
  }
  if (/\b(?:exact|amount|how much)\b.{0,100}\b(?:save|savings|electricity bill|profit|margin|revenue|conversion)\b|\b(?:electricity bill|next (?:electricity )?bill)\b/i.test(text)) { intent = "unsupported"; add("unknown", "External usage, tariff or behavioral outcome evidence is required", { key: "external_calculation", operator: "exists" }); ambiguities.push("An exact personal or commercial outcome cannot be established from public product pages without authorized usage, tariff, baseline and comparison evidence."); }
  if (/\b(?:prices?|costs?|cheaper|cheapest)\b/i.test(text) && !requirements.some(r => r.kind === "price") && intent !== "campaign") add("information", "price", { key: "price", operator: "exists" });
  if (intent !== "compare" || identity.variantProduct) for (const anchor of identity.anchors) add("attribute", anchor, { key: "product_query", operator: "contains" });
  for (const selected of identity.options) {
    const namedSize = /^(?:XXS|XS|S|M|L|XL|XXL|small|medium|large)$/i.test(selected.option);
    add("attribute", selected.option, { key: namedSize ? "size" : "selected_option", operator: "is", ...(intent === "compare" ? {scope:{product:selected.product,variant:selected.option}} : {}) });
  }
  const literalOption = text.match(/\bin\s+(?:the\s+)?[“"]?([A-Z][A-Za-z-]{1,30}|small|medium|large)[”"]?(?=\s+(?:and|under|below|available|size|that|for|today)|[?.;,]|$)/);
  if (intent === "find" && literalOption && !/^(?:stock|mobile|desktop|USD|INR|EUR|GBP|public|store|collection|size)$/i.test(literalOption[1]) && !requirements.some(r => r.key === "size" && normalized(String(r.value)) === normalized(literalOption[1]))) add("attribute", literalOption[1], { key: "selected_option", operator: "is" });
  if (/\b(?:use|apply|exercise|operate|test|find)\b.{0,90}\b(?:filter|controls?)\b|\b(?:availability|available|in[ -]stock)\s+filter\b/i.test(semanticText)) add("navigation", /\b(?:availability|available|in[ -]stock)\b/i.test(semanticText) ? "availability" : /\b(?:colour|color)\b/i.test(semanticText) ? "colour" : "requested filter", { key: "filter", operator: "exists", evidenceRequired: ["Visible native control", "Recorded successful interaction", "Observed selected state"] });
  if (/\b(?:sort|sorted|sorting|lowest|highest|ascending|descending|cheapest|most expensive)\b/i.test(text) && /\b(?:price|cost|cheapest|most expensive)\b/i.test(text)) add("navigation", /highest|descending|high to low|most expensive/i.test(text) ? "price_descending" : "price_ascending", { key: "sort", operator: "exists" });
  if (/\b(?:agrees?|agreement|consistent|consistently|contradict|conflict|resolve)\b|\b(?:check|both)\b.{0,45}\b(?:published|statements|limits)\b/i.test(text) || crossSourceRequested(text)) {
    const predicate=requirements.find(r=>["wavelength","oven_temperature","temperature","sample_rate","frequency"].includes(r.key||""))?.key || (/\bprices?\b/i.test(semanticText)?"price":/\b(?:stock|availability)\b/i.test(semanticText)?"availability":/waterproof/i.test(semanticText)?"waterproof":/dishwasher/i.test(semanticText)?"dishwasher":"product statements");
    add("information",predicate,{key:"consistency",operator:"exists",...(crossSourceRequested(text)?{sourceScope:"cross_source" as const}:{})});
  }
  if (/\bdishwasher\b/i.test(semanticText) && !requirements.some(r => ["care", "dishwasher"].includes(r.key || ""))) add("information", "dishwasher", { key: "dishwasher", operator: "exists" });
  if (/\bpockets?\b/i.test(semanticText)) { const excluded = /\b(?:no|not|without|excluding|avoid)\s+pockets?\b/i.test(semanticText); add(excluded ? "exclusion" : intent === "find" ? "attribute" : "information", "pockets", { key: "pockets", operator: excluded ? "not" : intent === "find" ? "contains" : "exists" }); }
  if (/\bmicrowave\b/i.test(semanticText) && !requirements.some(r => ["care", "microwave"].includes(r.key || ""))) add("information", "microwave", { key: "microwave", operator: "exists" });
  const use = text.match(/\b(?:suitable|good|ideal|intended|designed)\s+for\s+([^?.;,:]+)|\bfor\s+(travel|hiking|running|camping|outdoor use|hot drinks|daily use|work|reading)\b/i) || (["find", "assess"].includes(intent) ? text.match(/\bfor\s+((?!less\b|under\b|below\b|at\b|no\b|more\b|only\b|exactly\b|(?:GBP|USD|EUR|INR)\b|[₹£€$\d])[^?.;,:]+)/i) : null);
  if (use) {
    const value = (use[1] || use[2]).split(/\s+(?:that|which|and|under|below|with)\b/i)[0].trim();
    if (value && !/\d/.test(value) && !/^(?:both\s+)?(?:dishwasher|microwave)\b|^(?:the\s+)?(?:decision|delivery|shipping|search|inspection|comparison|finding|customer|merchant|current evidence)\b|^[“"]|^my\b/i.test(value)) add("use", value, { key: "intended_use", operator: "contains" });
  }
  if (/\b(?:return(?:s|ed|ing|able)?|refund(?:s|ed|able)?)\b/i.test(semanticText)) add("information", "returns", { key: "returns", operator: "exists" });
  if (/\b(?:shipping|dispatch)\b/i.test(semanticText) || /\bdelivery\b/i.test(semanticText) && (!/\b(?:return(?:s|ed|ing|able)?|refund(?:s|ed|able)?)\b/i.test(semanticText) || /\bdelivery (?:fee|charge|cost|time|window|conditions)|when (?:will|does).{0,25}delivery\b/i.test(semanticText))) add("information", "shipping", { key: "shipping", operator: "exists" });
  if (/\b(?:warranty|guarantee)\b/i.test(semanticText)) add("information", /\b(?:duration|how long|years?|months?)\b/i.test(semanticText) ? "warranty duration" : "warranty", { key: /\b(?:duration|how long|years?|months?)\b/i.test(semanticText) ? "warranty_duration" : "warranty", operator: "exists" });
  if (/\b(?:material|fabric|composition|made (?:of|from))\b/i.test(semanticText) && !requirements.some(r => r.key === "material")) add("information", "material", { key: "material", operator: "exists" });
  if (/\b(?:care|clean(?:ing)?|wash(?:ing)?)\b/i.test(semanticText) && !requirements.some(r => ["care", "machine_wash", "dishwasher", "microwave", "shrinkage"].includes(r.key || ""))) add("information", "care", { key: "care", operator: "exists" });
  if (["compare", "information"].includes(intent) && /\b(?:power connection|power input|connection type)\b/i.test(semanticText)) add("information", "power connection", {key:"connector",operator:"exists"});
  if (intent === "compare") for (const key of ["diameter", "width", "depth", "height", "length", "capacity", "battery_life", "sample_rate"]) {
    const wording = key.replace(/_/g, "[ -]"); if (new RegExp(`\\b${wording}\\b`, "i").test(semanticText) && !requirements.some(r => r.key === key)) add("information", key.replace(/_/g, " "), {key,operator:"exists"});
  }
  if (intent === "compare") {
    add("comparison", identity.variantTargets.length >= 2 ? identity.variantTargets : identity.comparisonTargets.length >= 2 ? identity.comparisonTargets : "relevant product differences", { operator: "compare", key: identity.variantTargets.length >= 2 ? "variant_comparison" : "comparison", ...(identity.variantProduct ? { scope: { product: identity.variantProduct } } : {}) });
    if (identity.variantProduct) for (const variant of identity.variantTargets) {
      const escaped = escapeRegExp(variant);
      if (new RegExp(`\\b(?:can|could|may)\\s+(?:i|a shopper|someone)\\s+(?:buy|purchase)\\s+(?:the\\s+)?${escaped}\\b`, "i").test(text)) add("availability", true, { key: "availability", operator: "is", scope: { product: identity.variantProduct, variant } });
    }
    for (const product of identity.comparisonTargets) {
      if (identity.options.some(selected => selected.product === product)) continue;
      const option = text.match(new RegExp(`${escapeRegExp(product)}[”"]?\\s+in\\s+(?:size\\s+)?(XXS|XS|S|M|L|XL|XXL|small|medium|large)\\b`, "i"));
      if (option) add("attribute", option[1], { key: "size", operator: "is", scope: { product } });
    }
  }
  if (intent === "campaign") {
    const promise = text.match(/\b(?:promises?|advertises?|claims?)\s+["“]?([^"”?.]+)["”]?/i) || text.match(/\badvertised\s+["“]?(.+?)["”]?\s+promise\b/i);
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
  for (const exclusion of semanticText.matchAll(/\b(?:excluding|exclude|avoid)\s+([\p{L}-]+(?:\s+[\p{L}-]+)?)(?=[,.?!;]|$)/gu)) {
    const value = exclusion[1].trim(); if (![...materials, ...colours].some(term => normalized(term) === normalized(value))) add("exclusion", value, {key:"category",operator:"not"});
  }
  if (intent !== "unsupported" && ["assess", "information"].includes(intent) && requirements.every(r => ["product_query", "selected_option", "size", "category"].includes(r.key || ""))) {
    add("unknown", semanticText.trim() || originalText, { key: "unresolved_assessment", operator: "exists", evidenceRequired: ["A structured observable predicate answering the substantive question, beyond locating the product"] });
    ambiguities.push("The product can be identified, but the requested assessment predicate is unresolved.");
  }
  const quantified = text.match(/\b(?:all|every|each)\s+(?!day\b)([^.;!?]+)/i), bothSubjects = /\bboth\s+(?:(?:the|listed|selected|named)\s+)*(?:products|items|pieces|options|variants|colours|colors|sizes)\b/i.test(text) || !crossSourceRequested(text) && /\bboth\b[^.;!?]{0,65}\b(?:products|items|pieces|options|variants|colours|colors|sizes)\b/i.test(text);
  const universal = Boolean(quantified && !/^(?:(?:the|published|relevant|listed|product|equipment)\s+)*(?:sources?|statements?|limits?|policies?|conditions?|requirements?|questions?|pages?|notes|catalogues?|specifications?)\b/i.test(quantified[1]) || bothSubjects);
  if (universal) for (const requirement of requirements) {
    if (["availability", "price", "fit", "attribute", "exclusion", "information"].includes(requirement.kind) && !["product_query", "selected_option", "size"].includes(requirement.key || ""))  { requirement.quantifier = "all"; if (identity.anchors.length === 1 && /\b(?:options?|variants?|colours?|colors?|sizes?)\s+(?:of|for)\b/i.test(text)) requirement.scope = {...requirement.scope,product:identity.anchors[0]}; }
  }
  // A recognisable shopping predicate is not permission to drop another explicit required clause.
  const requiredClauses = [...semanticText.matchAll(/\bwith\s+([^.;!?]+)/gi), ...semanticText.matchAll(/\b(?:without|not|excluding|avoid|don['’]t want)\s+([^.;!?,]+)/gi)];
  if (intent === "find") for (const clause of requiredClauses) {
    const predicate = clause[1].split(/\b(?:under|below|costing|priced|for less than)\b/i)[0].trim();
    if (/^(?:stated|published|provided|known|supplied|specified|observed|visible)\b/i.test(predicate) || /^(?:more than|over|less than|under)\s*(?:[₹£€$]|[A-Z]{3}\s*)?\d/i.test(predicate) && requirements.some(r => r.kind === "price") || /^(?:want|need) to (?:supply|provide|buy) (?:a )?separate (?:power )?adapter/i.test(predicate) && requirements.some(r => r.key === "adapter")) continue;
    const covered = normalized(requirements.map(r => `${r.key || ""} ${Array.isArray(r.value) ? r.value.join(" ") : r.value} ${r.unit || ""} ${r.currency || ""} ${r.scope?.component || ""}`).join(" ")).replace(/[_-]/g, " ").replace(/\bcells\b/g, "cell");
    const wording = normalized(predicate).replace(/[_-]/g, " ").replace(/\bzip(?:ped|pers?)\b/g, "zip").replace(/\b(buckle|snap|button|drawstring)s\b/g, "$1").replace(/\bfolding\b/g, "foldable").replace(/\b(cells|hours|minutes|seconds)\b/g, word => ({cells:"cell",hours:"h",minutes:"min",seconds:"s"})[word] || word).replace(/\b(?:machine washable|machine washing)\b/g, "machine wash");
    const structural = new Set(["a", "an", "the", "and", "or", "that", "which", "it", "is", "are", "be", "can", "of", "to", "at", "least", "most", "no", "more", "than", "under", "below", "reaches", "reach", "extends", "length", "maximum", "minimum", "in", "only", "both", "all", "standard", "stated", "visible", "explicit", "published", "displayed", "shown", "stock", "available", "currently", "priced", "costing", "for", "price", "battery", "life", "greater", "buy", "purchase"]);
    const unresolved = wording.match(/[\p{L}]+/gu)?.filter(word => !structural.has(word) && !new RegExp(`\\b${escapeRegExp(word)}\\b`, "i").test(covered)) || [];
    if (unresolved.length) { add("unknown", predicate, { key: "unresolved_requirement", operator: "exists", evidenceRequired: ["Clarification or a validated structured interpretation of this exact required clause"] }); ambiguities.push(`The required clause “${predicate}” has not been fully mapped; it remains a hard unresolved condition.`); }
  }
  return finalizeObjective(originalText, intent, requirements, ambiguities);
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

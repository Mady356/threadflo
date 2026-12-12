import type { CandidateEvaluation, EvidenceRecord, Finding, FindingCategory, GeneralObjective, InvestigationOutcome, JourneyStep, KnowledgeGraph, ObjectiveEvaluation, ProductObservation, Requirement, RequirementCheck, VariantObservation } from "./types";
import { escapeRegExp, moneyMinor, normalized } from "./objectives";

const unique = (values: string[]) => [...new Set(values)];
const qualifiedUniversal=(text:string)=>/\b(?:not (?:all|every|both)|except|unless|excluding|other than|only some|some but not all|some (?:options?|variants?|sizes?|finishes)|certain (?:options?|variants?))\b/i.test(text);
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
    const field = fieldKey(e.field || ""), price = scopedPrice(variant, knowledge, product), availability = scopedAvailability(variant, knowledge);
    if (field === "currency" && typeof e.value === "string" && price) return e.value !== price.currency;
    if (field === "price" && typeof e.value === "number" && price) return Boolean(e.unit && (e.unit !== price.currency || moneyMinor(String(e.value)) !== price.amountMinor));
    if (field === "priceminor" && typeof e.value === "number" && price) return Boolean(e.unit && (e.unit !== price.currency || e.value !== price.amountMinor));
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
const categoryAliases: Record<string, string[]> = { cap: ["cap", "hat", "headwear"], eyewear: ["eyewear", "sunglasses", "glasses", "frame", "spectacles"], "t-shirt": ["t-shirt", "t shirt", "tee"], top: ["top", "blouse"], trousers: ["trousers", "pants"], bag: ["bag", "tote", "crossbody", "carryall", "handbag", "satchel", "purse"], cookware: ["cookware", "pan", "saucepan", "casserole", "roaster", "steamer", "skillet", "frying pan"], footwear: ["shoe", "footwear", "trainer"], mug: ["mug", "cup"], lamp: ["lamp", "lighting"], vase: ["vase", "planter"], plate: ["plate", "dinnerware"], chair: ["chair", "seating"], shelf: ["shelf", "shelving"], shirt: ["shirt", "overshirt"], dress: ["dress"], jacket: ["jacket", "coat"], scarf: ["scarf"], bottle: ["bottle", "flask"], blanket: ["blanket", "throw"], cushion: ["cushion", "pillow"] };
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
    care: ["care", "care instructions", "cleaning", "washing"], machine_wash: ["care", "care instructions", "washing", "machine wash"], foldability: ["foldability", "packability", "folding", "foldable"], carry_style: ["carry style", "carrying style", "style"], dishwasher: ["dishwasher", "dishwasher safe", "dishwasher suitability"], microwave: ["microwave", "microwave safe", "microwave suitability"],
    waterproof: ["waterproof", "weather protection", "weather resistance"], pockets: ["pockets", "pocket", "pocket detail", "pocket information"],
    width: ["width", "overall width", "wide"], depth: ["depth", "overall depth", "deep"], height: ["height", "overall height", "tall"], length: ["length", "overall length", "long"], capacity: ["capacity", "volume", "holding capacity"], strap_length: ["strap length", "strap range", "adjustable strap length"],
    connector: ["connector", "input", "power connection", "connection", "charging port"], light_colour: ["light colour", "light color", "light temperature", "colour temperature", "color temperature"],
    ip_rating: ["ip rating", "ingress protection", "water resistance rating"], installation: ["installation", "installation restrictions", "use"], adapter: ["adapter", "power adapter"], plug: ["plug", "power plug"], bulb: ["bulb", "included bulb"], warranty_duration: ["warranty duration", "warranty period", "warranty"], connectivity: ["connectivity", "connection", "wireless", "wired"],
  };
  const names = (own(aliases, key) || [key]).map(fieldKey);
  const result = [...Object.entries(variant.options), ...Object.entries(variant.attributes)].filter(([name]) => names.includes(fieldKey(name))).map(([, value]) => String(value)).join("; ");
  if(result)return result;
  if(key==="shape")return [...Object.entries(variant.options),...Object.entries(variant.attributes)].filter(([name])=>contains(name,"shape")).map(([,value])=>value).join("; ");
  if(key==="connector")return Object.entries(variant.attributes).filter(([name,value])=>/^(?:plug|plug type|mains plug|power plug)$/i.test(name)&&booleanFact(value)===undefined).map(([,value])=>value).join("; ");
  return key === "colour" ? variant.label : "";
}
function cleanOption(value: string) { return value.split(/\s+[—–|]\s+(?=[₹$€£]|(?:INR|USD|EUR|GBP)\b|(?:available|sold out|out of stock)\b)/i)[0].replace(/^(?:size|choice|variant|colour|color|finish)\s*:\s*/i, "").trim(); }
function scopedTokens(variant: VariantObservation) { return unique([...Object.values(variant.options), variant.label].flatMap(value => { const text=cleanOption(String(value));return [text,...text.split(/\s*[/|,;]\s*/),text.split(/\s*[—–:]\s*/)[0]]; }).map(normalized)); }
function booleanFact(value: string): boolean | undefined {
  const text = normalized(value).replace(/[.!]$/, "");
  if (/^(?:yes|true|safe|suitable|allowed|included|present)$/.test(text)) return true;
  if (/^(?:no|false|not safe|unsafe|unsuitable|not suitable|not included|absent|none)$/.test(text) || /^(?:sold|purchased|available) separately\b|^not (?:supplied|provided|included)\b/.test(text)) return false;
  return undefined;
}
function variantVisibleText(product: ProductObservation, variant: VariantObservation) {
  return unique([variant.attributes.description || (product.variants.length === 1 ? product.description : ""), variant.attributes.visible_facts || ""].filter(Boolean)).join("\n").split(/\n|;|\.(?!\d)/).filter(clause=>!qualifiedUniversal(clause)).join("\n");
}
function displayEvidence(variant: VariantObservation, knowledge: KnowledgeGraph, product?: ProductObservation) {
  return evidenceFor(variant.evidenceIds, knowledge).filter(source => source.kind === "browser_display" && (!source.variantId || source.variantId === variant.id) && (!product || (!source.productId || source.productId === product.id) && (source.productId === product.id && source.variantId === variant.id || canonical(source.url) === canonical(product.url))));
}
function publicDocumentKey(url:string) {try {const parsed=new URL(url);return parsed.origin+parsed.pathname.replace(/\/$/,"");}catch{return canonical(url);}}
function evidenceDocumentKey(id:string,knowledge:KnowledgeGraph) {const source=knowledge.evidence.find(row=>row.id===id);return source?.productId?`product:${source.productId}`:source?publicDocumentKey(source.url):"";}
type PublicStatement = { text: string; evidenceIds: string[]; url: string; label?: string; card?: boolean };
/** Additional public statements need an explicit product link/name and an exact option, or a product-wide claim. */
function additionalPublicStatements(product: ProductObservation, variant: VariantObservation, knowledge: KnowledgeGraph): PublicStatement[] {
  const productPages=knowledge.pages.filter(page=>canonical(page.url)===canonical(product.url));
  const offeredCounts=productPages.map(page=>{
    const axes=new Map<string,number>();
    for(const control of page.controls) {
      const axis=control.fieldName||control.group||control.name;
      if(/^(?:quantity|qty)$/i.test(axis))continue;
      if(control.options)axes.set(axis,control.options.filter(option=>option.value||!option.disabled).length);
      else if(control.role==="radio"&&(control.fieldName||control.group))axes.set(axis,(axes.get(axis)||0)+1);
    }
    return axes.size?[...axes.values()].reduce((total,count)=>Math.min(1000000,total*Math.max(1,count)),1):undefined;
  }).filter((count):count is number=>count!==undefined);
  const knownTwo=offeredCounts.length>0&&offeredCounts.every(count=>count===2)&&product.variants.length<=2;
  const hasNamedOptions=Object.keys(variant.options).length>0;
  const singleOption=offeredCounts.length>0&&offeredCounts.every(count=>count===1)||!hasNamedOptions&&product.variants.length===1;
  const fullIdentity=(candidate:VariantObservation,text:string)=>{
    const axes=Object.values(candidate.options).map(value=>words(cleanOption(value))).filter(value=>value&&value!=="default");
    return axes.length>0&&axes.every(value=>contains(text,value));
  };
  const selectedTerms=Object.values(variant.options).map(value=>words(cleanOption(value).split(/\s*[—–:]\s*/)[0]));
  const alternatives=productPages.flatMap(page=>page.controls.flatMap(control=>control.options?control.options.map(option=>option.label):control.role==="radio"?[control.name]:[])).map(label=>words(cleanOption(label).split(/\s*[—–:]\s*/)[0])).filter(label=>label&&!selectedTerms.some(selected=>selected===label));
  const optionNamed=(text:string)=>fullIdentity(variant,text)&&!product.variants.some(other=>other.id!==variant.id&&fullIdentity(other,text))&&!alternatives.some(label=>contains(text,label));
  const productWide=(text:string)=>!qualifiedUniversal(text)&&(/\b(?:all|every)\b.{0,45}\b(?:options?|variants?|sizes?|finishes|mounting)\b/i.test(text)||knownTwo&&/\bboth\b.{0,45}\b(?:options?|variants?|sizes?|finishes|mounting)\b/i.test(text));
  const scopedText=(text:string,linked=false)=>linked?(singleOption||optionNamed(text)||productWide(text)?text:""):text.split(/\n|;|[.!?](?!\d)/).filter(clause=>contains(clause,product.name)&&(singleOption||optionNamed(clause)||productWide(clause))).join("\n");
  const rows:PublicStatement[]=[];
  for(const page of knowledge.pages) {
    if(page.kind==="product"||publicDocumentKey(page.url)===publicDocumentKey(product.url))continue;
    const refs=evidenceFor(page.evidenceIds,knowledge).filter(source=>source.kind==="browser_display").map(source=>source.id);if(!refs.length)continue;
    for(const link of page.links.filter(link=>canonical(link.url)===canonical(product.url)&&link.context)) {
      const text=scopedText(link.context!,true);
      if(!text)continue;
      if(knowledge.products.some(other=>other.id!==product.id&&contains(text,other.name)))continue;
      rows.push({text,evidenceIds:refs,url:page.url,label:page.title,card:true});
    }
    if(!contains(page.text,product.name)||knowledge.products.some(other=>other.id!==product.id&&contains(page.text,other.name)))continue;
    const text=scopedText(page.text);if(!text)continue;
    rows.push({text,evidenceIds:refs,url:page.url,label:page.title});
  }
  return [...new Map(rows.map(row=>[row.url+"|"+row.text,row])).values()];
}
function publicCommercialFacts(product:ProductObservation,variant:VariantObservation,knowledge:KnowledgeGraph,field:"price"|"availability") {
  const local=displayEvidence(variant,knowledge,product).map(source=>source.id);
  const statements:PublicStatement[]=[{text:field==="price"?visiblePriceText(variant)||"":variant.attributes.availability||variant.attributes.stock||"",evidenceIds:local,url:product.url},...additionalPublicStatements(product,variant,knowledge)];
  const values:Array<{value:string;text:string;evidenceIds:string[];url:string}>=[];
  if(field==="price"&&variant.price&&local.some(id=>variant.price!.evidenceIds.includes(id)))values.push({value:`${variant.price.currency}:${variant.price.amountMinor}`,text:`${variant.price.amountMinor} ${variant.price.currency} minor units`,evidenceIds:local,url:product.url});
  for(const row of statements) {
    if(field==="price"&&canonical(row.url)===canonical(product.url)) {
      const literal=explicitMoneyLiteral(row.text.trim()),currency=literal?.currency||currencyBinding(knowledge);
      if(literal&&currency)values.push({...row,value:`${currency}:${literal.amountMinor}`});continue;
    }
    const observed:Array<{value:string;text:string;evidenceIds:string[];url:string}>=[];
    for(const line of row.text.split(/\n/)) {
      if(qualifiedUniversal(line))continue;
      if(field==="availability") {
        const negative=/\b(?:sold[ -]out|out of stock|unavailable (?:to purchase|for purchase|to order))\b/i.test(line),positive=/\b(?:in stock|available (?:to purchase|for purchase|to order))\b/i.test(line);
        if(negative)values.push({...row,text:line,value:"sold_out"});if(positive)values.push({...row,text:line,value:"available"});continue;
      }
      if(/\b(?:shipping|delivery|orders? over|discount code|bundle|formerly|previous|compare at|starting|as low as|prices? from|from (?:GBP|USD|EUR|INR|£|€|₹|\$))\b/i.test(line))continue;
      if(!/\bprice\b/i.test(line)&&!contains(line,product.name)&&!(row.card&&/^\s*(?:₹|Rs\.?|INR|USD|EUR|GBP|£|€|\$)\s*\d/i.test(line)))continue;
      if(!/\bprice\b/i.test(line)&&/\b(?:return|refund|postage|fee|charge|repair|replacement|tax|deposit)\b/i.test(line))continue;
      for(const match of line.matchAll(/(₹|Rs\.?|INR|USD|EUR|GBP|£|€|\$)\s*(\d(?:[\d,.]*\d)?)\s*(USD|INR|EUR|GBP)?/gi)) {
        const literal=explicitMoneyLiteral(match[0].trim()),currency=literal?.currency||currencyBinding(knowledge);
        if(literal&&currency)observed.push({...row,text:line,value:`${currency}:${literal.amountMinor}`});
      }
    }
    // Multiple price amounts inside one card/quote have unresolved price roles (sale, prior, tax or per-unit).
    if(field==="price"&&new Set(observed.map(item=>item.value)).size===1)values.push(...observed);
  }
  return values;
}
function visiblePriceText(variant: VariantObservation) {
  const entry = Object.entries(variant.attributes).find(([key]) => ["price", "sellingprice", "selectedprice"].includes(fieldKey(key)));
  return entry && /\d/.test(String(entry[1])) ? String(entry[1]).trim() : undefined;
}
function explicitMoneyLiteral(text:string) {
  const match = text.match(/^(?:price\s*:\s*)?(₹|Rs\.?|INR|USD|EUR|GBP|CAD|AUD|NZD|SGD|HKD|£|€|\$)\s*(\d+(?:[,.]\d+)*)\s*(INR|USD|EUR|GBP|CAD|AUD|NZD|SGD|HKD)?$/i);
  if(!match)return undefined;const amountMinor=moneyMinor(match[2]);if(amountMinor===null)return undefined;
  const prefix=/₹|^(?:Rs\.?|INR)$/i.test(match[1])?"INR":/£|^GBP$/i.test(match[1])?"GBP":/€|^EUR$/i.test(match[1])?"EUR":match[1]==="$"?undefined:match[1].toUpperCase(),suffix=match[3]?.toUpperCase();
  if(prefix&&suffix&&prefix!==suffix||match[1]==="$"&&suffix&&!["USD","CAD","AUD","NZD","SGD","HKD"].includes(suffix))return undefined;
  return {amountMinor,currency:prefix||suffix,literal:text};
}
function displayedPrice(variant: VariantObservation) {
  const text=visiblePriceText(variant);return text?explicitMoneyLiteral(text):undefined;
}

function scopedPrice(variant: VariantObservation, knowledge: KnowledgeGraph, product?: ProductObservation) {
  const sources = displayEvidence(variant, knowledge, product);
  if (variant.price && Number.isSafeInteger(variant.price.amountMinor) && variant.price.amountMinor >= 0 && /^[A-Z]{3}$/.test(variant.price.currency) && sources.some(source => variant.price!.evidenceIds.includes(source.id))) return variant.price;
  const value = displayedPrice(variant), currency = value?.currency || currencyBinding(knowledge);
  return value && currency && sources.length ? { amountMinor: value.amountMinor, currency, evidenceIds: sources.map(source => source.id) } : undefined;
}
function scopedAvailability(variant: VariantObservation, knowledge: KnowledgeGraph): VariantObservation["availability"] {
  const field = Object.entries(variant.attributes).find(([key]) => ["availability", "stock", "stockstatus", "stockavailability", "availableforpurchase"].includes(fieldKey(key)));
  if(field&&qualifiedUniversal(String(field[1])))return "unknown";
  if (field) { const value = normalized(String(field[1])).replace(/[.!]$/,""), boolean = booleanFact(value); if (boolean !== undefined) return boolean ? "available" : "sold_out"; if (/^(?:available|in stock|available to order|available to purchase)$/.test(value)) return "available"; if (/^(?:unavailable|sold out|out of stock)$/.test(value)) return "sold_out"; }
  const text = evidenceFor(variant.evidenceIds, knowledge).filter(source => source.kind === "browser_display").map(source => source.text).join("\n");
  const positive = /\b(?:in stock|available (?:to order|to purchase|for purchase|for sale)|stock\s*:\s*available)\b/i.test(text), negative = /\b(?:sold[ -]out|out of stock|unavailable (?:to order|for purchase|for sale)|stock\s*:\s*unavailable)\b/i.test(text);
  return variant.availability === "available" && positive ? "available" : variant.availability === "sold_out" && negative ? "sold_out" : "unknown";
}
type ScopedMeasure = { min: string; max: string; unit: string };
function selectedSizeMatches(key: string, variant: VariantObservation) {
  const match = key.match(/^(?:size\s+)?(extra extra small|extra small|extra extra large|extra large|small|medium|large|xxxs|xxs|xs|s|m|l|xl|xxl|xxxl|\d{1,3})\s+(?:(?:garment|product|body)\s+)?(?:chest|bust|waist|hip|width|height|length|depth|head|hand|palm|wrist|ankle|foot|neck|finger|circumference)\b/i);
  if (!match) return true;
  const names: Record<string, string> = { xxs: "extra extra small", xs: "extra small", s: "small", m: "medium", l: "large", xl: "extra large", xxl: "extra extra large" };
  const canonicalSize = (value: string) => own(names, normalized(value)) || normalized(value);
  return scopedTokens(variant).some(token => canonicalSize(token) === canonicalSize(match[1]));
}
function measureLiteral(value: string, key = ""): ScopedMeasure | undefined {
  const match = value.trim().replace(/^(?:adjustable\s+)?(?:from\s+)?/i, "").match(/^(\d+(?:\.\d+)?)\s*(?:(?:[–-]|to)\s*(\d+(?:\.\d+)?))?\s*(cm|mm|met(?:er|re)s?|m|inches?|inch|in|millilit(?:er|re)s?|ml|lit(?:er|re)s?|l)?\s*$/i);
  const rawUnit = match?.[3] || key.match(/\b(cm|mm|ml|inches|inch|in)\b/i)?.[1];
  if (!match || !rawUnit) return undefined;
  return { min: match[1], max: match[2] || match[1], unit: /^(?:lit|l$)/i.test(rawUnit) ? "l" : /^(?:milli|ml$)/i.test(rawUnit) ? "ml" : /^(?:inch|in$)/i.test(rawUnit) ? "in" : /^(?:meter|metre|m$)/i.test(rawUnit) ? "m" : rawUnit.toLowerCase() };
}
function scopedMeasure(product: ProductObservation, variant: VariantObservation, key: string, knowledge: KnowledgeGraph): ScopedMeasure | undefined {
  const value = variantAttribute(product, variant, key), match = measureLiteral(value);
  if (match) return match;
  const measurement = variant.measurements?.find(item => fieldKey(item.kind) === fieldKey(key) && selectedSizeMatches(item.kind.replace(/_/g, " "), variant) && displayEvidence(variant, knowledge, product).some(source => item.evidenceIds.includes(source.id)));
  if (measurement) return { min: String(measurement.min), max: String(measurement.max), unit: measurement.unit };
  return undefined;
}
function exactMeasure(value: string | number, unit: string): { numerator: bigint; denominator: bigint; dimension: string } | undefined {
  const factors: Record<string, [number, string]> = { nm: [1, "length"], um: [1000, "length"], mm: [1000000, "length"], cm: [10000000, "length"], m: [1000000000, "length"], in: [25400000, "length"], percent: [1,"percentage"], ml: [1000, "volume"], l: [1000000, "volume"], s: [1000,"time"], min: [60000,"time"], h: [3600000,"time"], hz: [1,"frequency"], khz: [1000,"frequency"], mhz: [1000000,"frequency"], c: [1,"temperature-c"], f: [1,"temperature-f"], count: [1,"count"], g: [1000000000,"mass"], kg: [1000000000000,"mass"], lb:[453592370000,"mass"],oz:[28349523125,"mass"] };
  const factor = own(factors, unit), text = String(value), parts = text.match(/^(-?\d+)(?:\.(\d{1,6}))?$/); if (!factor || !parts || text.startsWith("-") && !factor[1].startsWith("temperature")) return undefined;
  const fraction = parts[2] || ""; return { numerator: BigInt(parts[1] + fraction) * BigInt(factor[0]), denominator: 10n ** BigInt(fraction.length), dimension: factor[1] };
}
function compareMeasure(left: string, leftUnit: string, right: string | number, rightUnit: string): number | undefined {
  const a = exactMeasure(left, leftUnit), b = exactMeasure(right, rightUnit); if (!a || !b || a.dimension !== b.dimension) return undefined;
  const difference = a.numerator * b.denominator - b.numerator * a.denominator; return difference < 0n ? -1 : difference > 0n ? 1 : 0;
}

type NumericAssertion = { min: string; max: string; unit: string; role: "is" | "limit" | "range" | "not"; source: string; text: string; evidenceIds: string[] };
function numericUnit(raw: string) {
  const value = raw.trim() === "%" ? "percent" : normalized(raw).replace(/°\s*/g, "").replace(/^[µμ]m$/, "um");
  const aliases: Record<string,string> = { nanometer:"nm",nanometers:"nm",nanometre:"nm",nanometres:"nm",millimeter:"mm",millimeters:"mm",millimetre:"mm",millimetres:"mm",centimeter:"cm",centimeters:"cm",centimetre:"cm",centimetres:"cm",meter:"m",meters:"m",metre:"m",metres:"m",inch:"in",inches:"in",litre:"l",litres:"l",liter:"l",liters:"l",millilitre:"ml",millilitres:"ml",milliliter:"ml",milliliters:"ml",hour:"h",hours:"h",hr:"h",hrs:"h",minute:"min",minutes:"min",mins:"min",second:"s",seconds:"s",sec:"s",secs:"s",celsius:"c",fahrenheit:"f",cell:"count",cells:"count",piece:"count",pieces:"count",unit:"count",units:"count",gram:"g",grams:"g",kilogram:"kg",kilograms:"kg",pound:"lb",pounds:"lb",lbs:"lb",ounce:"oz",ounces:"oz" };
  return own(aliases,value) || value;
}
const numericUnits = "(?:%|percent|nanometres?|nanometers?|nm|[µμu]m|°\\s*[CF]|[CF]|celsius|fahrenheit|[mk]?hz|millimet(?:er|re)s?|centimet(?:er|re)s?|met(?:er|re)s?|mm|cm|m|inches?|inch|in|ml|lit(?:er|re)s?|l|hours?|hrs?|h|minutes?|mins?|min|seconds?|secs?|s|kg|kilograms?|grams?|g|lbs?|pounds?|oz|ounces?|counts?|cells?|pieces?|units?)";
function numericLabels(key: string) {
  const aliases: Record<string,string[]> = { battery_life:["battery life","battery runtime","runtime","battery"], oven_temperature:["oven temperature","oven limit","maximum oven temperature","max oven temperature"], sample_rate:["sample rate","sampling rate","sampling frequency"], cells:["cells","cell count","number of cells"], diameter:["diameter","overall diameter"], capacity:["capacity","volume","holding capacity"], wavelength:["wavelength","rated wavelength","LED wavelength"], shrinkage:["shrinkage","shrinkage percentage","shrink percentage"], strap_length:["strap length","strap range","adjustable strap length"] };
  if (own(aliases,key)) return own(aliases,key)!;
  if (key.endsWith("_circumference")) { const body = key.replace(/_circumference$/,"").replace(/_/g," "); return [`${body} circumference`,`${body} fits`,`${body} fit`,`${body} range`,`${body} size range`]; }
  return [key.replace(/_/g," ")];
}
function numericFieldName(value: string) {
  return words(value.replace(/\([^)]*\)/g," ").replace(/^(?:size\s+)?(?:extra extra small|extra small|extra extra large|extra large|small|medium|large|xxxs|xxs|xs|s|m|l|xl|xxl|xxxl|\d{1,3})\s+(?=(?:garment|product|body|palm|wrist|hand|head|foot|chest|bust|waist|hip|neck|ankle)\b)/i,"").replace(/^(?:garment|product)\s+/i,""));
}
function numericAssertions(product: ProductObservation, variant: VariantObservation, key: string, knowledge: KnowledgeGraph): NumericAssertion[] {
  const sources = displayEvidence(variant,knowledge,product), refs=sources.map(source=>source.id); if(!refs.length)return [];
  const labels=numericLabels(key), expected=labels.map(label=>fieldKey(numericFieldName(label))), found:NumericAssertion[]=[];
  const attributeRows=Object.entries(variant.attributes).map(([name,raw])=>({name,raw,refs,external:false})).concat(additionalPublicStatements(product,variant,knowledge).map(row=>({name:row.label||"public statement",raw:row.text,refs:row.evidenceIds,external:true})));
  for(const {name,raw,refs,external} of attributeRows) {
    if(!selectedSizeMatches(name,variant))continue;
    const named=expected.includes(fieldKey(numericFieldName(name)))||external&&labels.some(label=>contains(name,label)), labelUnit=name.match(new RegExp(`(?<![A-Za-z])(${numericUnits})(?![A-Za-z])`,"i"))?.[1];
    for(const clause of String(raw).split(/[;\n]|\.(?!\d)|\b(?:but|whereas|while)\b/i)) {
      if(qualifiedUniversal(clause))continue;
      const matches=[...clause.matchAll(new RegExp(`(?<![\\w.,])(-?\\d+(?:\\.\\d{1,6})?)\\s*(?:(?:[–-]|to)\\s*(-?\\d+(?:\\.\\d{1,6})?))?\\s*(${numericUnits})(?=$|[\\s.,;)/])`,"gi"))];
      if(!matches.length && named && labelUnit) {
        const value=clause.trim().match(/^(-?\d+(?:\.\d{1,6})?)\s*(?:(?:[–-]|to)\s*(-?\d+(?:\.\d{1,6})?))?$/);
        if(value)found.push({min:value[1],max:value[2]||value[1],unit:numericUnit(labelUnit),role:value[2]?"range":/limit|maximum|max /i.test(name)?"limit":"is",source:name,text:clause.trim(),evidenceIds:refs});
      }
      for(const match of matches) {
        const before=clause.slice(0,match.index), adjacent=labels.some(label=>new RegExp(`\\b${escapeRegExp(label).replace(/ /g,"[ -]")}(?:\\s*(?:is|are|of|at|:|safe|not|no|up to|maximum|minimum|max|min|rated|supports?))*\\s*$`,"i").test(before));
        if(!(named && matches.length===1) && !adjacent)continue;
        if(matches.length>1 && /\b(?:or|and)\b|\//i.test(clause))continue;
        const unit=numericUnit(match[3]); if(!exactMeasure(match[1],unit)||!exactMeasure(match[2]||match[1],unit))continue;
        const negated=/\b(?:not|no|never|without)\s*(?:(?:exactly|equal to)\s*)?$/i.test(before);
        if(negated&&match[2])continue;
        found.push({min:match[1],max:match[2]||match[1],unit,role:negated?"not":match[2]?"range":/limit|maximum|max\b|safe up to|rated up to/i.test(name+" "+clause)?"limit":"is",source:name,text:clause.trim(),evidenceIds:refs});
      }
    }
  }
  for(const measurement of variant.measurements||[]) {
    if(!selectedSizeMatches(measurement.kind.replace(/_/g," "),variant) || !expected.includes(fieldKey(numericFieldName(measurement.kind.replace(/_/g," ")))) || !sources.some(source=>measurement.evidenceIds.includes(source.id)))continue;
    const unit=numericUnit(measurement.unit);if(!exactMeasure(measurement.min,unit)||!exactMeasure(measurement.max,unit))continue;
    found.push({min:String(measurement.min),max:String(measurement.max),unit,role:measurement.min===measurement.max?"is":"range",source:measurement.kind,text:`${measurement.min}–${measurement.max} ${measurement.unit}`,evidenceIds:measurement.evidenceIds});
  }
  return [...new Map(found.map(value=>[JSON.stringify([value.min,value.max,value.unit,value.role,value.source]),value])).values()];
}
function numericDisagreement(values:NumericAssertion[]) {
  for(let a=0;a<values.length;a++)for(let b=a+1;b<values.length;b++) {
    const left=values[a],right=values[b];
    if(left.role==="not"||right.role==="not") {if(left.role!==right.role&&[left.role,right.role].includes("is")&&compareMeasure(left.min,left.unit,right.min,right.unit)===0)return [left,right];continue;}
    if(left.role!==right.role)continue;
    const first=compareMeasure(left.min,left.unit,right.min,right.unit),last=compareMeasure(left.max,left.unit,right.max,right.unit);
    if(first!==undefined && last!==undefined && (first!==0||last!==0))return [left,right];
  }
  return undefined;
}
function numericCheck(r:Requirement,product:ProductObservation,variant:VariantObservation,knowledge:KnowledgeGraph):RequirementCheck {
  const values=numericAssertions(product,variant,r.key||"measurement",knowledge),refs=unique([...variant.evidenceIds,...values.flatMap(value=>value.evidenceIds)]),conflict=numericDisagreement(values);
  if(conflict)return check(r,"conflict",`Conflicting selected-variant ${r.key} values: ${conflict.map(value=>`${value.source}: ${value.text}`).join(" / ")}. Both sources are retained; no value was selected.`,refs);
  const comparable=values.filter(value=>value.role!=="not"&&compareMeasure(value.min,value.unit,Number(r.value),numericUnit(r.unit||""))!==undefined);
  if(!comparable.length&&values.some(value=>value.role==="not"))return check(r,r.operator==="is"&&values.some(value=>value.role==="not"&&compareMeasure(value.min,value.unit,Number(r.value),numericUnit(r.unit||""))===0)?"failed":"unknown","An explicit negative numeric statement does not establish a positive value or bound; no negated number was treated as the measured value.",refs);
  if(!comparable.length || comparable.length!==values.filter(value=>value.role!=="not").length)return check(r,"unknown",values.length ? `Selected-variant ${r.key} values are visible, but compatible unit comparison is unresolved; no favourable value was chosen.` : `An exact comparable selected-variant ${r.key} numeric fact is missing from the inspected evidence; another body subject or field cannot supply it.`,refs);
  const value=comparable[0],minimum=compareMeasure(value.min,value.unit,Number(r.value),numericUnit(r.unit||""))!,maximum=compareMeasure(value.max,value.unit,Number(r.value),numericUnit(r.unit||""))!;
  const passed=r.operator==="exists"|| (r.operator==="gte"?(r.key==="strap_length"?maximum>=0:minimum>=0):r.operator==="lt"?maximum<0:r.operator==="lte"?maximum<=0:r.operator==="is"?minimum===0&&maximum===0:r.operator==="contains"&&typeof r.maxValue==="number"?minimum<=0&&compareMeasure(value.max,value.unit,r.maxValue,numericUnit(r.unit||""))!>=0:r.operator==="between"?minimum>=0&&compareMeasure(value.max,value.unit,Number(r.maxValue),numericUnit(r.unit||""))!<=0:minimum<=0&&maximum>=0);
  return check(r,passed?"satisfied":"failed",`Displayed selected-variant ${r.key}: ${value.text} (${value.source}); requested ${r.operator} ${r.value} ${r.unit}. Only the published field is compared; physical performance is unverified.`,value.evidenceIds);
}

function predicateTerms(value: string) {
  return normalized(value).replace(/\b(?:my|our|your|the|a|an)\s+/g, "").replace(/machine[ _-]washable|machine[ _-]wash/g, "machine wash").replace(/dishwasher[ _-]safe/g, "dishwasher safe").replace(/microwave[ _-]safe/g, "microwave safe").replace(/\b(?:zipped|zipper|zippered|zip-top)\b/g, "zip").replace(/\badjustability\b/g, "adjustable").replace(/_/g, " ").trim();
}
function polarity(text: string, term: string) {
  const positive: string[] = [], negative: string[] = [], target = predicateTerms(term);
  if (!target) return { positive, negative };
  const aliases: Record<string, string> = { "machine wash": "machine[ _-]wash(?:able|ing)?", "zip": "zip(?:per(?:ed)?|ped|[- ]top)?", "adjustable": "adjustab(?:le|ility)|tighten(?:ing)?|cinch(?:able)?", "foldable": "fold(?:able|s|ing|ed)?|packable" };
  const pattern = own(aliases, target) || escapeRegExp(target).replace(/ /g, "[ -]");
  for (const match of text.matchAll(new RegExp(`\\b(?:${pattern})(?:s|es)?\\b`, "gi"))) {
    const start = match.index || 0, before = text.slice(Math.max(0, start - 90), start).split(/[.!?;\n]/).at(-1) || "";
    const quote = text.slice(Math.max(0, start - 45), Math.min(text.length, start + match[0].length + 50)).replace(/\s+/g, " ");
    if (/^[ -]free\b/i.test(text.slice(start + match[0].length)) || /\b(?:not|no|never|non|without|avoid|prohibit)(?:[ -]+(?:(?!only\b|just\b)\w+[ -]+){0,5}|$)$/i.test(before)) negative.push(quote); else positive.push(quote);
  }
  return { positive, negative };
}
function includedItemStatements(description: string, field: string, key: string) {
  const subject = key === "adapter" ? "(?:power[ -])?adapter|power supply" : key === "bulb" ? "(?:light[ -])?bulb" : "(?:mains[ -])?plug";
  const name = `(?:${subject})s?`, facts = field.split(/;\s*/).map(value => {
    const truth = booleanFact(value); return truth === undefined ? value : `${truth ? "" : "not "}included`;
  });
  for (const clause of description.split(/[.!?;\n]|\b(?:but|while|whereas)\b/i)) {
    const item = new RegExp(`\\b${name}\\b`, "i").exec(clause); if (!item) continue;
    const before = clause.slice(0, item.index), after = clause.slice(item.index + item[0].length);
    const absent = /\b(?:(?:no|without)\s+|not\s+(?:supplied|provided)\s+with\s+)(?:(?:an?|the)\s+)?$/i.test(before) || /^\s*(?:(?:is|are)\s+)?(?:not (?:included|supplied|provided)|(?:sold|purchased|available) separately)\b/i.test(after);
    if (absent) { facts.push("not included"); continue; }
    const present = /^\s*(?:(?:is|are)\s+)?(?:included|supplied|provided)\b/i.test(after) || /\b(?:includes?|including|comes? with|supplied with|provided with)\s+(?:(?:an?|the)\s+)?$/i.test(before);
    if (present) facts.push("included");
  }
  return facts.join("\n");
}
function predicateStatements(product: ProductObservation, variant: VariantObservation, key: string, wanted: string) {
  const description = variantVisibleText(product, variant);
  const consistencyKeys: Record<string, string> = { "dishwasher safe": "dishwasher", "microwave safe": "microwave", vegan: "material", adjustable: "adjustability", foldable: "foldability", bathroom: "intended_use", bathrooms: "intended_use" };
  const subjectKey = key === "consistency" ? own(consistencyKeys, predicateTerms(wanted)) || wanted.replace(/ /g, "_") : key;
  const field = variantAttribute(product, variant, subjectKey);
  if (["adapter", "bulb", "plug"].includes(subjectKey) && predicateTerms(wanted) === "included") return includedItemStatements(description, field, subjectKey);
  if (predicateTerms(wanted)==="present") {
    const literal=subjectKey.replace(/_/g," "), truth=booleanFact(field), assertions=polarity(field,literal), result:string[]=[];
    if(truth!==undefined)result.push(`${truth?"":"not "}present`);
    if(assertions.negative.length)result.push("not present");
    if(assertions.positive.length && /\b(?:built[ -]in|included|integrated|present|provided|with)\b/i.test(field))result.push("present");
    return result.join("\n");
  }
  const booleanSubject = ["pockets", "waterproof", "dishwasher", "microwave", "adjustability", "foldability"].includes(subjectKey);
  let body = [description, ...field.split(/;\s*/).map(value => { const truth = booleanSubject ? booleanFact(value) : undefined; return truth === undefined ? value : `${truth ? "" : "not "}${wanted}`; })].filter(Boolean).join("\n");
  if (["care", "machine_wash"].includes(subjectKey) && /machine[ _-]wash/.test(wanted) && /(?:hand[ -]wash|dry[ -]clean)\s+only/i.test(field)) body += "\nnot machine wash";
  if (subjectKey === "material" && /\bvegan\b/i.test(wanted) && /\b(?:leather|wool|silk|cashmere|fur|suede)\b/i.test(field) && !/\b(?:no|not|without|faux|synthetic|imitation)\s+(?:\w+\s+){0,2}(?:leather|wool|silk|cashmere|fur|suede)\b/i.test(field)) body += "\nnot vegan";
  return body;
}
function scopeApplies(r: Requirement, product: ProductObservation, variant: VariantObservation) {
  return (!r.scope?.product || words(product.name) === words(r.scope.product) || contains(product.name, r.scope.product)) && (!r.scope?.variant || scopedTokens(variant).includes(normalized(r.scope.variant)) || words(cleanOption(variant.label)) === words(r.scope.variant));
}
function currencyBinding(knowledge: KnowledgeGraph): string | undefined {
  const text = knowledge.pages.map(page => page.text).join("\n"), codes: string[] = [];
  for (const match of text.matchAll(/\b(?:currency|prices?|amounts?)\s*(?:(?:are|is|shown|displayed|quoted|listed|in|:)\s*)+(USD|CAD|AUD|NZD|SGD|HKD|INR|EUR|GBP)\b/gi)) codes.push(match[1].toUpperCase());
  for (const match of text.matchAll(/\b(USD|CAD|AUD|NZD|SGD|HKD|INR|EUR|GBP)\s*\d[\d,.]*|\b\d[\d,.]*\s*(USD|CAD|AUD|NZD|SGD|HKD|INR|EUR|GBP)\b/gi)) codes.push((match[1] || match[2]).toUpperCase());
  for (const [name, code] of [["US dollars?", "USD"], ["Canadian dollars?", "CAD"], ["Australian dollars?", "AUD"], ["New Zealand dollars?", "NZD"], ["Singapore dollars?", "SGD"]]) if (new RegExp(`\\b(?:currency|prices?|amounts?)\\s*(?:(?:are|is|shown|displayed|quoted|listed|in|:)\\s*)+${name}\\b`, "i").test(text)) codes.push(code);
  return new Set(codes).size === 1 ? codes[0] : undefined;
}
function productCheck(r: Requirement, product: ProductObservation, variant: VariantObservation, knowledge: KnowledgeGraph): RequirementCheck {
  const description = variantVisibleText(product, variant);
  const refs = unique([...product.evidenceIds, ...variant.evidenceIds]);
  if (!scopeApplies(r, product, variant)) return check(r, "not_applicable", "This condition applies to a different explicitly named product or variant; it is not evidence about this candidate.", refs);
  const observed = r.kind === "category" ? evidenceFor(refs, knowledge).filter(e => e.kind === "browser_display" && (!e.productId || e.productId === product.id) && (canonical(e.url) === canonical(product.url) || e.productId === product.id && e.variantId === variant.id)) : displayEvidence(variant, knowledge, product);
  if (!observed.length) return check(r, "unknown", "The displayed product evidence is unavailable or stale.", refs);
  const relevantFields = r.kind === "price" || r.kind === "information" && (r.key === "price" || r.key === "consistency" && r.value === "price") ? ["price", "priceminor", "currency"] : (r.kind === "availability" || r.kind === "information" && r.key === "consistency" && r.value === "availability") ? ["availability", "available", "availabletosell", "stock"] : r.kind === "fit" ? ["headcircumference", "measurement", "dimensions", "chest", "bust", "waist", "hip"] : [];
  const conflicts = observedConflict(product, variant, knowledge).filter(source => relevantFields.includes(fieldKey(source.field || "")));
  if (conflicts.length) return check(r, "conflict", "The displayed exact-variant fact disagrees with a current authorized internal record; both sources are retained.", [...refs, ...conflicts.map(e => e.id)]);
  const wanted = Array.isArray(r.value) ? r.value.join(" ") : String(r.value), value = variantAttribute(product, variant, r.key || "");
  if(value&&qualifiedUniversal(value))return check(r,"unknown",`The published ${r.key||r.kind} wording qualifies its option scope; it does not establish this selected option’s fact.`,refs);
  if (["attribute", "exclusion", "information"].includes(r.kind) && /^(?:unknown|unverified|not (?:specified|provided|published)|unspecified)\b/i.test(value)) return check(r, "unknown", `The selected-variant ${r.key || r.kind} field is explicitly unknown or unverified.`, refs);
  if((r.kind==="price"||r.kind==="availability"||r.kind==="information"&&r.key==="consistency"&&["price","availability"].includes(String(r.value)))) {
    const field=r.kind==="availability"||r.value==="availability"?"availability":"price",facts=publicCommercialFacts(product,variant,knowledge,field),values=unique(facts.map(fact=>fact.value)),citations=unique([...refs,...facts.flatMap(fact=>fact.evidenceIds)]);
    if(values.length>1)return check(r,"conflict",`Conflicting source-bound public ${field} statements: ${facts.map(fact=>`“${fact.text}” (${fact.url})`).join(" / ")}. No source was silently selected.`,citations);
    if(r.key==="consistency"&&values.length) {
      const complete=r.sourceScope!=="cross_source"||new Set(facts.map(fact=>publicDocumentKey(fact.url))).size>=2;
      return check(r,complete?"satisfied":"unknown",complete?`The inspected source-bound ${field} statements agree.`:`A second explicitly bound public ${field} source has not been established; the comparison remains incomplete.`,citations);
    }
  }
  if(["attribute","exclusion"].includes(r.kind)&&r.key==="material"&&r.scope?.component) {
    const component=r.scope.component,material=String(r.value),componentName=words(component),direct=Object.entries(variant.attributes).filter(([key])=>[componentName,`${componentName} material`,`${componentName} composition`,`material of ${componentName}`,`material for ${componentName}`].includes(words(key))).map(([,value])=>value),ending="(?=$|[.,;:\\n]|\\s+(?:with|and|but|for|is|that|which|has|featuring)\\b)",literal=`\\b${escapeRegExp(material).replace(/ /g,"[ -]+")}\\s+${escapeRegExp(component)}\\b${ending}`,pattern=new RegExp(`(?:${literal}|\\b${escapeRegExp(component)}\\s*(?:material|composition|is|:|made (?:of|from))\\s*${escapeRegExp(material)}\\b${ending})`,"i");
    const negation=new RegExp(`\\b(?:no|not|without)\\s+(?:${literal})`,"i"),clauses=description.split(/[.;\n]/).filter(clause=>!qualifiedUniversal(clause)),positive=direct.some(value=>contains(value,material)&&!/^\s*(?:no|not|without)\b/i.test(value))||clauses.some(clause=>pattern.test(clause)&&!negation.test(clause)),negative=direct.some(value=>/^\s*(?:no|not|without)\b/i.test(value)&&contains(value,material))||clauses.some(clause=>negation.test(clause));
    const result=positive&&negative?"conflict":r.kind==="exclusion"?negative?"satisfied":positive?"failed":"unknown":negative?"failed":positive?"satisfied":direct.length?"failed":"unknown";
    return check(r,result,result==="unknown"?`The published selected-option facts did not establish ${material} specifically for the ${component}; another component cannot supply this requirement.`:r.kind==="exclusion"?`The selected ${component} statements ${result==="conflict"?"conflict about":result==="satisfied"?"explicitly exclude":"explicitly contain"} ${material}.`:`The selected ${component} material statements ${result==="conflict"?"conflict":result==="satisfied"?"establish":"do not match"} ${material}.`,refs);
  }
  if(r.kind==="attribute"&&r.key==="media_size") {
    const request=String(r.value).match(/(\d+(?:\.\d+)?)\s*[×x]\s*(\d+(?:\.\d+)?)/i),statements=[...Object.values(variant.options),...Object.entries(variant.attributes).filter(([key])=>/print|media|paper|format|visible_facts/i.test(key)).map(([key,value])=>`${key}: ${value}`)];let known=false,match=false;
    if(request&&r.unit)for(const statement of statements)for(const clause of statement.split(/[;\n]|\.(?!\d)/)) {
      if(!/print|media|paper|format/i.test(clause))continue;
      for(const actual of clause.matchAll(/(\d+(?:\.\d+)?)\s*[×x]\s*(\d+(?:\.\d+)?)\s*(cm|mm|inches|inch|in)\b/gi)) {
        known=true;const a=compareMeasure(actual[1],numericUnit(actual[3]),request[1],r.unit),b=compareMeasure(actual[2],numericUnit(actual[3]),request[2],r.unit);if(a===undefined||b===undefined)continue;
        if(a===0&&b===0||/maximum|max(?:imum)? |up to|supports?|accommodat/i.test(clause)&&a>=0&&b>=0)match=true;
      }
    }
    return check(r,match?"satisfied":known?"failed":"unknown",match?"The selected option explicitly supports the requested media rectangle in comparable units.":known?"The published selected-option media format does not establish the requested rectangle; exterior dimensions cannot substitute.":"An explicit selected-option supported media format was not established; exterior dimensions cannot establish usable media capacity.",refs);
  }
  if (["fit","attribute"].includes(r.kind) && typeof r.value === "number" && r.unit && r.key !== "ease") return numericCheck(r,product,variant,knowledge);
  switch (r.kind) {
    case "category": {
      const names = own(categoryAliases, wanted) || [wanted];
      const declaredCategory = product.category || variantAttribute(product, variant, "category"), actual = `${declaredCategory} ${product.name}`, describes = description.split(/\b(?:for|with|compatible with|to fit)\b/i)[0].slice(0, 80);
      const positive = names.some(name => declaredCategory ? contains(declaredCategory, name) : contains(product.name, name) || /^(?:an?|our|this)\s/i.test(describes) && contains(describes, name));
      const otherCategory = Boolean(declaredCategory) || Object.values(categoryAliases).some(aliases => aliases.some(alias => contains(product.name, alias)));
      return check(r, positive ? "satisfied" : otherCategory ? "failed" : "unknown", positive || otherCategory ? `Observed product category/name: ${actual.trim().slice(0, 220)}.` : "A product-specific category was not established; incidental page words are not a category claim.", refs);
    }
    case "colour": { const colour = Object.entries(variant.options).some(([key]) => /colour|color|shade|finish/i.test(key)) || !/^(?:default|standard|one size)$/i.test(value) ? value : ""; return check(r, colour ? contains(colour.replace(/gray/gi, "grey"), wanted) ? "satisfied" : "failed" : "unknown", colour ? `Selected variant displays ${colour}.` : "The selected variant's colour is not stated.", refs); }
    case "price": {
      const money = scopedPrice(variant, knowledge, product);
      if (!money || !Number.isSafeInteger(money.amountMinor) || money.amountMinor < 0 || !evidenceFor(money.evidenceIds, knowledge).length) { const literal = displayedPrice(variant),raw=visiblePriceText(variant); return check(r, "unknown", literal ? `The selected variant visibly displays ${literal.literal}, but its ISO currency or exact source binding is not established; an amount is visible and must not be relabelled missing.` : raw ? `The selected variant visibly displays ${raw}; its numeric format, precision or exact price scope is unresolved, so no amount is guessed.` : "A current exact selected-variant price amount is not visible.", refs); }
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
        const entries = Object.entries(variant.attributes).filter(([name]) => new RegExp(`\\b${escapeRegExp(key)}\\b`, "i").test(name) && !/width|body|half/i.test(name) && selectedSizeMatches(name, variant));
        const values = entries.flatMap(([name, value]) => { const measure = measureLiteral(value, name + (/measurements?[^.\n]{0,30}(?:in )?cm/i.test(description) ? " cm" : "")); return measure && measure.unit === "cm" && measure.min === measure.max ? [{ ...measure, name }] : []; });
        if (!values.length) return check(r, "unknown", `An exact selected-size garment ${key} circumference in cm is required; another named size, flat width, photos and size labels cannot supply it.`, refs);
        if (new Set(values.map(measure => measure.min)).size > 1) return check(r, "conflict", `The selected size has conflicting published garment ${key} measurements; no ease value was chosen.`, refs);
        const garment = Number(values[0].min), allowance = garment - r.context.referenceValue;
        return check(r, allowance >= Number(r.value) ? "satisfied" : "failed", `Displayed selected-size garment ${key} ${garment} cm minus supplied body ${r.context.referenceValue} cm gives ${allowance} cm ease; required at least ${r.value} cm. Physical comfort remains unverified.`, refs);
      }
      if (["width", "depth", "height", "length", "capacity", "strap_length"].includes(r.key || "")) {
        const measure = scopedMeasure(product, variant, r.key!, knowledge), min = measure && compareMeasure(measure.min, measure.unit, Number(r.value), r.unit || ""), max = measure && compareMeasure(measure.max, measure.unit, Number(r.value), r.unit || "");
        if (!measure || min === undefined || max === undefined) return check(r, "unknown", `The exact selected-variant ${r.key} and a compatible explicit unit were not established.`, refs);
        const passed = r.operator === "exists" || (r.operator === "gte" ? (r.key === "strap_length" ? max >= 0 : min >= 0) : r.operator === "lt" ? max < 0 : r.operator === "lte" ? max <= 0 : r.operator === "is" ? min === 0 && max === 0 : min <= 0 && max >= 0);
        return check(r, passed ? "satisfied" : "failed", `Displayed selected-variant ${r.key}: ${measure.min}${measure.max !== measure.min ? `–${measure.max}` : ""} ${measure.unit}; requested ${r.operator} ${r.value} ${r.unit}. Only published dimensions are compared, not physical suitability.`, refs);
      }
      const measurement = variant.measurements?.find(m => m.unit === r.unit && fieldKey(m.kind) === fieldKey(r.key || "measurement") && selectedSizeMatches(m.kind.replace(/_/g, " "), variant) && displayEvidence(variant, knowledge, product).some(e => m.evidenceIds.includes(e.id)));
      if (!measurement) return check(r, "unknown", `A visible selected-variant ${r.key || "measurement"} in ${r.unit || "the requested unit"} is missing; photographs and “adjustable” do not establish it.`, refs);
      const target = Number(r.value), includes = target >= measurement.min && target <= measurement.max, passed = r.operator === "exists" || includes;
      return check(r, passed ? "satisfied" : "failed", `Displayed range ${measurement.min}–${measurement.max} ${measurement.unit} ${includes ? "includes" : "excludes"} ${target}. This is a displayed claim, not independently verified physical fit.`, measurement.evidenceIds);
    }
    case "exclusion": {
      const text = predicateStatements(product, variant, r.key || "", wanted), assertions = polarity(text, wanted);
      const narrowMaterial = r.key === "material" && Object.entries(variant.attributes).some(([key, part]) => /^(?:outer|shell|lining|fibre|fiber|fabric|trim|upper|sole)\b/i.test(key) && normalized(part) === normalized(variant.attributes.material || variant.attributes.composition || value));
      const wholeDescription = polarity(description, wanted), explicitVeganProduct = wanted === "leather" && polarity(description, "vegan").positive.length;
      if (narrowMaterial && !wholeDescription.negative.length && !explicitVeganProduct) assertions.negative = [];
      if (explicitVeganProduct && !assertions.negative.length) assertions.negative.push("The whole product is explicitly described as vegan.");
      const primary=variant.attributes.material || variant.attributes.composition || "",family=(text:string)=>{
        const clean=normalized(text).replace(/^(?:recycled|pure|solid|100\s*%)\s+/,"");
        const types:Record<string,string>={plastic:"plastic",polypropylene:"plastic",polyethylene:"plastic",polycarbonate:"plastic",abs:"plastic",ceramic:"ceramic",terracotta:"ceramic",porcelain:"ceramic",stoneware:"ceramic",glass:"glass",wood:"wood",bamboo:"wood",oak:"wood",beech:"wood",pine:"wood",metal:"metal",steel:"metal","stainless steel":"metal","cast iron":"metal",aluminium:"metal",aluminum:"metal",copper:"metal",brass:"metal"};
        return own(types,clean);
      };
      if(r.key==="material")for(const [component,part] of Object.entries(variant.attributes))if(/^(?:material|composition|outer|shell|lining|fibre|fiber|fabric|trim|upper|sole|coating|body)\b/i.test(component)) assertions.positive.push(...polarity(part,wanted).positive);
      const sourceFamily=family(primary),excludedFamily=family(wanted),absolute=/\b(?:anywhere|any component|all components|free of|allerg|must avoid|no component)\b/i.test(r.sourceText);
      if(r.key==="material"&&!narrowMaterial&&sourceFamily&&excludedFamily&&sourceFamily===excludedFamily)assertions.positive.push(`The displayed primary material family is ${sourceFamily}.`);
      const components=Object.entries(variant.attributes).some(([key,part])=>/^(?:outer|shell|lining|fibre|fiber|fabric|trim|upper|sole|coating)\b/i.test(key)&&Boolean(part));
      const categorical=r.key==="material"&&!narrowMaterial&&!components&&!absolute&&!/\b(?:coated|coating|composite|blend|mixed|trim|lining)\b/i.test(description)&&sourceFamily&&excludedFamily&&sourceFamily!==excludedFamily&&!/\b(?:with|coated|coating|composite|blend|mixed|unknown|trim|lining)\b/i.test(primary);
      const status = assertions.positive.length && assertions.negative.length ? "conflict" : assertions.negative.length ? "satisfied" : assertions.positive.length ? "failed" : categorical ? "satisfied" : "unknown";
      return check(r, status, categorical&&status==="satisfied"&&!assertions.negative.length ? `The displayed direct primary Material field is ${primary}, a different family from ${wanted}; coatings, trace content and other components remain unverified.` : status === "conflict" ? `Conflicting scoped statements concern the excluded ${wanted}; neither source was discarded.` : status === "satisfied" ? `The selected product/variant explicitly excludes ${wanted}.` : status === "failed" ? `A visible selected product/variant statement positively includes ${wanted}.` : `No explicit whole-product/variant exclusion of ${wanted} was established; a listed fabric fibre or absence of the word is insufficient.`, refs);
    }
    case "attribute": case "use": {
      if (r.key === "product_query") {
        const actual = `${product.name} ${product.category || ""} ${Object.values(variant.options).map(cleanOption).join(" ")} `;
        const tokens = words(wanted).split(" ").filter(token => token && !["a", "an", "the", "some", "available", "product", "products"].includes(token));
        const matches = tokens.every(token => contains(actual, token) || (own(categoryAliases, token) || Object.values(categoryAliases).find(aliases => aliases.includes(token)) || []).some(alias => contains(actual, alias)));
        return check(r, matches ? "satisfied" : "failed", matches ? `The visible product identity and selected options match the requested literal product terms “${wanted}”.` : `The selected product/options do not establish every requested literal term in “${wanted}”.`, refs);
      }
      if (r.key === "selected_option") {
        const matches = scopedTokens(variant).includes(normalized(wanted)) || words(cleanOption(variant.label)) === words(wanted);
        return check(r, matches ? "satisfied" : Object.keys(variant.options).length ? "failed" : "unknown", matches ? `The selected public option explicitly matches “${wanted}”.` : `The requested literal option “${wanted}” was not selected or not stated.`, refs);
      }
      if(r.key==="shape"&&value)return check(r,contains(value,wanted)?"satisfied":"failed",`The selected option explicitly states shape “${value}”; requested “${wanted}”.`,refs);
      if (r.key === "size") {
        const sizes: Record<string, string> = { xs: "extra small", s: "small", m: "medium", l: "large", xl: "extra large", xxl: "extra extra large" }, expected = normalized(wanted), actual = unique([...(value ? value.split(/\s*[/|,;—–:]\s*/).map(normalized) : []),...scopedTokens(variant)].map(token=>token.match(/^(extra extra small|extra small|extra extra large|extra large|small|medium|large|xxxs|xxs|xs|s|m|l|xl|xxl|xxxl)(?=$|[ :—–])/i)?.[1]||token).filter(token=>own(sizes,token)||Object.values(sizes).includes(token)||value&&/^\d{1,3}$/.test(token)));
        const matches = actual.some(token => token === expected || own(sizes, token) === expected || own(sizes, expected) === token);
        return check(r, !actual.length ? "unknown" : matches ? "satisfied" : "failed", actual.length ? `Selected option explicitly names ${actual.join(" / ")}; no measurement is inferred from the label.` : "A selected named size was not visible.", refs);
      }
      const key = r.key === "care" && /dishwasher|microwave/i.test(wanted) ? /dishwasher/i.test(wanted) ? "dishwasher" : "microwave" : r.key || "";
      const text = predicateStatements(product, variant, key, wanted), assertions = polarity(text, wanted);
      if (assertions.positive.length && assertions.negative.length) return check(r, "conflict", `Conflicting visible ${predicateTerms(wanted)} statements: “${assertions.positive[0]}” / “${assertions.negative[0]}”.`, refs);
      if (assertions.negative.length) return check(r, "failed", `The visible selected product/variant information explicitly negates ${wanted}: “${assertions.negative[0]}”.`, refs);
      if (!assertions.positive.length) return check(r, "unknown", `No explicit selected product/variant ${key || r.kind} statement establishes ${wanted}; related wording or absence alone is insufficient.`, refs);
      return check(r, "satisfied", `Visible selected product/variant ${key || r.kind} wording establishes ${wanted}.`, refs);
    }
    case "information": {
      if (r.key === "consistency") {
        const assertions=numericAssertions(product,variant,String(r.value),knowledge),pair=numericDisagreement(assertions),quantities=assertions.filter(value=>value.role!=="not");
        if(pair)return check(r,"conflict",`Conflicting selected-variant ${r.value} statements: ${pair.map(value=>`${value.source}: ${value.text}`).join(" / ")}.`,unique([...refs,...pair.flatMap(value=>value.evidenceIds)]));
        if(quantities.length>1 && quantities.some(value=>compareMeasure(value.min,value.unit,quantities[0].min,quantities[0].unit)===undefined))return check(r,"unknown",`The ${r.value} statements use incomparable units; no agreement or value was inferred.`,refs);
        if(quantities.length&&r.sourceScope==="cross_source"&&new Set(unique(quantities.flatMap(value=>value.evidenceIds)).map(id=>evidenceDocumentKey(id,knowledge)).filter(Boolean)).size<2)return check(r,"unknown",`A second source-bound ${r.value} statement has not been inspected; repeated values on one page do not prove cross-source consistency.`,unique([...refs,...quantities.flatMap(value=>value.evidenceIds)]));
        if(quantities.length)return check(r,"satisfied",`Current source-bound ${r.value} numeric statements agree within the inspected scope; unvisited sources remain unknown.`,unique([...refs,...quantities.flatMap(value=>value.evidenceIds)]));
        const internal = observedConflict(product, variant, knowledge).filter(source => /^(?:price|cost|currency)$/i.test(wanted) ? ["price", "priceminor", "currency"].includes(fieldKey(source.field || "")) : /^(?:stock|availability)$/i.test(wanted) ? ["availability", "stock", "available", "availabletosell"].includes(fieldKey(source.field || "")) : true);
        if (internal.length) return check(r, "conflict", "Current exact-variant public and authorized merchant facts disagree; both source sets are retained.", [...refs, ...internal.map(source => source.id)]);
        const terms = /^(?:product statements|all|information|statements)$/i.test(wanted) ? unique(["pockets", "waterproof", "dishwasher safe", "microwave safe", "vegan", "adjustable", ...Object.keys(variant.attributes).filter(key => ["intended use", "use"].includes(key)).flatMap(key => String(variant.attributes[key]).match(/bathrooms?|outdoors?|indoors?/gi) || [])]) : [wanted];
        const pairs = terms.map(term => ({ term, ...polarity(predicateStatements(product, variant, r.key || "", term), term) }));
        const conflict = pairs.find(pair => pair.positive.length && pair.negative.length);
        if (conflict) return check(r, "conflict", `Conflicting visible ${conflict.term} statements: “${conflict.positive[0]}” / “${conflict.negative[0]}”.`, refs);
        const present = pairs.some(pair => pair.positive.length || pair.negative.length);
        return check(r, present ? "satisfied" : "unknown", present ? "The inspected current statements for the requested field supplied no contradictory pair; unvisited sources remain unknown." : "The requested consistency comparison lacks an identifiable supported predicate; no absence-of-conflict claim was made.", refs);
      }
      if (["adapter", "bulb", "plug"].includes(r.key || "")) {
        const assertions=polarity(includedItemStatements(description,value,r.key!),"included");
        if(assertions.positive.length&&assertions.negative.length)return check(r,"conflict",`Conflicting selected-variant ${r.key} inclusion statements prevent a definite answer; both published sources are retained.`,refs);
        if(assertions.positive.length||assertions.negative.length)return check(r,"satisfied",`The selected-variant ${r.key} is explicitly ${assertions.negative.length?"not included":"included"}; a negative answer remains available information.`,refs);
        return check(r,"unknown",`An explicit selected-variant ${r.key} inclusion answer was not established; another item's status cannot supply it.`,refs);
      }
      if (["pockets", "dishwasher", "microwave", "waterproof", "foldability", "adjustability"].includes(r.key || "")) {
        const term = r.key === "dishwasher" || r.key === "microwave" ? `${r.key} safe` : r.key === "foldability" ? "foldable" : r.key === "adjustability" ? "adjustable" : r.key!;
        const assertions = polarity(predicateStatements(product, variant, r.key!, term), term);
        if (assertions.positive.length && assertions.negative.length) return check(r, "conflict", `Conflicting visible ${term} statements prevent an unqualified answer.`, refs);
        if (assertions.positive.length || assertions.negative.length) return check(r, "satisfied", `An explicit selected-variant ${term} answer was visible; a negative answer remains available information.`, refs);
      }
      if (["dishwasher", "microwave", "care"].includes(r.key || "")) {
        const term = ["dishwasher", "microwave"].includes(r.key || "") ? r.key! : "care";
        const body = value || description;
        const boolean = booleanFact(value); if (boolean !== undefined) return check(r, "satisfied", `The selected-variant ${term} field explicitly states ${value}; a negative answer is still available information.`, refs);
        const unpublished = new RegExp(`${term}.{0,80}(?:not (?:been )?published|unknown|not specified|not provided)|(?:not published|unknown|not specified).{0,80}${term}`, "i").test(body);
        const explicit = term === "care" ? Boolean(value) || /(?:hand[ -]wash|machine[ -]wash|wipe (?:with|clean)|dry[ -]clean|wash at|do not wash)/i.test(body) : new RegExp(`(?:${term}[ -]safe|(?:not|no|avoid) .{0,15}${term}|${term}.{0,30}(?:safe|unsuitable|not recommended|do not|allowed))`, "i").test(body);
        return check(r, explicit && !unpublished ? "satisfied" : "unknown", explicit && !unpublished ? `An explicit product-specific ${term} statement was visible.` : `An explicit product-specific ${term} statement was not published or not observed; a generic guide link does not establish suitability.`, refs);
      }
      if (r.key === "price") { const price = scopedPrice(variant, knowledge, product), literal = displayedPrice(variant),raw=visiblePriceText(variant); return check(r, price || literal ? "satisfied" : "unknown", price ? `Selected variant displays ${price.amountMinor} ${price.currency} minor units.` : literal ? `The selected variant visibly displays ${literal.literal}; ISO currency remains unestablished.` : raw ? `The selected variant visibly displays ${raw}; the exact numeric format or price scope remains unresolved.` : "A selected-variant price amount was not visible.", price?.evidenceIds || refs); }
      const assertions=numericAssertions(product,variant,r.key||"",knowledge),numericPair=numericDisagreement(assertions),quantities=assertions.filter(value=>value.role!=="not");
      if(numericPair)return check(r,"conflict",`Conflicting selected-variant ${r.key} numeric fields: ${numericPair.map(value=>`${value.source}: ${value.text}`).join(" / ")}.`,refs);
      if(quantities.length)return check(r,"satisfied",`Published selected-variant ${r.key}: ${quantities.map(value=>value.text).join(" / ")}.`,unique(quantities.flatMap(value=>value.evidenceIds)));
      if (["width", "depth", "height", "length", "capacity", "strap_length"].includes(r.key || "")) { const measure = scopedMeasure(product, variant, r.key!, knowledge); return check(r, measure ? "satisfied" : "unknown", measure ? `Selected-variant ${r.key}: ${measure.min}–${measure.max} ${measure.unit}.` : `Selected-variant ${r.key} is not stated with a unit.`, refs); }
      if (r.key === "pockets") return check(r, value && /pockets?|^(?:yes|no|true|false)$/i.test(value) ? "satisfied" : "unknown", value ? `Selected-variant pocket information: ${value}.` : "Selected-variant pocket information was not stated.", refs);
      const text = value || description;
      if (/^(?:not (?:published|specified|provided|stated)|unknown|unverified|unspecified)\b/i.test(text)) return check(r, "unknown", `The selected-variant ${r.key || "information"} is explicitly unpublished or unknown.`, refs);
      const signals: Record<string, RegExp> = { material: /\b(?:material|fabric|composition|cotton|linen|ceramic|wood|steel|glass|wool|silk|nylon|polyester)\b/i, care: /\b(?:care|wash|clean|dishwasher|dry[- ]clean|wipe)\b/i, warranty: /\b(?:warranty|guarantee)\b/i };
      return check(r, text && (own(signals, r.key || "")?.test(text) || Boolean(value)) ? "satisfied" : "unknown", text && value ? `Visible ${r.key}: ${value.slice(0, 240)}.` : `The requested ${r.key || "product information"} was ${own(signals, r.key || "")?.test(text) ? "found in visible product text" : "not established by visible product text"}.`, refs);
    }
    case "unknown": return check(r, "unsupported", `The current interpreter has not represented this requested clause as a supported check: “${wanted}”. This is an interpretation limitation, not a claim that the clause is inherently unobservable.`, []);
    default: return check(r, "satisfied", "This requirement is evaluated across the observed page graph.", []);
  }
}
function globalRequirement(r: Requirement) { return ["comparison", "navigation", "campaign", "purchase_readiness", "discovery"].includes(r.kind) || r.kind === "information" && ["returns", "shipping", "warranty"].includes(r.key || ""); }
function rationalText(numerator:bigint,denominator:bigint) {
  if(denominator<0n){numerator=-numerator;denominator=-denominator;}const whole=numerator/denominator;let remainder=numerator%denominator;if(!remainder)return String(whole);
  let fraction="";for(let i=0;i<9&&remainder;i++){remainder*=10n;fraction+=String(remainder/denominator);remainder%=denominator;}
  return remainder?`${numerator}/${denominator}`:`${whole}.${fraction}`;
}
function comparisonAnswer(r:Requirement,objective:GeneralObjective,knowledge:KnowledgeGraph,members:Array<{product:ProductObservation;variants:VariantObservation[];label:string}>):RequirementCheck|undefined {
  if(members.length<2)return undefined;
  const identity=objective.requirements.filter(requirement=>requirement.hard&&(requirement.kind==="category"||["product_query","selected_option","size"].includes(requirement.key||"")));
  const groups=members.map(member=>({...member,variants:member.variants.filter(variant=>identity.every(requirement=>["satisfied","not_applicable"].includes(productCheck(requirement,member.product,variant,knowledge).status)))}));
  const refs=unique(groups.flatMap(group=>group.variants.flatMap(variant=>variant.evidenceIds)));
  if(groups.some(group=>!group.variants.length))return check(r,"unknown","Every requested comparison subject and exact scoped option was not independently observed.",refs);
  const answers:string[]=[];
  if(objective.requirements.some(requirement=>requirement.kind==="price"||requirement.key==="price")||/\b(?:prices?|costs?|cheaper|expensive)\b/i.test(objective.text)) {
    const money=groups.map(group=>group.variants.map(variant=>scopedPrice(variant,knowledge,group.product)));
    if(money.some(values=>values.some(value=>!value))||money.some(values=>new Set(values.map(value=>`${value!.amountMinor}:${value!.currency}`)).size!==1)||new Set(money.flat().map(value=>value?.currency)).size!==1)return check(r,"unknown","Exact scoped prices are missing, ambiguous across options or in incomparable currencies; no lower/higher price or exchange rate was inferred.",refs);
    const prices=money.map(values=>values[0]!),minimum=Math.min(...prices.map(value=>value.amountMinor)),maximum=Math.max(...prices.map(value=>value.amountMinor)),currency=prices[0].currency;
    answers.push(groups.map((group,index)=>`${group.label}: ${prices[index].amountMinor} ${currency} minor units`).join("; ")+ (minimum===maximum?"; equal displayed prices.":`; lower displayed price: ${groups.filter((_,index)=>prices[index].amountMinor===minimum).map(group=>group.label).join(" / ")}; inspected price difference ${maximum-minimum} ${currency} minor units.`));
  }
  const fields=unique(objective.requirements.filter(requirement=>requirement.kind==="information"&&requirement.key&&!globalRequirement(requirement)&&!["price","material","care","consistency"].includes(requirement.key)).map(requirement=>requirement.key!));
  for(const field of fields) {
    const quantities=groups.map(group=>group.variants.flatMap(variant=>numericAssertions(group.product,variant,field,knowledge)));
    if(!quantities.some(values=>values.length)){if(/\b(?:greater|larger|higher|lower|smaller|longer|shorter|heavier|lighter|wider|narrower)\b/i.test(objective.text))return check(r,"unknown",`The requested ordered ${field} comparison lacks source-bound comparable quantities; two observed identities alone cannot answer it.`,refs);continue;}
    if(quantities.some(values=>!values.length||values.some(value=>value.min!==value.max||value.role==="not"))||quantities.some(values=>numericDisagreement(values)))return check(r,"unknown",`The requested ${field} comparison has a missing, ranged, conflicting or option-dependent value; no winner was inferred.`,refs);
    const values=quantities.map(items=>items[0]),unit=values[0].unit;
    if(values.some(value=>compareMeasure(value.min,value.unit,values[0].min,unit)===undefined))return check(r,"unknown",`The requested ${field} values have incomparable units; no ordering was inferred.`,refs);
    let lowest=0,highest=0;for(let i=1;i<values.length;i++){if(compareMeasure(values[i].min,values[i].unit,values[lowest].min,values[lowest].unit)!<0)lowest=i;if(compareMeasure(values[i].min,values[i].unit,values[highest].min,values[highest].unit)!>0)highest=i;}
    const low=exactMeasure(values[lowest].min,values[lowest].unit)!,high=exactMeasure(values[highest].min,values[highest].unit)!,base=exactMeasure(1,unit)!,difference=rationalText((high.numerator*low.denominator-low.numerator*high.denominator)*base.denominator,high.denominator*low.denominator*base.numerator);
    answers.push(groups.map((group,index)=>`${group.label}: ${values[index].min} ${values[index].unit}`).join("; ")+(difference==="0"?`; equal published ${field}.`:`; greater published ${field}: ${groups[highest].label}; difference ${difference} ${unit}.`));
  }
  return answers.length?check(r,"satisfied",answers.join(" ")+" Only current published observations are compared; physical suitability and unseen options remain unverified.",refs):undefined;
}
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
    const targets = Array.isArray(r.value) ? r.value : [];
    if (r.key === "variant_comparison") {
      const named = knowledge.products.filter(product => normalized(objective.text).includes(normalized(product.name)));
      const contextual = knowledge.pages[0]?.kind === "product" ? knowledge.products.filter(product => product.pageId === knowledge.pages[0].id) : [];
      const relevant = r.scope?.product ? knowledge.products.filter(product => words(product.name) === words(r.scope!.product!) || contains(product.name, r.scope!.product!)) : named.length ? named : contextual.length ? contextual : knowledge.products.length === 1 ? knowledge.products : [];
      const matches = targets.map(target => relevant.flatMap(product => product.variants.map(variant => ({ product, variant }))).find(({ variant }) => scopedTokens(variant).includes(normalized(target)) || words(cleanOption(variant.label)) === words(target)));
      const refs = unique(matches.flatMap(match => match?.variant.evidenceIds || []));
      if(targets.length>=2&&matches.every(Boolean)){const answer=comparisonAnswer(r,objective,knowledge,matches.map((match,index)=>({product:match!.product,variants:[match!.variant],label:`${match!.product.name} · ${targets[index]}`})));if(answer)return answer;}
      return check(r, targets.length >= 2 && matches.every(Boolean) ? "satisfied" : "unknown", matches.every(Boolean) && targets.length >= 2 ? "Every requested literal comparison option was independently observed in its selected public state; option-specific facts remain separately checked." : "Every named comparison option was not independently observed; an unselected option mention is insufficient.", refs);
    }
    const named = knowledge.products.filter(product => normalized(objective.text).includes(normalized(product.name)));
    const targetProducts = targets.map(target => knowledge.products.find(product => { const name = target.replace(/\b(?:small|medium|large|XS|S|M|L|XL|XXL)\b/gi, "").replace(/\s+/g, " ").trim(); return words(product.name) === words(name) || contains(product.name, name); }));
    const relevant = targets.length ? targetProducts.filter((product): product is ProductObservation => Boolean(product)) : named.length >= 2 ? named : knowledge.products;
    if (targets.length && (relevant.length !== targets.length || new Set(relevant.map(product => product.id)).size < targets.length)) return check(r, "unknown", "Every named comparison product was not independently observed.", relevant.flatMap(product => product.evidenceIds));
    const answer=comparisonAnswer(r,objective,knowledge,relevant.map(product=>({product,variants:product.variants,label:product.name})));if(answer)return answer;
    const sourced = relevant.every(product => product.variants.some(variant => displayEvidence(variant, knowledge, product).length));
    return check(r, relevant.length >= 2 && sourced ? "satisfied" : "unknown", relevant.length >= 2 && sourced ? `Independently observed the ${relevant.length} requested products; equal specifications remain a valid comparison and every declared field is checked separately.` : "Two identifiable products with current source-backed comparison observations were not observed.", relevant.flatMap(product => product.evidenceIds));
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
function visibleVariantCoverage(product:ProductObservation,knowledge:KnowledgeGraph) {
  const pages=knowledge.pages.filter(page=>page.id===product.pageId || page.evidenceIds.some(id=>knowledge.evidence.some(source=>source.id===id&&source.productId===product.id)));
  const keys=unique(product.variants.flatMap(variant=>Object.keys(variant.options).map(fieldKey)));
  for(const page of pages)for(const control of page.controls) {
    if(!control.options?.length || /quantity|qty|count|sort|order|country/i.test(control.name) || !keys.includes(fieldKey(control.name))&&!/variant|option|choice|style|size|colour|color|finish|capacity|edition|format/i.test(control.name))continue;
    for(const option of control.options) {
      if(!option.value || /^(?:choose|select|pick|please)\b/i.test(option.label))continue;
      const label=normalized(cleanOption(option.label));
      if(!product.variants.some(variant=>Object.entries(variant.options).some(([name,value])=>fieldKey(name)===fieldKey(control.name)&&(normalized(cleanOption(value))===label||normalized(value)===normalized(option.value))) || scopedTokens(variant).includes(label) || normalized(cleanOption(variant.label))===label))return false;
    }
  }
  return true;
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
    return { productId: product.id, variantId: variant.id, name: `${product.name} · ${variant.label}`, checks, qualifies: checks.some(c => c.status !== "not_applicable") && checks.every(c => !objective.requirements.find(r => r.id === c.requirementId)?.hard || c.status === "satisfied" || c.status === "not_applicable") };
  }));
  const hardGlobal = globals.filter(c => objective.requirements.find(r => r.id === c.requirementId)?.hard);
  const hardScoped = productRequirements.filter(requirement => requirement.hard && requirement.scope);
  const scopedSuccess = hardScoped.every(requirement => candidates.some(candidate => {
    const product = knowledge.products.find(product => product.id === candidate.productId)!, variant = product.variants.find(variant => variant.id === candidate.variantId)!;
    return candidate.qualifies && scopeApplies(requirement, product, variant) && candidate.checks.find(result => result.requirementId === requirement.id)?.status === "satisfied";
  }));
  const quantified=productRequirements.filter(requirement=>requirement.hard&&requirement.quantifier==="all");
  const identity=(requirement:Requirement)=>requirement.kind==="category"||["size","selected_option","product_query"].includes(requirement.key||"");
  let universalCounterexample=false,universalSuccess=true;
  for(const requirement of quantified) {
    const possible=candidates.filter(candidate=>{
      const product=knowledge.products.find(product=>product.id===candidate.productId)!,variant=product.variants.find(variant=>variant.id===candidate.variantId)!;
      return scopeApplies(requirement,product,variant)&&!candidate.checks.some(result=>identity(objective.requirements.find(value=>value.id===result.requirementId)!)&&result.status==="failed");
    });
    const confirmed=possible.filter(candidate=>!candidate.checks.some(result=>identity(objective.requirements.find(value=>value.id===result.requirementId)!)&&!["satisfied","not_applicable"].includes(result.status)));
    universalCounterexample ||= confirmed.some(candidate=>["failed","conflict"].includes(candidate.checks.find(result=>result.requirementId===requirement.id)?.status||""));
    const complete=Boolean(options.completeCoverage&&!options.budgetExhausted)&&knowledge.pages.every(page=>(page.status||200)<400)&&confirmed.every(candidate=>visibleVariantCoverage(knowledge.products.find(product=>product.id===candidate.productId)!,knowledge));
    universalSuccess &&= complete&&confirmed.length>0&&confirmed.length===possible.length&&confirmed.every(candidate=>candidate.checks.find(result=>result.requirementId===requirement.id)?.status==="satisfied");
  }
  const globalSuccess = hardGlobal.every(c => c.status === "satisfied") && scopedSuccess && universalSuccess;
  const identityRequirement = (requirement: Requirement) => requirement.kind === "category" || ["size", "selected_option", "product_query"].includes(requirement.key || "");
  const relevantComparison = candidates.filter(candidate => !candidate.checks.some(result => result.status === "failed" && identityRequirement(objective.requirements.find(requirement => requirement.id === result.requirementId)!)));
  const comparisonUnresolved = objective.intent === "compare" && relevantComparison.some(candidate => candidate.checks.some(result => ["unknown", "unsupported", "conflict"].includes(result.status)));

  const matching = candidates.filter(c => c.qualifies), allChecks = [...globals, ...candidates.flatMap(c => c.checks)];
  const concreteAmbiguities = objective.ambiguities.filter(a => (!a.startsWith("Use the selected product page") || products.length !== 1) && (!a.startsWith("Which currency") || !currencyBinding(knowledge)));
  let outcome: InvestigationOutcome;
  if (options.automationError || !knowledge.pages.length) outcome = "inspection_failed";
  else if (knowledge.pages.every(p => (p.status || 200) >= 400)) outcome = "evidence_unavailable";
  else if (objective.intent === "unsupported" || productRequirements.length && productRequirements.every(r => r.kind === "unknown")) outcome = "unsupported";
  else if (concreteAmbiguities.some(a => /clarify|which currency|price limit|exact promise|concrete|exact intended/i.test(a)) ) outcome = "ambiguous";
  else if (universalCounterexample) outcome = "blocked";
  else if (quantified.length&&!universalSuccess) outcome = "evidence_unavailable";
  else if (objective.intent==="information"&&globals.some(result=>result.status==="unknown")) outcome="evidence_unavailable";
  else if (comparisonUnresolved) outcome = allChecks.some(c => c.status === "conflict") ? "blocked" : "evidence_unavailable";
  else if (globalSuccess && (!productRequirements.length || matching.length) && (objective.intent !== "compare" || objective.requirements.filter(requirement => requirement.kind === "comparison").every(requirement => {
    const targets = Array.isArray(requirement.value) ? requirement.value : [];
    return targets.every(target => relevantComparison.some(candidate => {
      const product = knowledge.products.find(product => product.id === candidate.productId)!, variant = product.variants.find(variant => variant.id === candidate.variantId)!;
      const name = target.replace(/\b(?:small|medium|large|XS|S|M|L|XL|XXL)\b/gi, "").replace(/\s+/g, " ").trim();
      return requirement.key === "variant_comparison" ? scopedTokens(variant).includes(normalized(target)) || words(cleanOption(variant.label)) === words(target) : words(product.name) === words(name) || contains(product.name, name);
    }));
  }))) outcome = "successful";
  else if (allChecks.some(c => c.status === "conflict")) outcome = "blocked";
  else if (matching.length && !globalSuccess) outcome = "partially_successful";
  else if (candidates.length && candidates.every(c => c.checks.some(check => objective.requirements.find(r => r.id === check.requirementId)?.hard && check.status === "failed")) && options.completeCoverage && !options.budgetExhausted) outcome = "no_qualifying_product";
  else if (allChecks.some(c => c.status === "unknown") || !candidates.length && productRequirements.length) outcome = "evidence_unavailable";
  else if (allChecks.some(c => c.status === "unsupported")) outcome = "unsupported";
  else outcome = "blocked";
  if (!options.completeCoverage) remainingUncertainty.push("Only the pages reached within the authorized inspection budget are covered; unseen products may qualify.");
  if (options.budgetExhausted) remainingUncertainty.push("The configured inspection budget ended before complete coverage.");
  if (options.automationError) remainingUncertainty.push("An automation or transport failure prevents a storefront-problem conclusion.");
  if(quantified.length&&!universalSuccess)remainingUncertainty.push("An all/every condition requires every eligible named option and complete bounded coverage; a single positive witness is insufficient.");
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
    if (candidate.checks.some(c => reqs.get(c.requirementId)?.hard && (c.status === "failed" && (["category", "colour", "price", "availability", "exclusion"].includes(reqs.get(c.requirementId)!.kind) || ["product_query", "selected_option", "size"].includes(reqs.get(c.requirementId)!.key || "")) || c.status !== "satisfied" && reqs.get(c.requirementId)?.kind === "category"))) continue;
    for (const c of candidate.checks) {
      const requirement = reqs.get(c.requirementId);
      if (requirement && c.status === "conflict" && !c.evidenceIds.some(id => knowledge.evidence.find(e => e.id === id)?.kind === "internal_record")) findings.push(finding({ category: "conflicting_information", classification: "missing_product_fact", title: `Conflicting public statements for ${product.name}`, pageUrls: [product.url], productIds: [product.id], variantIds: [variant.id], observedBehavior: c.reason, evidenceIds: c.evidenceIds.filter(id => known.has(id)), rootCauseKey: `public-conflict:${canonical(product.url)}:${c.reason.match(/Conflicting visible ([^:]+) statements:/)?.[1] || (requirement.key === "consistency" ? String(requirement.value) : requirement.key || requirement.kind)}`, recommendation: "Ask the merchant to verify the cited contradictory wording and its conditions, resolve the sources, then repeat the same product task.", feasibility: "merchant_evidence_required", missingInformation: ["Which product statement is authoritative and under what conditions?"] }, objective));
      if (!requirement || !requirement.hard || requirement.key === "consistency" || c.status !== "unknown" || !["fit", "attribute", "use", "information", "colour", "price", "availability", "exclusion"].includes(requirement.kind)) continue;
      const ids = c.evidenceIds.filter(id => known.has(id)); if (!ids.length) continue;
      const field = (requirement.kind === "price" || requirement.key === "price") && visiblePriceText(variant) && !scopedPrice(variant, knowledge, product) ? displayedPrice(variant) ? "currency" : "exact_price" : requirement.key || requirement.kind;
      const internal = scopeInternal(product, variant, knowledge).filter(e => [fieldKey(field), field === "head_circumference" ? "headcircumference" : fieldKey(field)].includes(fieldKey(e.field || "")));
      findings.push(finding({ category: "missing_product_information", classification: "missing_product_fact", title: `${field.replace(/_/g, " ")} was not established for ${product.name}`,
        pageUrls: [product.url], productIds: [product.id], variantIds: [variant.id], observedBehavior: c.reason, evidenceIds: ids, internalEvidenceIds: internal.map(e => e.id),
        recommendation: internal.length ? "Place the current exact-variant authorized fact beside the relevant decision controls, retain its source and verify the rendered claim." : `Ask the merchant to provide or verify the exact ${field.replace(/_/g, " ")} for this product and variant before publishing a factual claim.`,
        feasibility: internal.length && requirement.kind === "fit" && requirement.key === "head_circumference" ? "supported_local_preview" : "merchant_evidence_required", missingInformation: internal.length ? [] : [`Current merchant-confirmed ${field.replace(/_/g, " ")} for ${variant.label}.`],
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
    if (r.kind === "purchase_readiness" || r.kind === "information" && ["returns","shipping","warranty"].includes(r.key||"")) {
      const linked = knowledge.pages.some(page => page.links.some(link => new RegExp(r.key === "shipping" ? "shipping|delivery|dispatch" : r.key === "warranty" ? "warranty|guarantee" : "return|refund", "i").test(link.text)));
      findings.push(finding({ category: "unclear_purchasing_conditions", classification: linked ? "inconclusive" : "usability_obstacle", title: linked ? "An existing policy link remains unverified in this bounded journey" : `${r.key || "Purchasing conditions"} were not established in the inspected journey`,
        pageUrls: unique(knowledge.pages.map(page => page.url)), observedBehavior: c.reason, evidenceIds: c.evidenceIds.filter(id => known.has(id)), rootCauseKey: `policy:${knowledge.storefrontId}:${r.key || r.kind}`,
        recommendation: linked ? "Inspect the already visible relevant policy destination and repeat the declared task before recommending a storefront change." : "Verify the public policy navigation and decision-relevant conditions; ask the merchant to confirm wording before publication.", missingInformation: ["Current policy content and any product-specific conditions were not established by this inspection."], feasibility: "merchant_evidence_required" }, objective));
    }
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
  if (evaluation.outcome !== "successful" && evaluation.outcome !== "inspection_failed" && /\bfilters?\b/i.test(objective.text) && hardProducts.length >= 3 && journey.filter(step => step.action === "follow_link").length >= 3) {
    const collections = knowledge.pages.filter(p => p.kind === "collection" && !p.controls.some(c => /filter|sort|arrange|order|department|category|purpose|type|colour|color|price|availability|material|size|closure/i.test(c.name)));
    if (collections.length) findings.push(finding({ category: "filtering_limitation", classification: "potential_improvement", title: "Observed collection controls do not narrow the requested combined constraints", observedBehavior: `The journey opened multiple pages while attempting ${hardProducts.length} hard constraints, and no relevant narrowing control was observed on the cited collection.`, evidenceIds: collections.flatMap(p => p.evidenceIds).filter(id => known.has(id)), pageUrls: collections.map(p => p.url), rootCauseKey: `filters:${knowledge.storefrontId}:${hardProducts.map(r => r.kind).sort().join("-")}`,
      recommendation: "Consider a source-backed control for the requested attributes and availability, then compare the same bounded task before and after.", feasibility: "implementation_required", alternativeExplanations: ["The inspected catalogue may have no qualifying product; a filter cannot create one.", "A relevant control may exist outside the pages reached in this budget."] }, objective));
  }
  return deduplicateFindings(findings.filter(f => f.evidenceIds.length || f.internalEvidenceIds.length));
}

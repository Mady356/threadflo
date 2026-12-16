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
const categoryAliases: Record<string, string[]> = { lunchbox:["lunchbox","lunch box"], lantern:["lantern"], bowl:["bowl","serving bowl"], cap: ["cap", "hat", "headwear"], eyewear: ["eyewear", "sunglasses", "glasses", "frame", "spectacles"], "t-shirt": ["t-shirt", "t shirt", "tee"], top: ["top", "blouse"], trousers: ["trousers", "pants"], bag: ["bag", "tote", "crossbody", "carryall", "handbag", "satchel", "purse"], cookware: ["cookware", "pan", "saucepan", "casserole", "roaster", "steamer", "skillet", "frying pan"], footwear: ["shoe", "footwear", "trainer"], mug: ["mug", "cup"], lamp: ["lamp", "lighting"], vase: ["vase", "planter"], plate: ["plate", "dinnerware"], chair: ["chair", "seating"], shelf: ["shelf", "shelving"], shirt: ["shirt", "overshirt"], dress: ["dress"], jacket: ["jacket", "coat"], scarf: ["scarf"], bottle: ["bottle", "flask"], blanket: ["blanket", "throw"], cushion: ["cushion", "pillow"] };
function contains(value: string, wanted: string) {
  const target = words(wanted), actual = words(value);
  return Boolean(target && new RegExp(`(?:^| )${escapeRegExp(target)}(?:s|es)?(?: |$)`, "i").test(actual));
}
function sameProductName(left:string,right:string) {
  const a=words(left).split(" "),b=words(right).split(" ");if(a.length!==b.length||!a.length)return false;
  if(a.every((word,index)=>word===b[index]))return true;
  if(a.slice(0,-1).some((word,index)=>word!==b[index]))return false;
  const last=a.at(-1)!,other=b.at(-1)!,forms=(value:string)=>[value+"s",value+"es",...( /[^aeiou]y$/.test(value)?[value.slice(0,-1)+"ies"]:[])];
  if(a.length<2&&!Object.values(categoryAliases).flat().some(value=>[last,other].includes(words(value))))return false;
  return forms(last).includes(other)||forms(other).includes(last);
}
function selectedOptionMatches(variant:VariantObservation,wanted:string) {
  const canonicalOption=(value:string)=>cleanOption(value).toLowerCase().replace(/(\d)\s*(mah|cm|mm|ml|kg|oz|in|g|l)\b/gi,"$1 $2").replace(/\s+/g," ").trim();
  const target=canonicalOption(wanted);if(!target)return false;
  const pattern=new RegExp(`(?:^|[^\\p{L}\\p{N}])${escapeRegExp(target).replace(/ /g,"\\s+")}(?=$|[^\\p{L}\\p{N}])`,"iu");
  return [...Object.values(variant.options),variant.label].some(value=>pattern.test(canonicalOption(value)));
}
function check(requirement: Requirement, status: RequirementCheck["status"], reason: string, evidenceIds: string[]): RequirementCheck {
  return { requirementId: requirement.id, status, reason, evidenceIds: unique(evidenceIds) };
}
function variantAttribute(_product: ProductObservation, variant: VariantObservation, key: string) {
  const aliases: Record<string, string[]> = {
    colour: ["colour", "color", "colourway", "colorway", "shade", "finish"], material: ["material", "fabric", "fibre", "fiber", "composition", "made of"],
    closure: ["closure", "fastening", "buckle", "strap closure"], adjustability: ["adjustability", "adjustable", "adjustment", "closure", "fastening"], intended_use: ["intended_use", "use", "suitable for", "purpose"], size: ["size", "sizing"],
    care: ["care", "care instructions", "cleaning", "washing"], machine_wash: ["care", "care instructions", "washing", "machine wash"], foldability: ["foldability", "packability", "folding", "foldable"], carry_style: ["carry style", "carrying style", "style"], dishwasher: ["dishwasher", "dishwasher safe", "dishwasher suitability"], microwave: ["microwave", "microwave safe", "microwave suitability"],
    waterproof: ["waterproof", "weather protection", "weather resistance"], pockets: ["pockets", "pocket", "pocket detail", "pocket information"], sleeve_length:["sleeve length","sleeves","sleeve"], lining:["lining","lined","lining construction"], lid:["lid","lid included","includes lid"], replaceable_battery:["replaceable battery","battery replaceable","battery replaceability"], rechargeable:["rechargeable","rechargeability"], cable_included:["cable included","usb-c cable included","included cable"], wall_charger:["wall charger","wall charger included","charger included"], oven_safe:["oven safe","oven suitability"], laptop_screen_size:["laptop sleeve","laptop screen size","laptop size","laptop capacity"], battery_capacity:["battery capacity","battery","battery size"], weight:["weight","product weight","item weight"],
    width: ["width", "overall width", "wide"], depth: ["depth", "overall depth", "deep"], height: ["height", "overall height", "tall"], length: ["length", "overall length", "long"], capacity: ["capacity", "volume", "holding capacity"], charging_time:["charging time","charge time","time to charge","full charge time","charging duration"], mature_height:["mature height","expected mature height","height at maturity"], country_of_manufacture:["country of manufacture","manufacturing country","made in","manufactured in"], cold_retention:["cold retention","cold duration","keeps cold","keeps drinks cold"], heat_retention:["heat retention","hot retention","keeps hot","keeps drinks hot"], water_resistance:["water resistance","water resistant","weather resistance"], pet_safe:["pet safe","pet safety"], detachable_spout:["detachable spout","spout"], strap_length: ["strap length", "strap range", "adjustable strap length"],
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
  const factors: Record<string, [number, string]> = { nm: [1, "length"], um: [1000, "length"], mm: [1000000, "length"], cm: [10000000, "length"], m: [1000000000, "length"], in: [25400000, "length"], percent: [1,"percentage"], ml: [1000, "volume"], l: [1000000, "volume"], mah:[1,"electric-charge-mah"], s: [1000,"time"], min: [60000,"time"], h: [3600000,"time"], hz: [1,"frequency"], khz: [1000,"frequency"], mhz: [1000000,"frequency"], c: [1,"temperature-c"], f: [1,"temperature-f"], count: [1,"count"], eu:[1,"shoe-size-eu"], lm:[1,"luminous-flux"], g: [1000000000,"mass"], kg: [1000000000000,"mass"], lb:[453592370000,"mass"],oz:[28349523125,"mass"] };
  const factor = own(factors, unit), text = String(value), parts = text.match(/^(-?\d+)(?:\.(\d{1,6}))?$/); if (!factor || !parts || text.startsWith("-") && !factor[1].startsWith("temperature")) return undefined;
  const fraction = parts[2] || ""; return { numerator: BigInt(parts[1] + fraction) * BigInt(factor[0]), denominator: 10n ** BigInt(fraction.length), dimension: factor[1] };
}
function compareMeasure(left: string, leftUnit: string, right: string | number, rightUnit: string): number | undefined {
  const a = exactMeasure(left, leftUnit), b = exactMeasure(right, rightUnit); if (!a || !b || a.dimension !== b.dimension) return undefined;
  const difference = a.numerator * b.denominator - b.numerator * a.denominator; return difference < 0n ? -1 : difference > 0n ? 1 : 0;
}

type NumericAssertion = { min: string; max: string; unit: string; context?: string; role: "is" | "limit" | "range" | "not"; source: string; text: string; evidenceIds: string[] };
function numericUnit(raw: string) {
  const value = raw.trim() === "%" ? "percent" : normalized(raw).replace(/°\s*/g, "").replace(/^[µμ]m$/, "um");
  const aliases: Record<string,string> = { lumen:"lm",lumens:"lm",nanometer:"nm",nanometers:"nm",nanometre:"nm",nanometres:"nm",millimeter:"mm",millimeters:"mm",millimetre:"mm",millimetres:"mm",centimeter:"cm",centimeters:"cm",centimetre:"cm",centimetres:"cm",meter:"m",meters:"m",metre:"m",metres:"m",inch:"in",inches:"in",litre:"l",litres:"l",liter:"l",liters:"l",millilitre:"ml",millilitres:"ml",milliliter:"ml",milliliters:"ml",hour:"h",hours:"h",hr:"h",hrs:"h",minute:"min",minutes:"min",mins:"min",second:"s",seconds:"s",sec:"s",secs:"s",celsius:"c",fahrenheit:"f",cell:"count",cells:"count",piece:"count",pieces:"count",unit:"count",units:"count",gram:"g",grams:"g",kilogram:"kg",kilograms:"kg",pound:"lb",pounds:"lb",lbs:"lb",ounce:"oz",ounces:"oz" };
  return own(aliases,value) || value;
}
const numericUnits = "(?:mAh|EU|lumens?|lm|%|percent|nanometres?|nanometers?|nm|[µμu]m|°\\s*[CF]|[CF]|celsius|fahrenheit|[mk]?hz|millimet(?:er|re)s?|centimet(?:er|re)s?|met(?:er|re)s?|mm|cm|m|inches?|inch|in|ml|lit(?:er|re)s?|l|hours?|hrs?|h|minutes?|mins?|min|seconds?|secs?|s|kg|kilograms?|grams?|g|lbs?|pounds?|oz|ounces?|counts?|cells?|pieces?|units?)";
function numericLabels(key: string) {
  if(key==="battery_capacity")return ["battery capacity","battery","battery size"];
  const aliases: Record<string,string[]> = { laptop_screen_size:["laptop sleeve","laptop screen size","laptop size","laptop capacity","laptop","holds a laptop","fits a laptop"], weight:["weight","product weight","item weight","weighs","weighing"], battery_life:["battery life","battery runtime","runtime","battery","runs","runs for","run for","lasts","lasts for"], battery_runtime:["battery life","battery runtime","runtime","battery","runs","runs for","run for","lasts","lasts for"], runtime:["battery life","battery runtime","runtime","battery","runs","runs for","run for","lasts","lasts for"], cold_retention:["cold retention","cold duration","keeps cold","keep cold","keeps drinks cold","keep drinks cold","keeps beverages cold","keeps contents cold"], heat_retention:["heat retention","hot retention","heat duration","keeps hot","keep hot","keeps drinks hot","keep drinks hot"], charging_time:["charging time","charge time","time to charge","full charge time","charging duration"], mature_height:["mature height","expected mature height","height at maturity"], brightness:["brightness","light output","luminous flux","lumens"], shoe_size:["shoe size","eu size","shoe size eu","eu shoe size","size"], oven_temperature:["oven temperature","oven limit","maximum oven temperature","max oven temperature"], sample_rate:["sample rate","sampling rate","sampling frequency"], cells:["cells","cell count","number of cells"], diameter:["diameter","overall diameter"], capacity:["capacity","volume","holding capacity","holds","can hold"], volume:["capacity","volume","holding capacity","holds","can hold"], wavelength:["wavelength","rated wavelength","LED wavelength"], shrinkage:["shrinkage","shrinkage percentage","shrink percentage"], strap_length:["strap length","strap range","adjustable strap length"] };
  if (own(aliases,key)) return own(aliases,key)!;
  if (key.endsWith("_circumference")) { const body = key.replace(/_circumference$/,"").replace(/_/g," "); return [`${body} circumference`,`${body} fits`,`${body} fit`,`${body} range`,`${body} size range`]; }
  return [key.replace(/_/g," ")];
}
function numericMode(value:string) {
  const match=value.match(/\b(?:at|on|in|using)\s+(?:the\s+)?(maximum brightness|max brightness|full brightness|maximum power|max power|high power|low power|eco(?:nomy)? mode|power[ -]saving mode)\b/i);
  return match?words(match[1]).replace(/^(?:max|full) brightness$/,"maximum brightness").replace(/^max power$/,"maximum power").replace(/^economy mode$/,"eco mode"):undefined;
}
function numericFieldName(value: string) {
  return words(value.replace(/\([^)]*\)/g," ").replace(/\s*[,—–-]\s*(?:technical\s+)?(?:specifications?|specs?|details|overview)\s*$/i,"").replace(/^(?:size\s+)?(?:extra extra small|extra small|extra extra large|extra large|small|medium|large|xxxs|xxs|xs|s|m|l|xl|xxl|xxxl|\d{1,3})\s+(?=(?:garment|product|body|palm|wrist|hand|head|foot|chest|bust|waist|hip|neck|ankle)\b)/i,"").replace(/^(?:garment|product)\s+/i,""));
}
function numericAssertions(product: ProductObservation, variant: VariantObservation, key: string, knowledge: KnowledgeGraph): NumericAssertion[] {
  const sources = displayEvidence(variant,knowledge,product), refs=sources.map(source=>source.id); if(!refs.length)return [];
  const labels=numericLabels(key), expected=labels.map(label=>fieldKey(numericFieldName(label))), found:NumericAssertion[]=[];
  const capacityOptions=["capacity","volume"].includes(key)?Object.entries(variant.options).flatMap(([,raw])=>{const measure=measureLiteral(raw);return measure&&["l","ml"].includes(measure.unit)?[{name:key,raw,refs,external:false}]:[]}):key==="battery_capacity"?Object.values(variant.options).filter(raw=>/^\s*\d+(?:\.\d+)?\s*mAh\s*$/i.test(raw)).map(raw=>({name:"battery capacity",raw,refs,external:false})):[];
  const attributeRows=Object.entries(variant.attributes).map(([name,raw])=>({name,raw,refs,external:false})).concat(capacityOptions,additionalPublicStatements(product,variant,knowledge).map(row=>({name:row.label||"public statement",raw:row.text,refs:row.evidenceIds,external:true})));
  for(const {name,raw,refs,external} of attributeRows) {
    if(!selectedSizeMatches(name,variant))continue;
    const named=expected.includes(fieldKey(numericFieldName(name)))||labels.some(label=>new RegExp(`^${escapeRegExp(words(label))} (?:at|in|on|per) `,"i").test(numericFieldName(name)))||external&&labels.some(label=>contains(name,label)), labelUnit=name.match(new RegExp(`(?<![A-Za-z])(${numericUnits})(?![A-Za-z])`,"i"))?.[1];
    for(const originalClause of String(raw).split(/[;\n]|\.(?!\d)|\b(?:but|whereas|while)\b/i)) {
      if(qualifiedUniversal(originalClause))continue;
      const innerLabel=originalClause.match(/^\s*([\p{L}][\p{L} -]{1,50})\s*:\s*/u)?.[1],clauseNamed=innerLabel?expected.includes(fieldKey(numericFieldName(innerLabel))):named;
      const clause=originalClause.replace(/\bEU\s*(\d+(?:\.\d+)?(?:\s*(?:[–-]|to)\s*\d+(?:\.\d+)?)?)/gi,"$1 EU");
      const matches=[...clause.matchAll(new RegExp(`(?<![\\w.,])(-?\\d+(?:\\.\\d{1,6})?)\\s*(?:(?:[–-]|to)\\s*(-?\\d+(?:\\.\\d{1,6})?))?\\s*(${numericUnits})(?=$|[\\s.,;)/])`,"gi"))];
      if(!matches.length && clauseNamed && labelUnit) {
        const value=clause.trim().match(/^(-?\d+(?:\.\d{1,6})?)\s*(?:(?:[–-]|to)\s*(-?\d+(?:\.\d{1,6})?))?$/);
        if(value)found.push({min:value[1],max:value[2]||value[1],unit:numericUnit(labelUnit),role:value[2]?"range":/limit|maximum|max /i.test(name)&&!numericMode(name)?"limit":"is",context:numericMode(name+" "+originalClause),source:name,text:originalClause.trim(),evidenceIds:refs});
      }
      for(const match of matches) {
        const before=clause.slice(0,match.index), adjacent=labels.some(label=>new RegExp(`\\b${escapeRegExp(label).replace(/ /g,"[ -]")}(?:\\s*(?:is|are|of|at|for|:|safe|not|no|up to|maximum|minimum|max|min|rated|supports?))*\\s*$`,"i").test(before));
        if(!(clauseNamed && matches.length===1) && !adjacent)continue;
        if(matches.length>1 && /\b(?:or|and)\b|\//i.test(clause))continue;
        const unit=numericUnit(match[3]); if(!exactMeasure(match[1],unit)||!exactMeasure(match[2]||match[1],unit))continue;
        const negated=/\b(?:not|no|never|without)\s*(?:(?:exactly|equal to)\s*)?$/i.test(before);
        if(negated&&match[2])continue;
        found.push({min:match[1],max:match[2]||match[1],unit,role:negated?"not":match[2]?"range":(/limit|maximum|max\b|safe up to|rated up to/i.test(name+" "+clause)||key==="laptop_screen_size"&&/\bup to\b/i.test(clause))&&!numericMode(name+" "+clause)?"limit":"is",context:numericMode(name+" "+originalClause),source:name,text:originalClause.trim(),evidenceIds:refs});
      }
    }
  }
  for(const measurement of variant.measurements||[]) {
    if(!selectedSizeMatches(measurement.kind.replace(/_/g," "),variant) || !expected.includes(fieldKey(numericFieldName(measurement.kind.replace(/_/g," ")))) || !sources.some(source=>measurement.evidenceIds.includes(source.id)))continue;
    const unit=numericUnit(measurement.unit);if(!exactMeasure(measurement.min,unit)||!exactMeasure(measurement.max,unit))continue;
    found.push({min:String(measurement.min),max:String(measurement.max),unit,role:measurement.min===measurement.max?"is":"range",source:measurement.kind,text:`${measurement.min}–${measurement.max} ${measurement.unit}`,evidenceIds:measurement.evidenceIds});
  }
  return [...new Map(found.map(value=>[JSON.stringify([value.min,value.max,value.unit,value.role,value.source,value.context]),value])).values()];
}
function numericDisagreement(values:NumericAssertion[]) {
  for(let a=0;a<values.length;a++)for(let b=a+1;b<values.length;b++) {
    const left=values[a],right=values[b];
    if(left.context!==right.context)continue;
    if(left.role==="not"||right.role==="not") {if(left.role!==right.role&&[left.role,right.role].includes("is")&&compareMeasure(left.min,left.unit,right.min,right.unit)===0)return [left,right];continue;}
    if(left.role!==right.role)continue;
    const first=compareMeasure(left.min,left.unit,right.min,right.unit),last=compareMeasure(left.max,left.unit,right.max,right.unit);
    if(first!==undefined && last!==undefined && (first!==0||last!==0))return [left,right];
  }
  return undefined;
}
function numericCheck(r:Requirement,product:ProductObservation,variant:VariantObservation,knowledge:KnowledgeGraph):RequirementCheck {
  const requestedMode=numericMode(r.sourceText),observations=numericAssertions(product,variant,r.key||"measurement",knowledge),values=requestedMode?observations.filter(value=>value.context===requestedMode):observations,refs=unique([...variant.evidenceIds,...values.flatMap(value=>value.evidenceIds)]),conflict=numericDisagreement(values);
  if(conflict)return check(r,"conflict",`Conflicting selected-variant ${r.key} values: ${conflict.map(value=>`${value.source}: ${value.text}`).join(" / ")}. Both sources are retained; no value was selected.`,refs);
  if(new Set(values.map(value=>value.context||"unqualified")).size>1)return check(r,"unknown","The published numeric values use different operating contexts; no single favourable value or false contradiction was inferred.",refs);
  const comparable=values.filter(value=>value.role!=="not"&&compareMeasure(value.min,value.unit,Number(r.value),numericUnit(r.unit||""))!==undefined);
  if(!comparable.length&&values.some(value=>value.role==="not"))return check(r,r.operator==="is"&&values.some(value=>value.role==="not"&&compareMeasure(value.min,value.unit,Number(r.value),numericUnit(r.unit||""))===0)?"failed":"unknown","An explicit negative numeric statement does not establish a positive value or bound; no negated number was treated as the measured value.",refs);
  if(!comparable.length || comparable.length!==values.filter(value=>value.role!=="not").length)return check(r,"unknown",values.length ? `Selected-variant ${r.key} values are visible, but compatible unit comparison is unresolved; no favourable value was chosen.` : `An exact comparable selected-variant ${r.key} numeric fact is missing from the inspected evidence; another body subject or field cannot supply it.`,refs);
  const value=comparable[0],minimum=compareMeasure(value.min,value.unit,Number(r.value),numericUnit(r.unit||""))!,maximum=compareMeasure(value.max,value.unit,Number(r.value),numericUnit(r.unit||""))!;
  const passed=r.operator==="exists"|| (r.operator==="gte"?(r.key==="strap_length"?maximum>=0:minimum>=0):r.operator==="lt"?maximum<0:r.operator==="lte"?maximum<=0:r.operator==="is"?minimum===0&&maximum===0:r.operator==="contains"&&r.key==="laptop_screen_size"&&value.role==="limit"?maximum>=0:r.operator==="contains"&&typeof r.maxValue==="number"?minimum<=0&&compareMeasure(value.max,value.unit,r.maxValue,numericUnit(r.unit||""))!>=0:r.operator==="between"?minimum>=0&&compareMeasure(value.max,value.unit,Number(r.maxValue),numericUnit(r.unit||""))!<=0:minimum<=0&&maximum>=0);
  return check(r,passed?"satisfied":"failed",`Displayed selected-variant ${r.key}: ${value.text} (${value.source}); requested ${r.operator} ${r.value} ${r.unit}. Only the published field is compared; physical performance is unverified.`,value.evidenceIds);
}

function predicateTerms(value: string) {
  return normalized(value).replace(/\b(?:my|our|your|the|a|an)\s+/g, "").replace(/machine[ _-]washable|machine[ _-]wash/g, "machine wash").replace(/dishwasher[ _-]safe/g, "dishwasher safe").replace(/microwave[ _-]safe/g, "microwave safe").replace(/\b(?:zipped|zipper|zippered|zip-top)\b/g, "zip").replace(/\badjustability\b/g, "adjustable").replace(/_/g, " ").trim();
}
type PredicateAssertions = { positive: string[]; negative: string[] };
function polarity(text: string, term: string, allowBareValue = false): PredicateAssertions {
  const positive: string[] = [], negative: string[] = [], target = predicateTerms(term);
  if (!target) return { positive, negative };
  const aliases: Record<string, string> = { "machine wash": "machine[ _-]wash(?:able|ing)?", "zip": "zip(?:per(?:ed)?|ped|[- ]top)?", "adjustable": "adjustab(?:le|ility)|tighten(?:ing)?|cinch(?:able)?", "foldable": "fold(?:able|s|ing|ed)?|packable", "leakproof":"leak[ -]?proof", "pet safe":"pet[ -](?:safe|friendly)|safe for pets" };
  const pattern = own(aliases, target) || escapeRegExp(target).replace(/ /g, "[ -]");
  const bare = new RegExp(`^\\s*(?:${pattern})(?:s|es)?[.!?:]?\\s*$`, "i");
  const clauses = text.split(/\n|;|\.(?!\d)|\b(?:but|whereas|while)\b/i).map(value => value.trim()).filter(Boolean);
  for (let index=0;index<clauses.length;index++) {
    const clause=clauses[index];
    if(qualifiedUniversal(clause))continue;
    const question=clause.split("?"),simpleQuestion=new RegExp(`^(?:is|are)\\s+(?:it|this|this product|this item|the product|the item)\\s+(?:${pattern})\\s*$`,"i").test(question[0]);
    if(question.length>1&&simpleQuestion){const inline=/^\s*(yes|no|true|false)\b/i.exec(question.slice(1).join("?")),next=!question[1].trim()&&/^(?:yes|no|true|false)$/i.test(clauses[index+1]||"")?clauses[index+1]:undefined,answer=inline?.[1]||next;if(answer){(booleanFact(answer)?positive:negative).push(next?`${clause}\n${clauses[++index]}`:clause);continue;}}
    // Native label/value pairs and legacy flattened DOM text are relations, not two independent claims.
    if(bare.test(clause)) {
      const paired=/^(?:yes|no|true|false)$/i.test(clauses[index+1]||"")?booleanFact(clauses[index+1]):undefined;
      if(paired!==undefined){(paired?positive:negative).push(`${clause}\n${clauses[++index]}`);continue;}
      if(!allowBareValue)continue;
    }
    const relation=clause.match(new RegExp(`^\\s*(?:${pattern})(?:s|es)?\\s*(?::|=|\\?|\\b(?:is|are)\\b)?\\s*(yes|no|true|false|safe|unsafe|allowed|not allowed)\\s*[.!]?\\s*$`,"i"));
    if(relation){const truth=booleanFact(relation[1]);if(truth!==undefined){(truth?positive:negative).push(clause);continue;}}
    if((clause.includes("?")&&!new RegExp(`^\\s*(?:${pattern})(?:s|es)?\\s*\\?`,"i").test(clause))||/\?$/.test(clause)||/\b(?:unknown|unspecified|not (?:stated|specified|published|provided|tested|confirmed))\b/i.test(clause))continue;
    for (const match of clause.matchAll(new RegExp(`\\b(?:${pattern})(?:s|es)?\\b`, "gi"))) {
      const start=match.index||0,before=clause.slice(0,start).split(/,/).at(-1)||"",after=clause.slice(start+match[0].length);
      // A left-hand field label cannot supply an affirmative predicate beside its actual value.
      if(/^\s*(?::|=)\s*/.test(after))continue;
      if(/\b(?:may|might|could|possibly|potentially|sometimes)\b[^,;]*$/i.test(before))continue;
      const negated=/^[ -]free\b/i.test(after)||/^\s*(?:(?:is|are|was|were)\s+)?(?:not|never)\b(?!\s+(?:only|just|merely|simply)\b)/i.test(after)||/\b(?:not|no|never|non|without|avoid|prohibit)(?:[ -]+(?:(?!only\b|just\b|merely\b|simply\b)\w+[ -]+){0,5}|$)$/i.test(before);
      (negated?negative:positive).push(clause);
    }
  }
  return { positive:unique(positive), negative:unique(negative) };
}

function includedItemStatements(description: string, field: string, key: string) {
  const subjects:Record<string,string>={adapter:"(?:power[ -])?adapter|power supply",bulb:"(?:light[ -])?bulb",plug:"(?:mains[ -])?plug",lid:"lid",cable_included:"(?:USB[ -]?C[ -])?cable",wall_charger:"wall[ -]charger"};
  const subject=own(subjects,key)||escapeRegExp(key.replace(/_/g," "));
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
function predicateAssertions(product: ProductObservation, variant: VariantObservation, key: string, wanted: string): PredicateAssertions {
  const description = variantVisibleText(product, variant);
  const consistencyKeys: Record<string, string> = { "dishwasher safe": "dishwasher", "microwave safe": "microwave", vegan: "material", adjustable: "adjustability", foldable: "foldability", bathroom: "intended_use", bathrooms: "intended_use" };
  const subjectKey = key === "consistency" ? own(consistencyKeys, predicateTerms(wanted)) || wanted.replace(/ /g, "_") : key==="care"&&/^(?:dishwasher|microwave)(?: safe)?$/.test(predicateTerms(wanted))?predicateTerms(wanted).split(" ")[0]:key;
  const field = variantAttribute(product, variant, subjectKey);
  if (["adapter", "bulb", "plug","lid","cable_included","wall_charger"].includes(subjectKey) && predicateTerms(wanted) === "included") return polarity(includedItemStatements(description,field,subjectKey),"included",true);
  const result=polarity(description,wanted);
  if(predicateTerms(wanted)==="present") {
    const literal=subjectKey.replace(/_/g," "),truth=booleanFact(field),values=polarity(field,literal,true);
    if(truth!==undefined)(truth?result.positive:result.negative).push(field);
    result.negative.push(...values.negative);
    if(/\b(?:built[ -]in|included|integrated|present|provided|with)\b/i.test(field))result.positive.push(...values.positive);
    return result;
  }
  const booleanSubject=["pockets","waterproof","dishwasher","microwave","adjustability","foldability","leakproof","water_resistant","water_resistance","pet_safe","detachable_spout","lining","rechargeable","replaceable_battery","oven_safe"].includes(subjectKey)||fieldKey(subjectKey)===fieldKey(wanted);
  for(const value of field.split(/;\s*/).filter(Boolean)) {
    const truth=booleanSubject?booleanFact(value):undefined;
    if(truth!==undefined)(truth?result.positive:result.negative).push(value);
    else {const assertions=polarity(value,wanted,true);result.positive.push(...assertions.positive);result.negative.push(...assertions.negative);}
  }
  if(["care","machine_wash"].includes(subjectKey)&&/machine[ _-]wash/.test(wanted)&&/(?:hand[ -]wash|dry[ -]clean)\s+only/i.test(field))result.negative.push(field);
  if(subjectKey==="sleeve_length"&&/^(?:long|short) sleeve$/.test(predicateTerms(wanted))){const length=predicateTerms(wanted).split(" ")[0],other=length==="long"?"short":"long";if(new RegExp(`^${length}(?:[ -]sleeves?)?$`,"i").test(field.trim()))result.positive.push(field);if(new RegExp(`^(?:${other}(?:[ -]sleeves?)?|sleeveless|no sleeves)$`,"i").test(field.trim()))result.negative.push(field);}
  if(subjectKey==="material"&&/\bvegan\b/i.test(wanted)&&/\b(?:leather|wool|silk|cashmere|fur|suede)\b/i.test(field)&&!/\b(?:no|not|without|faux|synthetic|imitation)\s+(?:\w+\s+){0,2}(?:leather|wool|silk|cashmere|fur|suede)\b/i.test(field))result.negative.push(field);
  return {positive:unique(result.positive),negative:unique(result.negative)};
}

function literalPredicateAssertions(product:ProductObservation,variant:VariantObservation,wanted:string):PredicateAssertions {
  const result=polarity(variantVisibleText(product,variant),wanted),target=words(predicateTerms(wanted)),tokens=target.split(" ").filter(Boolean);
  for(const [key,value] of Object.entries(variant.attributes)) {
    if(["description","visiblefacts","price","availability","stock","sku","reference"].includes(fieldKey(key))||qualifiedUniversal(value))continue;
    const name=words(key),actual=words(value),truth=booleanFact(value);
    if(name===target&&truth!==undefined){(truth?result.positive:result.negative).push(`${key}: ${value}`);continue;}
    const nameTokens=tokens.filter(token=>contains(name,token)),valueTokens=tokens.filter(token=>contains(actual,token));
    if(!nameTokens.length||!valueTokens.length||!tokens.every(token=>contains(name,token)||contains(actual,token)))continue;
    const assertions=polarity(value,wanted,true),negative=assertions.negative.length>0||/^\s*(?:no|not|without|never)\b/i.test(value);
    (negative?result.negative:result.positive).push(`${key}: ${value}`);
  }
  return {positive:unique(result.positive),negative:unique(result.negative)};
}
function manufactureStatements(product:ProductObservation,variant:VariantObservation,knowledge:KnowledgeGraph) {
  const refs=displayEvidence(variant,knowledge,product).map(source=>source.id),rows:Array<{country:string;evidenceIds:string[]}>=[];
  for(const [key,value] of Object.entries(variant.attributes))if(["countryofmanufacture","manufacturingcountry","madein","manufacturedin"].includes(fieldKey(key))&&!/unknown|not (?:stated|specified|provided|published)|depending|varies|batch/i.test(value))rows.push({country:value.trim(),evidenceIds:refs});
  const sources=[{text:variantVisibleText(product,variant),evidenceIds:refs},...additionalPublicStatements(product,variant,knowledge)];
  for(const source of sources)for(const clause of source.text.split(/\n|;|\.(?!\d)/)) {
    if(/depending|varies|by batch|some (?:items|products|variants)|selected (?:items|products)/i.test(clause))continue;
    const marker=/\b(?:hand[ -]?made|made|manufactured|produced)\s+in\s+([^,;.!?()\n]+)/i.exec(clause);if(!marker)continue;
    const prefix=words(clause.slice(0,marker.index)).replace(/\s+(?:is|are|was|were|has been|have been)$/,""),subject=prefix.replace(/^(?:this|the|our|a|an)\s+/,"");
    if(prefix&&!/^(?:it|this|the product|this product|our product|this item|our item|the item|each item|each product)$/.test(prefix)&&!sameProductName(subject,product.name)&&(!product.category||subject!==words(product.category)))continue;
    const country=marker[1].split(/\s+(?:by|using|with|for|and (?:assembled|finished|stitched|packed|shipped))\b/i)[0].trim();
    if(country&&!/\d|unknown|unspecified|not (?:stated|specified|provided|published)/i.test(country))rows.push({country,evidenceIds:source.evidenceIds});
  }
  return [...new Map(rows.map(row=>[words(row.country),row])).values()];
}
function scopeApplies(r: Requirement, product: ProductObservation, variant: VariantObservation) {
  return (!r.scope?.product || sameProductName(product.name,r.scope.product) || contains(product.name, r.scope.product)) && (!r.scope?.variant || selectedOptionMatches(variant,r.scope.variant));
}
function identityRequirement(r:Requirement) { return r.kind==="category"||r.kind==="colour"||["size","selected_option","selected_options","product_query"].includes(r.key||"")||r.kind==="exclusion"&&["colour","color"].includes(r.key||""); }
function identityProductApplies(r:Requirement,product:ProductObservation) { return !r.scope?.product||sameProductName(product.name,r.scope.product)||contains(product.name,r.scope.product); }
function identitySatisfied(r:Requirement,product:ProductObservation,variant:VariantObservation,knowledge:KnowledgeGraph) { return !identityProductApplies(r,product)||productCheck(r,product,variant,knowledge).status==="satisfied"; }
export function currencyBinding(knowledge: KnowledgeGraph): string | undefined {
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
  if(r.key==="cable_connector"&&["attribute","exclusion","information"].includes(r.kind)) {
    const assertions=polarity(description,`${wanted} cable`),connector=new RegExp(`\\bcable(?: connector| type)?\\s*(?:is|:|=)\\s*${escapeRegExp(wanted).replace(/ /g,"[ -]")}\\b`,"i");
    for(const clause of description.split(/\n|;|\.(?!\d)/))if(connector.test(clause))assertions.positive.push(clause);
    for(const [key,part] of Object.entries(variant.attributes)) {
      if(!/\bcable\b/i.test(words(key))||/\b(?:port|device input|charging socket)\b/i.test(words(key))||booleanFact(part)===false)continue;
      if(contains(key,wanted)&&booleanFact(part)===true)assertions.positive.push(`${key}: ${part}`);
      else {const typed=polarity(part,wanted,true);assertions.positive.push(...typed.positive.map(text=>`${key}: ${text}`));assertions.negative.push(...typed.negative.map(text=>`${key}: ${text}`));}
    }
    if(assertions.positive.length&&assertions.negative.length)return check(r,"conflict",`Conflicting selected-cable connector statements: ${[...assertions.positive,...assertions.negative].join(" / ")}`,refs);
    if(!assertions.positive.length&&!assertions.negative.length)return check(r,"unknown",`The selected cable's ${wanted} connector was not established; the device charging port cannot supply the cable type.`,refs);
    const actual=assertions.positive.length>0,negative=r.kind==="exclusion"||r.operator==="not";
    return check(r,r.kind==="information"?"satisfied":actual!==negative?"satisfied":"failed",`${r.kind==="information"?actual!==negative?"Yes. ":"No. ":""}The selected cable statements ${actual?"establish":"negate"} ${wanted}: ${[...assertions.positive,...assertions.negative].join(" / ")}`,refs);
  }
  if(value&&qualifiedUniversal(value))return check(r,"unknown",`The published ${r.key||r.kind} wording qualifies its option scope; it does not establish this selected option’s fact.`,refs);
  if (["attribute", "exclusion", "information"].includes(r.kind) && /^(?:unknown|unverified|not (?:specified|provided|published)|unspecified)\b/i.test(value)) return check(r, "unknown", `The selected-variant ${r.key || r.kind} field is explicitly unknown or unverified.`, refs);
  if((r.kind==="price"||r.kind==="availability"||r.kind==="information"&&(["price","availability"].includes(r.key||"")||r.key==="consistency"&&["price","availability"].includes(String(r.value))))) {
    const field=r.kind==="availability"||r.key==="availability"||r.value==="availability"?"availability":"price",facts=publicCommercialFacts(product,variant,knowledge,field),values=unique(facts.map(fact=>fact.value)),citations=unique([...refs,...facts.flatMap(fact=>fact.evidenceIds)]);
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
  if(r.key==="country_of_manufacture"&&["attribute","exclusion","information"].includes(r.kind)) {
    const statements=manufactureStatements(product,variant,knowledge),citations=unique([...refs,...statements.flatMap(statement=>statement.evidenceIds)]);
    if(statements.length>1)return check(r,"conflict",`The selected option has differing explicit manufacture-country statements: ${statements.map(statement=>statement.country).join(" / ")}. Design and shipping locations were not used.`,citations);
    if(!statements.length)return check(r,"unknown","An explicit manufacture-country statement was not established for this selected option; design, dispatch and shipping locations cannot supply it.",refs);
    const actual=statements[0].country,matches=contains(actual,wanted),query=r.kind==="information";
    const asksValue=r.operator!=="exists"&&!["country","country of manufacture","country_of_manufacture"].includes(wanted);
    return check(r,query?"satisfied":(r.kind==="exclusion"?!matches:matches)?"satisfied":"failed",query?(asksValue?`${matches?"Yes":"No"}. `:"")+`Explicit manufacture country: ${actual}; design and shipping locations remain separate.`:`The selected option's explicit manufacture country is ${actual}; requested ${r.kind==="exclusion"?"not ":""}${wanted}.`,citations);
  }
  if(r.key==="literal_predicate"&&["attribute","exclusion","information"].includes(r.kind)) {
    const assertions=literalPredicateAssertions(product,variant,wanted),positive=assertions.positive.length>0,negative=assertions.negative.length>0;
    if(positive&&negative)return check(r,"conflict",`Opposing selected-option statements concern the requested literal condition ${wanted}; neither source was discarded.`,refs);
    if(!positive&&!negative)return check(r,"unknown",`The current interpretation did not establish the literal requested condition ${wanted} from a selected statement or explicit field/value relation; this does not prove that the merchant omitted a fact.`,refs);
    const desiredNegative=r.kind==="exclusion"||r.operator==="not",answer=(positive!==desiredNegative)?"Yes":"No",pass=desiredNegative?negative:positive;
    return check(r,r.kind==="information"||pass?"satisfied":"failed",`${answer}. A selected statement or explicit field/value relation ${negative?"negates":"establishes"} ${wanted}.`,refs);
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
      if(["selected_option","colour","color"].includes(r.key||"")) {
        const actual=r.key==="selected_option"?Object.values(variant.options):Object.entries(variant.options).filter(([key])=>/colou?r|shade|finish/i.test(key)).map(([,value])=>value);
        const excluded=r.key==="selected_option"?selectedOptionMatches(variant,wanted):actual.some(value=>contains(value,wanted));
        return check(r,actual.length?excluded?"failed":"satisfied":"unknown",actual.length?`The selected native option ${actual.join(" / ")} ${excluded?"matches":"does not match"} excluded ${wanted}; unselected choices are not facts about this option.`:"A selected native option is needed to apply this literal option exclusion.",refs);
      }
      const assertions = predicateAssertions(product, variant, r.key || "", wanted);
      const narrowMaterial = r.key === "material" && Object.entries(variant.attributes).some(([key, part]) => /^(?:outer|shell|lining|fibre|fiber|fabric|trim|upper|sole)\b/i.test(key) && normalized(part) === normalized(variant.attributes.material || variant.attributes.composition || value));
      const wholeDescription = polarity(description, wanted), explicitVeganProduct = wanted === "leather" && polarity(description, "vegan").positive.length;
      if (narrowMaterial && !wholeDescription.negative.length && !explicitVeganProduct) assertions.negative = [];
      if (explicitVeganProduct && !assertions.negative.length) assertions.negative.push("The whole product is explicitly described as vegan.");
      const primary=variant.attributes.material || variant.attributes.composition || "",family=(text:string)=>{
        const clean=normalized(text).replace(/^(?:recycled|pure|solid|100\s*%)\s+/,"");
        const types:Record<string,string>={plastic:"plastic",polypropylene:"plastic",polyethylene:"plastic",polycarbonate:"plastic",abs:"plastic",ceramic:"ceramic",terracotta:"ceramic",porcelain:"ceramic",stoneware:"ceramic",glass:"glass",wood:"wood",bamboo:"wood",oak:"wood",beech:"wood",pine:"wood",metal:"metal",steel:"metal","stainless steel":"metal","cast iron":"metal",aluminium:"metal",aluminum:"metal",copper:"metal",brass:"metal"};
        return own(types,clean);
      };
      if(r.key==="material")for(const [component,part] of Object.entries(variant.attributes))if(/^(?:material|composition|outer|shell|lining|fibre|fiber|fabric|trim|upper|sole|coating|body)\b/i.test(component)) assertions.positive.push(...polarity(part,wanted,true).positive);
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
        const matches = sameProductName(product.name,wanted)||tokens.every(token => contains(actual, token) || (own(categoryAliases, token) || Object.values(categoryAliases).find(aliases => aliases.includes(token)) || []).some(alias => contains(actual, alias)));
        return check(r, matches ? "satisfied" : "failed", matches ? `The visible product identity and selected options match the requested literal product terms “${wanted}”.` : `The selected product/options do not establish every requested literal term in “${wanted}”.`, refs);
      }
      if (r.key === "selected_option") {
        const matches = selectedOptionMatches(variant,wanted);
        return check(r, matches ? "satisfied" : Object.keys(variant.options).length ? "failed" : "unknown", matches ? `The selected public option explicitly matches “${wanted}”.` : `The requested literal option “${wanted}” was not selected or not stated.`, refs);
      }
      if(r.key==="selected_options") {
        const allowed=Array.isArray(r.value)?r.value:[String(r.value)],matches=allowed.some(option=>selectedOptionMatches(variant,option));
        return check(r,matches?"satisfied":Object.keys(variant.options).length?"failed":"unknown",matches?`The selected native combination belongs to the requested allowed option set: ${allowed.join(" / ")}.`:`The selected combination is outside the requested allowed option set: ${allowed.join(" / ")}.`,refs);
      }
      if(r.key==="shape"&&value)return check(r,contains(value,wanted)?"satisfied":"failed",`The selected option explicitly states shape “${value}”; requested “${wanted}”.`,refs);
      if (r.key === "size") {
        const sizes: Record<string, string> = { xs: "extra small", s: "small", m: "medium", l: "large", xl: "extra large", xxl: "extra extra large" }, expected = normalized(wanted), actual = unique([...(value ? value.split(/\s*[/|,;—–:]\s*/).map(normalized) : []),...scopedTokens(variant)].map(token=>token.match(/^(extra extra small|extra small|extra extra large|extra large|small|medium|large|xxxs|xxs|xs|s|m|l|xl|xxl|xxxl)(?=$|[ :—–])/i)?.[1]||token).filter(token=>own(sizes,token)||Object.values(sizes).includes(token)||value&&/^\d{1,3}$/.test(token)));
        const matches = actual.some(token => token === expected || own(sizes, token) === expected || own(sizes, expected) === token);
        return check(r, !actual.length ? "unknown" : matches ? "satisfied" : "failed", actual.length ? `Selected option explicitly names ${actual.join(" / ")}; no measurement is inferred from the label.` : "A selected named size was not visible.", refs);
      }
      const key = r.key === "care" && /dishwasher|microwave/i.test(wanted) ? /dishwasher/i.test(wanted) ? "dishwasher" : "microwave" : r.key || "";
      const assertions = predicateAssertions(product, variant, key, wanted);
      if (assertions.positive.length && assertions.negative.length) return check(r, "conflict", `Conflicting visible ${predicateTerms(wanted)} statements: “${assertions.positive[0]}” / “${assertions.negative[0]}”.`, refs);
      if (assertions.negative.length) return check(r, "failed", `The visible selected product/variant information explicitly negates ${wanted}: “${assertions.negative[0]}”.`, refs);
      if (!assertions.positive.length) return check(r, "unknown", `No explicit selected product/variant ${key || r.kind} statement establishes ${wanted}; related wording or absence alone is insufficient.`, refs);
      return check(r, "satisfied", `Visible selected product/variant ${key || r.kind} wording establishes ${wanted}.`, refs);
    }
    case "information": {
      if(typeof r.value==="number"&&r.unit){const answer=numericCheck(r,product,variant,knowledge);return ["satisfied","failed"].includes(answer.status)?check(r,"satisfied",`${answer.status==="satisfied"?"Yes":"No"}. ${answer.reason}`,answer.evidenceIds):answer;}
      if(r.key==="availability"){const availability=scopedAvailability(variant,knowledge),answer=availability===(r.value===false?"sold_out":"available");return check(r,availability==="unknown"?"unknown":"satisfied",availability==="unknown"?"The selected option’s public availability was not established.":`${answer?"Yes":"No"}. The selected option is publicly displayed as ${availability}; this is an information answer, not a claim of purchase qualification or internal sellable stock.`,refs);}
      if(r.key==="price"&&typeof r.value==="number") {
        const money=scopedPrice(variant,knowledge,product),currency=r.currency||currencyBinding(knowledge);
        if(money&&currency&&money.currency!==currency)return check(r,"unknown","The requested monetary comparison needs a common currency; no exchange rate or No answer was guessed.",money.evidenceIds);
        const answer=productCheck({...r,kind:"price"},product,variant,knowledge);
        return ["satisfied","failed"].includes(answer.status)?check(r,"satisfied",`${answer.status==="satisfied"?"Yes":"No"}. ${answer.reason}`,answer.evidenceIds):answer;
      }
      if(r.key!=="consistency"&&r.operator!=="exists"&&(typeof r.value==="string"||typeof r.value==="boolean")) {
        const target=typeof r.value==="boolean"?(r.key||"").replace(/_/g," "):wanted,assertions=predicateAssertions(product,variant,r.key||"",target);
        if(assertions.positive.length&&assertions.negative.length)return check(r,"conflict",`Opposing selected-option claims concern ${target}: “${assertions.positive[0]}” / “${assertions.negative[0]}”. Neither source was discarded.`,refs);
        if(!assertions.positive.length&&!assertions.negative.length)return check(r,"unknown",`The selected statement and typed field/value relations did not establish an answer about ${target}; a different material or another property cannot supply it.`,refs);
        const actualPositive=assertions.positive.length>0,desiredNegative=r.operator==="not"||r.value===false;
        return check(r,"satisfied",`${actualPositive!==desiredNegative?"Yes":"No"}. The selected public statements explicitly ${actualPositive?"establish":"negate"} ${target}; this answers the question without declaring the option purchasable.`,refs);
      }
      if (r.key === "consistency") {
        const assertions=numericAssertions(product,variant,String(r.value),knowledge),pair=numericDisagreement(assertions),quantities=assertions.filter(value=>value.role!=="not");
        if(pair)return check(r,"conflict",`Conflicting selected-variant ${r.value} statements: ${pair.map(value=>`${value.source}: ${value.text}`).join(" / ")}.`,unique([...refs,...pair.flatMap(value=>value.evidenceIds)]));
        if(new Set(quantities.map(value=>value.context||"unqualified")).size>1)return check(r,"unknown","The cited numeric statements describe different operating contexts; their difference is not an established contradiction or unqualified agreement.",unique([...refs,...quantities.flatMap(value=>value.evidenceIds)]));
        if(quantities.length>1 && quantities.some(value=>compareMeasure(value.min,value.unit,quantities[0].min,quantities[0].unit)===undefined))return check(r,"unknown",`The ${r.value} statements use incomparable units; no agreement or value was inferred.`,refs);
        if(quantities.length&&r.sourceScope==="cross_source"&&new Set(unique(quantities.flatMap(value=>value.evidenceIds)).map(id=>evidenceDocumentKey(id,knowledge)).filter(Boolean)).size<2)return check(r,"unknown",`A second source-bound ${r.value} statement has not been inspected; repeated values on one page do not prove cross-source consistency.`,unique([...refs,...quantities.flatMap(value=>value.evidenceIds)]));
        if(quantities.length)return check(r,"satisfied",`Current source-bound ${r.value} numeric statements agree within the inspected scope; unvisited sources remain unknown.`,unique([...refs,...quantities.flatMap(value=>value.evidenceIds)]));
        const internal = observedConflict(product, variant, knowledge).filter(source => /^(?:price|cost|currency)$/i.test(wanted) ? ["price", "priceminor", "currency"].includes(fieldKey(source.field || "")) : /^(?:stock|availability)$/i.test(wanted) ? ["availability", "stock", "available", "availabletosell"].includes(fieldKey(source.field || "")) : true);
        if (internal.length) return check(r, "conflict", "Current exact-variant public and authorized merchant facts disagree; both source sets are retained.", [...refs, ...internal.map(source => source.id)]);
        const terms = /^(?:product statements|all|information|statements)$/i.test(wanted) ? unique(["pockets", "waterproof", "dishwasher safe", "microwave safe", "machine wash", "leakproof", "vegan", "adjustable", ...Object.keys(variant.attributes).filter(key => ["intended use", "use"].includes(key)).flatMap(key => String(variant.attributes[key]).match(/bathrooms?|outdoors?|indoors?/gi) || [])]) : [wanted];
        const pairs = terms.map(term => ({ term, ...predicateAssertions(product, variant, r.key || "", term) }));
        const conflict = pairs.find(pair => pair.positive.length && pair.negative.length);
        if (conflict) return check(r, "conflict", `Conflicting visible ${conflict.term} statements: “${conflict.positive[0]}” / “${conflict.negative[0]}”.`, refs);
        const present = pairs.some(pair => pair.positive.length || pair.negative.length);
        return check(r, present ? "satisfied" : "unknown", present ? "The inspected current statements for the requested field supplied no contradictory pair; unvisited sources remain unknown." : "The requested consistency comparison lacks an identifiable supported predicate; no absence-of-conflict claim was made.", refs);
      }
      if (["adapter", "bulb", "plug","lid","cable_included","wall_charger"].includes(r.key || "")) {
        const assertions=polarity(includedItemStatements(description,value,r.key!),"included",true);
        if(assertions.positive.length&&assertions.negative.length)return check(r,"conflict",`Conflicting selected-variant ${r.key} inclusion statements prevent a definite answer; both published sources are retained.`,refs);
        if(assertions.positive.length||assertions.negative.length)return check(r,"satisfied",`The selected-variant ${r.key} is explicitly ${assertions.negative.length?"not included":"included"}; a negative answer remains available information.`,refs);
        return check(r,"unknown",`An explicit selected-variant ${r.key} inclusion answer was not established; another item's status cannot supply it.`,refs);
      }
      if (["pockets", "dishwasher", "microwave", "waterproof", "foldability", "adjustability", "leakproof", "water_resistance", "water_resistant", "pet_safe", "detachable_spout","lining","rechargeable","replaceable_battery","oven_safe"].includes(r.key || "")) {
        const term = r.key === "dishwasher" || r.key === "microwave" ? `${r.key} safe` : r.key === "foldability" ? "foldable" : r.key === "adjustability" ? "adjustable" :r.key==="lining"?"lined": r.key === "pet_safe"?"pet safe":r.key === "water_resistance"||r.key === "water_resistant"?"water resistant":r.key!.replace(/_/g," ");
        const assertions = predicateAssertions(product, variant, r.key!, term);
        if (assertions.positive.length && assertions.negative.length) return check(r, "conflict", `Conflicting visible ${term} statements prevent an unqualified answer.`, refs);
        if (assertions.positive.length || assertions.negative.length) return check(r, "satisfied", `${assertions.negative.length?"No":"Yes"}. An explicit selected-variant ${term} answer was visible; a negative answer remains available information.`, refs);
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
    case "unknown": return check(r,["restricted_action","external_calculation"].includes(r.key||"")?"unsupported":"unknown",r.key==="restricted_action"?"The requested action exceeds the authorized public read-only inspection.":r.key==="external_calculation"?"This exact external calculation requires separate authorized usage, tariff, baseline or outcome evidence; public product display alone cannot establish it.":`The current interpreter has not resolved this requested clause: ${wanted}. This is an interpretation limitation; it does not establish that merchant information is absent.`, []);
    default: return check(r, "satisfied", "This requirement is evaluated across the observed page graph.", []);
  }
}
const returnInformationKeys=["returns","return_eligibility","return_window","return_postage"];
const returnConditions=/\b(?:unused|unworn|unopened|worn|washed|used|opened|faulty|defective|damaged|personalised|personalized|final[ -]sale)\b/gi;
function policyConditions(text:string) { return unique((words(text).match(returnConditions)||[]).map(value=>value.replace(/-/g," "))); }
function policyMethodApplies(text:string,request:string) {
  const methods=unique(text.match(/\b(?:standard|express|economy|priority|overnight|courier|in[ -]store|drop[ -]off)\b/gi)||[]);
  return methods.every(method=>contains(request,method));
}
function policyInformation(r:Requirement,knowledge:KnowledgeGraph,refs:string[]):RequirementCheck {
  const key=r.kind==="purchase_readiness"?"returns":r.key||"returns",returnPolicy=returnInformationKeys.includes(key),policies=knowledge.policies.filter(policy=>returnPolicy?policy.kind==="returns"||/\breturns?|refund\b/i.test(policy.text):key==="shipping"||key==="shipping_charge"?policy.kind==="shipping"||/\bshipping|delivery|dispatch\b/i.test(policy.text):/warranty|guarantee/i.test(policy.text));
  const rows=policies.flatMap(policy=>{const lines=policy.text.split(/\n/).map(line=>line.trim()).filter(Boolean),joined:string[]=[];for(let index=0;index<lines.length;index++){if(/^(?:returns?|return (?:window|period|postage|shipping|eligibility|label)|shipping (?:charge|cost)|delivery (?:charge|cost))[.:]?$/i.test(lines[index])&&lines[index+1])joined.push(`${lines[index]}: ${lines[++index]}`);else joined.push(lines[index]);}return joined.join("\n").split(/\n|;|\.(?!\d)|\b(?:but|while|whereas)\b/i).map(text=>({policyId:policy.id,policyTitle:policy.title,text:text.trim(),evidenceIds:evidenceFor(policy.evidenceIds,knowledge).filter(source=>source.kind==="browser_display").map(source=>source.id)}));}).filter(row=>row.text&&row.evidenceIds.length);
  const condition=words(r.query?.condition||""),conditionPattern=condition?new RegExp(`\\b${escapeRegExp(condition).replace(/ /g,"\\s+")}\\b`,"i"):undefined;
  const subject=r.scope?.product,last=subject&&words(subject).split(" ").at(-1);
  const subjectApplies=(text:string)=>!subject||contains(text,subject)||Boolean(last&&contains(text,last))||/\b(?:items?|products?|purchases?|goods|merchandise|orders?)\b/i.test(text);
  const knownOtherSubject=(text:string)=>Boolean(subject&&knowledge.products.some(product=>!sameProductName(product.name,subject)&&contains(text,product.name))&&!contains(text,subject));
  const scopedRows=rows.filter(row=>!knownOtherSubject(row.policyTitle)&&!knownOtherSubject(row.text));
  const applicablePolicies=new Set(scopedRows.filter(row=>{
    if(!conditionPattern)return true;
    const titleConditions=policyConditions(row.policyTitle);if(titleConditions.length&&!conditionPattern.test(words(row.policyTitle)))return false;
    const peers=scopedRows.filter(peer=>peer.policyId===row.policyId),conditional=peers.filter(peer=>policyConditions(peer.text).length&&/\b(?:returns?|returned|returnable|eligible|accepted|must be)\b/i.test(peer.text));
    return !conditional.length||conditional.some(peer=>conditionPattern.test(words(peer.text))&&subjectApplies(peer.text));
  }).map(row=>row.policyId));
  const relevant=conditionPattern?scopedRows.filter(row=>applicablePolicies.has(row.policyId)&&(!policyConditions(row.text).length||conditionPattern.test(words(row.text)))):scopedRows;
  const references=(values:Array<{evidenceIds:string[]}>)=>unique(values.flatMap(value=>value.evidenceIds));
  if(key==="return_eligibility") {
    if(!condition) {
      const unconditional=scopedRows.filter(row=>(subject?contains(row.text,subject):/\b(?:all|every|any) (?:items?|products?|purchases?|goods|merchandise)\b/i.test(row.text))&&!/\b(?:unless|except|if|when|provided|unworn|unused|unopened|worn|washed|used|opened|faulty|damaged|defective)\b/i.test(row.text));
      const negative=unconditional.filter(row=>/\b(?:cannot|can't|may not|non[ -]returnable|final[ -]sale|no returns|not (?:be )?(?:returned|returnable|eligible|accepted))\b/i.test(row.text));
      const positive=unconditional.filter(row=>!negative.includes(row)&&/\b(?:(?:can|may) (?:be )?returned|returns? (?:are )?accepted|returnable)\b/i.test(row.text));
      if(negative.length&&positive.length)return check(r,"conflict","Unconditional published return clauses give opposing answers for the named product.",references([...negative,...positive]));
      const answer=negative.length?negative:positive;
      if(answer.length)return check(r,"satisfied",`${negative.length?"No":"Yes"}. The public policy explicitly ${negative.length?"excludes":"accepts"} returns for ${subject||"all products"}: ${answer.map(row=>row.text).join(" / ")}`,references(answer));
      return check(r,"unknown","No unconditional return-eligibility answer for the named product was established; an item condition may be needed to apply the published policy.",refs);
    }
    const unresolvedException=(text:string)=>/\b(?:unless|except|depending|subject to|provided that|only if|or|not only)\b/i.test(text);
    const scoped=relevant.filter(row=>subjectApplies(row.text)&&!unresolvedException(row.text));
    const incompatible:Record<string,string[]>={worn:["unused","unworn"],used:["unused"],opened:["unopened"]};
    const prerequisite=scopedRows.filter(row=>subjectApplies(row.text)&&!unresolvedException(row.text)&&(!policyConditions(row.policyTitle).length||conditionPattern?.test(words(row.policyTitle)))&&(own(incompatible,condition)||[]).some(required=>new RegExp(`\\b(?:must (?:be |remain )?${required}|(?:returns? (?:are )?(?:accepted|allowed|eligible) (?:for )?)?only ${required}|${required} (?:items?|products?|goods) only)\\b`,"i").test(row.text)));
    const negative=[...new Set([...scoped.filter(row=>/\b(?:cannot|can't|may not|non[ -]returnable|final sale|no returns|not (?:be )?(?:returned|returnable|eligible|accepted))\b/i.test(row.text)),...prerequisite])];
    const positive=scoped.filter(row=>!negative.includes(row)&&/\b(?:(?:can|may) (?:be )?returned|returns? (?:are )?accepted|eligible|returnable|accepted (?:for|within))\b/i.test(row.text));
    if(negative.length&&positive.length)return check(r,"conflict","The applicable published return-eligibility clauses give opposing answers for the same item condition.",references([...negative,...positive]));
    const answer=negative.length?negative:positive;if(!answer.length)return check(r,"unknown",`An applicable public return-eligibility answer for condition ${r.query?.condition} was not established; a generic policy link does not answer it.`,refs);
    return check(r,"satisfied",`${negative.length?"No":"Yes"}. The public return policy ${negative.length?"excludes":"accepts"} returns for ${r.query?.condition}: ${answer.map(row=>row.text).join(" / ")}`,references(answer));
  }
  if(["return_window","return_postage"].includes(key)&&condition){const eligibility=policyInformation({...r,key:"return_eligibility",value:"eligibility",operator:"exists"},knowledge,refs);if(eligibility.status==="conflict")return eligibility;if(eligibility.status==="satisfied"&&/^No\./.test(eligibility.reason))return check(r,"satisfied",`Not applicable for the stated item condition. ${eligibility.reason}`,eligibility.evidenceIds);}
  if(key==="return_window") {
    const windows=relevant.filter(row=>!/\b(?:shipping|dispatch|delivery time)\b/i.test(row.text)).flatMap(row=>{
      const matches=[...row.text.matchAll(/(?:within|up to|for|(?:return(?:s)? )?(?:window|period)\s*(?:is|of|:)?)\s*(\d+)\s*(days?|hours?)\b|\b(\d+)[ -](days?|hours?)\s+return(?:s| window| period)?\b/gi)];
      return matches.map(match=>({...row,value:Number(match[1]||match[3]),unit:/hour/i.test(match[2]||match[4])?"h":"day"}));
    });
    const uniqueWindows=unique(windows.map(row=>String(row.value*(row.unit==="day"?24:1))));
    if(uniqueWindows.length>1)return check(r,"unknown","The published return windows vary by condition; a single applicable window has not been established.",references(windows));
    if(!windows.length)return check(r,"unknown","A numeric public return window for the requested condition was not established.",refs);
    const actual=windows[0],requested=typeof r.value==="number"?r.value*(/^(?:day|days)$/i.test(r.unit||"")?24:1):undefined,actualHours=actual.value*(actual.unit==="day"?24:1);
    return check(r,"satisfied",`${requested===undefined?"":actualHours>=requested?"Yes. ":"No. "}The applicable published return window is ${actual.value} ${actual.unit==="day"?"days":"hours"}: ${actual.text}`,references(windows));
  }
  if(key==="return_postage") {
    const postageRows=relevant.filter(row=>policyMethodApplies(row.text,r.sourceText));
    if(/\b(?:charge|fee|amount|cost)\b/i.test(String(r.value))) {
      const charges=postageRows.filter(row=>/\b(?:return postage|return shipping|return[ -]label|return fee|return charge)\b/i.test(row.text)).flatMap(row=>{
        if(/\b(?:free returns?|free return[ -](?:postage|shipping|label)|return[ -](?:postage|shipping|label) (?:is )?free|no return[ -](?:fee|charge))\b/i.test(row.text))return [{...row,fee:0,currency:undefined as string|undefined}];
        const amounts=[...row.text.matchAll(/(?:₹|Rs\.?|INR|USD|EUR|GBP|£|€|\$)\s*\d(?:[\d,.]*\d)?\s*(?:USD|INR|EUR|GBP)?/gi)].map(match=>explicitMoneyLiteral(match[0].trim())).filter((value):value is NonNullable<ReturnType<typeof explicitMoneyLiteral>>=>Boolean(value));
        return amounts.length===1?[{...row,fee:amounts[0].amountMinor,currency:amounts[0].currency||currencyBinding(knowledge)}]:[];
      });
      if(!charges.length)return check(r,"unknown","The policy may identify who pays, but an explicit applicable return-postage or label charge was not established; payer identity does not supply an amount.",refs);
      if(new Set(charges.map(charge=>`${charge.currency||"unbound"}:${charge.fee}`)).size>1)return check(r,"unknown","The published return charges vary by condition; one applicable exact charge has not been established.",references(charges));
      const answer=charges[0];if(answer.fee&&!answer.currency)return check(r,"unknown","A return-postage amount is displayed but its currency is unbound.",references(charges));
      return check(r,"satisfied",`The explicit public return-postage charge is ${answer.fee===0?"free":`${answer.fee} ${answer.currency} minor units`}: ${answer.text}`,references(charges));
    }
    const clauses=postageRows.filter(row=>/\b(?:returns?|return postage|return shipping|return[ -]label)\b/i.test(row.text)),customer=clauses.filter(row=>/\b(?:customers?|buyers?|shoppers?|you)\b.{0,55}\b(?:pay|pays|paid|responsible|expense|cost)\b|\b(?:at your|at the customer.s) (?:cost|expense)\b|\b(?:paid|covered) by (?:the )?(?:customers?|buyers?|shoppers?|you)\b/i.test(row.text)),merchant=clauses.filter(row=>/\bfree returns?\b|\b(?:we|merchants?|sellers?|stores?)\b.{0,45}\b(?:pay|pays|cover|covers|prepaid)\b|\b(?:paid|covered) by (?:the )?(?:merchant|seller|store|us)\b/i.test(row.text));
    if(customer.length&&merchant.length)return check(r,"unknown","Return-postage responsibility depends on policy conditions; a single applicable payer has not been established.",references([...customer,...merchant]));
    const answer=customer.length?customer:merchant;if(!answer.length)return check(r,"unknown","An explicit applicable return-postage payer was not established in the inspected policy.",refs);
    return check(r,"satisfied",`The public policy assigns return postage to ${customer.length?"the customer":"the merchant / free returns"}: ${answer.map(row=>row.text).join(" / ")}`,references(answer));
  }
  if(key==="shipping"&&r.operator!=="exists") {
    const target=String(r.value),clauses=rows.filter(row=>policyMethodApplies(row.text,r.sourceText)),assertions=polarity(clauses.map(row=>row.text).join("\n"),target);
    if(assertions.positive.length&&assertions.negative.length)return check(r,"conflict",`Opposing public delivery statements concern ${target}: ${[...assertions.positive,...assertions.negative].join(" / ")}`,references(clauses));
    const answer=assertions.negative.length?assertions.negative:assertions.positive,desiredNegative=r.operator==="not";
    if(answer.length)return check(r,"satisfied",`${Boolean(assertions.positive.length)!==desiredNegative?"Yes":"No"}. The public policy ${assertions.negative.length?"does not offer":"offers"} ${target}: ${answer.join(" / ")}`,references(clauses.filter(row=>answer.includes(row.text))));
    return check(r,"unknown",`An explicit applicable public policy answer about ${target} was not established; a generic delivery-policy link cannot supply it.`,refs);
  }
  if(key==="shipping_charge") {
    const modes=unique(rows.flatMap(row=>row.text.match(/\b(?:standard|express|economy|priority|overnight)\b/gi)||[]).map(value=>value.toLowerCase()));
    if(modes.length>1)return check(r,"unknown","The public shipping charge varies by shipping method; the supplied order amount does not select one method.",refs);
    const rules:Array<{fee:number;currency?:string;threshold?:number;operator?:"gte"|"gt"|"lt"|"lte";text:string;evidenceIds:string[]}>=[];
    for(const row of rows) {
      if(/\breturn(?:s| postage| label| shipping)?\b/i.test(row.text))continue;
      const amounts=[...row.text.matchAll(/(?:₹|Rs\.?|INR|USD|EUR|GBP|£|€|\$)\s*\d(?:[\d,.]*\d)?\s*(?:USD|INR|EUR|GBP)?/gi)].map(match=>({match,value:explicitMoneyLiteral(match[0].trim())})).filter((value):value is {match:RegExpExecArray;value:NonNullable<ReturnType<typeof explicitMoneyLiteral>>}=>Boolean(value.value));
      const free=/\b(?:free (?:shipping|delivery|postage|freight)|(?:shipping|delivery|postage|freight) (?:is )?free|no (?:shipping|delivery|postage|freight) charge)\b/i.test(row.text);
      const threshold=amounts.find(amount=>/\b(?:orders?|purchases?)\b.{0,45}(?:over|above|under|below|at least|from|of|up to)\s*$/i.test(row.text.slice(0,amount.match.index)))||(free?amounts.find(amount=>/\b(?:shipping|delivery)\b.{0,35}(?:over|above|at least|from)\s*$/i.test(row.text.slice(0,amount.match.index))):undefined);
      if(free&&!threshold&&amounts.some(amount=>amount.value.amountMinor>0))continue;
      if(!threshold&&amounts.some(amount=>/\b(?:over|above|under|below|at least|from|starting(?: at)?|as low as|up to)\s*$/i.test(row.text.slice(0,amount.match.index))))continue;
      const conditional=threshold&&/\b(?:over|above|under|below|at least|from|of|up to)\s*$/i.exec(row.text.slice(0,threshold.match.index));
      const operator=conditional?/^(?:over|above)$/i.test(conditional[0].trim())?"gt":/^(?:under|below)$/i.test(conditional[0].trim())?"lt":/^up to$/i.test(conditional[0].trim())?"lte":"gte":undefined;
      const fee=free?0:amounts.find(amount=>amount!==threshold)?.value.amountMinor,currency=(threshold?.value.currency||amounts.find(amount=>amount!==threshold)?.value.currency||currencyBinding(knowledge));
      if(fee===undefined||!free&&!/\b(?:shipping|delivery|postage|freight)\b/i.test(row.text))continue;
      rules.push({fee,currency,threshold:threshold?.value.amountMinor,operator,text:row.text,evidenceIds:row.evidenceIds});
    }
    const order=r.query?.orderValueMinor,applicable=rules.filter(rule=>{
      if(rule.currency&&r.currency&&rule.currency!==r.currency)return false;
      if(rule.threshold===undefined)return true;if(order===undefined||!rule.currency||!r.currency)return false;
      return rule.operator==="gt"?order>rule.threshold:rule.operator==="lt"?order<rule.threshold:rule.operator==="lte"?order<=rule.threshold:order>=rule.threshold;
    }),conditional=applicable.filter(rule=>rule.threshold!==undefined),answers=conditional.length?conditional:applicable;
    if(!answers.length)return check(r,"unknown","An exact applicable shipping charge for the stated order amount and currency was not established; eligibility for free shipping alone does not supply an unstated fallback charge.",refs);
    if(new Set(answers.map(rule=>`${rule.currency||"unbound"}:${rule.fee}`)).size>1)return check(r,"conflict","Applicable public shipping-charge rules disagree for the same supplied order amount.",references(answers));
    const answer=answers[0];if(answer.fee!==0&&!answer.currency)return check(r,"unknown","A shipping amount is displayed, but its currency remains unbound.",references(answers));
    return check(r,"satisfied",`The public shipping charge${order===undefined?"":` for the supplied ${order} ${r.currency||"unbound"} minor-unit order`} is ${answer.fee===0?"free":`${answer.fee} ${answer.currency} minor units`}: ${answers.map(rule=>rule.text).join(" / ")}`,references(answers));
  }
  const signals=key==="returns"?/\b(?:\d+\s*(?:day|hour)|non[- ]return|no returns|final sale|return window|unused|receipt|required|refund|eligible|except|exclud)\b/i:key==="shipping"?/\b(?:\d+\s*(?:day|hour)|shipping|delivery|dispatch|postage|freight)\b/i:/warranty|guarantee/i,found=rows.filter(row=>signals.test(row.text));
  return check(r,found.length?"satisfied":"unknown",found.length?`Public ${key} information was located: ${found.map(row=>row.text).join(" / ")}`:`Substantive public ${key} conditions were not established within this inspection.`,found.length?references(found):refs);
}
function globalRequirement(r: Requirement) { return ["comparison", "navigation", "campaign", "purchase_readiness", "discovery"].includes(r.kind) || r.kind === "information" && [...returnInformationKeys,"shipping","shipping_charge","warranty","policy_sources"].includes(r.key || ""); }
function rationalText(numerator:bigint,denominator:bigint) {
  if(denominator<0n){numerator=-numerator;denominator=-denominator;}const whole=numerator/denominator;let remainder=numerator%denominator;if(!remainder)return String(whole);
  let fraction="";for(let i=0;i<9&&remainder;i++){remainder*=10n;fraction+=String(remainder/denominator);remainder%=denominator;}
  return remainder?`${numerator}/${denominator}`:`${whole}.${fraction}`;
}
function comparisonAnswer(r:Requirement,objective:GeneralObjective,knowledge:KnowledgeGraph,members:Array<{product:ProductObservation;variants:VariantObservation[];label:string}>):RequirementCheck|undefined {
  if(members.length<2)return undefined;
  const identity=objective.requirements.filter(requirement=>requirement.hard&&identityRequirement(requirement));
  const groups=members.map(member=>({...member,variants:member.variants.filter(variant=>identity.every(requirement=>identitySatisfied(requirement,member.product,variant,knowledge)))}));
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
  if(r.kind==="information"&&r.key==="policy_sources") {
    const subject=r.scope?.product,products=subject?knowledge.products.filter(product=>words(product.name)===words(subject)):[];
    const productSources=products.flatMap(product=>pages.filter(page=>page.kind==="product"&&(page.status||200)<400&&(page.id===product.pageId||canonical(page.url)===canonical(product.url))).flatMap(page=>evidenceFor(product.evidenceIds,knowledge).filter(source=>source.kind==="browser_display"&&page.evidenceIds.includes(source.id)&&(!source.productId||source.productId===product.id)&&canonical(source.url)===canonical(page.url))));
    const returnSources=knowledge.policies.filter(policy=>policy.kind==="returns").flatMap(policy=>pages.filter(page=>(page.status||200)<400&&canonical(page.url)===canonical(policy.url)).flatMap(page=>evidenceFor(policy.evidenceIds,knowledge).filter(source=>source.kind==="browser_display"&&page.evidenceIds.includes(source.id)&&canonical(source.url)===canonical(page.url))));
    const observed=unique([...productSources,...returnSources].map(source=>source.id)),complete=Boolean(subject&&productSources.length&&returnSources.length);
    return check(r,complete?"satisfied":"unknown",complete?`Inspected the named product page for ${subject} and the public returns policy.`:`The requested inspection of both sources is incomplete: ${productSources.length?"the named product page was observed":"the exact named product page was not established"}; ${returnSources.length?"the returns policy was observed":"the returns policy was not established"}. This inspection limit does not establish missing merchant content.`,observed);
  }
  if (r.kind === "information" || r.kind === "purchase_readiness") return policyInformation(r,knowledge,refs);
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
      const identity=objective.requirements.filter(requirement=>requirement.hard&&identityRequirement(requirement));
      const choices=targets.map(target=>relevant.flatMap(product=>product.variants.map(variant=>({product,variant}))).filter(({product,variant})=>selectedOptionMatches(variant,target)&&identity.every(requirement=>identitySatisfied(requirement,product,variant,knowledge))));
      const matches=choices.map(values=>values.length===1?values[0]:undefined);
      const refs = unique(matches.flatMap(match => match?.variant.evidenceIds || []));
      if(targets.length>=2&&matches.every(Boolean)){const answer=comparisonAnswer(r,objective,knowledge,matches.map((match,index)=>({product:match!.product,variants:[match!.variant],label:`${match!.product.name} · ${targets[index]}`})));if(answer)return answer;}
      return check(r, targets.length >= 2 && matches.every(Boolean) ? "satisfied" : "unknown", matches.every(Boolean) && targets.length >= 2 ? "Every requested literal comparison option was independently observed in its selected public state; option-specific facts remain separately checked." : "Every named comparison option and shared identity constraint must resolve to one independently observed selected combination; unselected mentions and arbitrary defaults are insufficient.", refs);
    }
    const named = knowledge.products.filter(product => normalized(objective.text).includes(normalized(product.name)));
    const targetProducts = targets.map(target => knowledge.products.find(product => { const name = target.replace(/\b(?:small|medium|large|XS|S|M|L|XL|XXL)\b/gi, "").replace(/\s+/g, " ").trim(); return sameProductName(product.name,name) || contains(product.name, name); }));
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
  if(r.kind==="discovery"&&r.key==="enumerate_matches") {
    const identity=objective.requirements.filter(requirement=>requirement.hard&&identityRequirement(requirement)),productIdentity=identity.filter(requirement=>requirement.kind==="category"||requirement.key==="product_query"),relevant=knowledge.products.filter(product=>product.variants.some(variant=>productIdentity.every(requirement=>identitySatisfied(requirement,product,variant,knowledge))));
    const covered=completeCoverage&&pages.every(page=>(page.status||200)<400)&&relevant.length>0&&relevant.every(product=>visibleVariantCoverage(product,knowledge,identity));
    return check(r,covered?"satisfied":"unknown",covered?"Every eligible native option combination in the bounded requested product scope was observed; all qualifying combinations and their individual facts are retained.":"Complete bounded coverage of the requested product and native option combinations was not established; a first qualifying witness cannot complete an all-matches request.",unique(relevant.flatMap(product=>product.evidenceIds)));
  }
  return check(r,"unknown","The current interpreter has no resolved check for this requirement; this does not establish missing merchant information.",[]);
}
function visibleVariantCoverage(product:ProductObservation,knowledge:KnowledgeGraph,identity:Requirement[]=[]) {
  const pages=knowledge.pages.filter(page=>page.id===product.pageId || page.evidenceIds.some(id=>knowledge.evidence.some(source=>source.id===id&&source.productId===product.id)));
  const axisKey=(value:string)=>fieldKey(value).replace(/^colour$/,"color"),keys=unique(product.variants.flatMap(variant=>Object.keys(variant.options).map(axisKey))),axes=new Map<string,Array<{value:string;label:string}>>();
  for(const page of pages)for(const control of page.controls) {
    const key=axisKey(control.fieldName||control.group||control.name);
    if(!control.options?.length||/^(?:quantity|qty|count|sort|order)$/i.test(control.name)||!keys.includes(key))continue;
    const options=control.options.filter(option=>option.value&&!/^(?:choose|select|pick|please)\b/i.test(option.label));
    axes.set(key,[...new Map([...(axes.get(key)||[]),...options].map(option=>[normalized(option.value),option])).values()]);
  }
  const size=(value:string)=>own({s:"small",m:"medium",l:"large",xs:"extra small",xl:"extra large",xxl:"extra extra large"},words(value))||words(value);
  const scopedAxes=[...axes].map(([key,options])=>{
    let values=options;
    for(const requirement of identity.filter(requirement=>identityProductApplies(requirement,product)&&["size","selected_option","selected_options","colour","color"].includes(requirement.key||""))) {
      if(requirement.key==="size"&&!/size/.test(key)||["colour","color"].includes(requirement.key||"")&&!/color|shade|finish/.test(key))continue;
      const targets=Array.isArray(requirement.value)?requirement.value:[String(requirement.value)],matches=(option:{value:string;label:string})=>requirement.key==="size"?size(option.label)===size(String(requirement.value)):targets.some(target=>selectedOptionMatches({id:"coverage-choice",label:option.label,options:{[key]:option.label},attributes:{},availability:"unknown",evidenceIds:[]},target));
      if(options.some(matches))values=values.filter(option=>requirement.kind==="exclusion"||requirement.operator==="not"?!matches(option):matches(option));
    }
    return {key,values};
  });
  let combinations:Array<Array<{key:string;value:string;label:string}>>=[[]];
  for(const axis of scopedAxes){if(combinations.length*axis.values.length>256)return false;combinations=combinations.flatMap(combo=>axis.values.map(value=>[...combo,{key:axis.key,...value}]))}
  return combinations.every(combo=>product.variants.some(variant=>displayEvidence(variant,knowledge,product).length&&combo.every(option=>Object.entries(variant.options).some(([name,value])=>axisKey(name)===option.key&&(words(cleanOption(value))===words(cleanOption(option.label))||normalized(value)===normalized(option.value))))));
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
    return { productId: product.id, variantId: variant.id, name: `${product.name} · ${variant.label}`, checks, qualifies: checks.some(c => c.status !== "not_applicable") && checks.every(c => {const requirement=objective.requirements.find(r=>r.id===c.requirementId)!;if(!requirement.hard)return true;if(identityRequirement(requirement)&&identityProductApplies(requirement,product))return c.status==="satisfied";return c.status==="satisfied"||c.status==="not_applicable";}) };
  }));
  const hardGlobal = globals.filter(c => objective.requirements.find(r => r.id === c.requirementId)?.hard);
  const hardScoped = productRequirements.filter(requirement => requirement.hard && requirement.scope);
  const scopedSuccess = hardScoped.every(requirement => candidates.some(candidate => {
    const product = knowledge.products.find(product => product.id === candidate.productId)!, variant = product.variants.find(variant => variant.id === candidate.variantId)!;
    return candidate.qualifies && scopeApplies(requirement, product, variant) && candidate.checks.find(result => result.requirementId === requirement.id)?.status === "satisfied";
  }));
  const quantified=productRequirements.filter(requirement=>requirement.hard&&requirement.quantifier==="all");
  const identities=productRequirements.filter(requirement=>requirement.hard&&identityRequirement(requirement));
  let universalCounterexample=false,universalSuccess=true;
  for(const requirement of quantified) {
    const possible=candidates.filter(candidate=>{
      const product=knowledge.products.find(product=>product.id===candidate.productId)!,variant=product.variants.find(variant=>variant.id===candidate.variantId)!;
      return scopeApplies(requirement,product,variant)&&!candidate.checks.some(result=>{const identity=objective.requirements.find(value=>value.id===result.requirementId)!;return identity.hard&&identityRequirement(identity)&&identityProductApplies(identity,product)&&["failed","not_applicable"].includes(result.status);});
    });
    const confirmed=possible.filter(candidate=>{const product=knowledge.products.find(product=>product.id===candidate.productId)!;return !candidate.checks.some(result=>{const identity=objective.requirements.find(value=>value.id===result.requirementId)!;return identity.hard&&identityRequirement(identity)&&identityProductApplies(identity,product)&&result.status!=="satisfied";});});
    universalCounterexample ||= confirmed.some(candidate=>["failed","conflict"].includes(candidate.checks.find(result=>result.requirementId===requirement.id)?.status||""));
    const complete=Boolean(options.completeCoverage&&!options.budgetExhausted)&&knowledge.pages.every(page=>(page.status||200)<400)&&confirmed.every(candidate=>visibleVariantCoverage(knowledge.products.find(product=>product.id===candidate.productId)!,knowledge,identities));
    universalSuccess &&= complete&&confirmed.length>0&&confirmed.length===possible.length&&confirmed.every(candidate=>candidate.checks.find(result=>result.requirementId===requirement.id)?.status==="satisfied");
  }
  const globalSuccess = hardGlobal.every(c => c.status === "satisfied") && scopedSuccess && universalSuccess;
  const relevantComparison = candidates.filter(candidate => {const product=knowledge.products.find(product=>product.id===candidate.productId)!;return !candidate.checks.some(result=>{const requirement=objective.requirements.find(requirement=>requirement.id===result.requirementId)!;return requirement.hard&&identityRequirement(requirement)&&identityProductApplies(requirement,product)&&["failed","not_applicable"].includes(result.status);});});
  const comparisonUnresolved = objective.intent === "compare" && relevantComparison.some(candidate => candidate.checks.some(result => ["unknown", "unsupported", "conflict"].includes(result.status)));

  const allChecks = [...globals, ...candidates.flatMap(c => c.checks)];
  const concreteAmbiguities = objective.ambiguities.filter(a => (!a.startsWith("Use the selected product page") || products.length !== 1) && (!a.startsWith("Which currency") || !currencyBinding(knowledge)));
  if(objective.intent==="information"&&productRequirements.some(requirement=>requirement.key==="price"&&requirement.operator==="exists")&&!quantified.length&&!objective.requirements.some(requirement=>requirement.kind==="comparison"||requirement.key==="enumerate_matches")) {
    for(const product of products){const eligible=product.variants.filter(variant=>identities.every(requirement=>identitySatisfied(requirement,product,variant,knowledge))),amounts=eligible.map(variant=>scopedPrice(variant,knowledge,product)),prices=unique(amounts.filter((price):price is NonNullable<typeof price>=>Boolean(price)).map(price=>`${price.currency}:${price.amountMinor}`));if(eligible.length&&(prices.length>1||eligible.length>1&&amounts.some(price=>!price)||!visibleVariantCoverage(product,knowledge,identities))){concreteAmbiguities.push("Clarify the native option combination for this price question; the observed options do not establish one common exact price for the requested subject.");for(const candidate of candidates.filter(candidate=>candidate.productId===product.id))candidate.qualifies=false;}}
  }
  const matching=candidates.filter(candidate=>candidate.qualifies);
  let outcome: InvestigationOutcome;
  if (options.automationError || !knowledge.pages.length) outcome = "inspection_failed";
  else if (knowledge.pages.every(p => (p.status || 200) >= 400)) outcome = "evidence_unavailable";
  else if (objective.intent==="unsupported"||objective.requirements.some(requirement=>requirement.kind==="unknown"&&["restricted_action","external_calculation"].includes(requirement.key||""))) outcome = "unsupported";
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
      return requirement.key === "variant_comparison" ? selectedOptionMatches(variant,target) : sameProductName(product.name,name) || contains(product.name, name);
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
  const unresolvedInterpretation=objective.requirements.filter(requirement=>requirement.kind==="unknown"&&!["restricted_action","external_calculation"].includes(requirement.key||""));
  if(unresolvedInterpretation.length)remainingUncertainty.push("The interpreter has unresolved shopper clauses; this is not evidence of a missing merchant fact or an unsupported public task.");
  const summaries: Record<InvestigationOutcome, string> = {
    successful: "The inspected public experience supplies evidence satisfying the declared shopping requirements.", partially_successful: "A qualifying product was observed, but another declared information or navigation requirement remains unresolved.",
    blocked: "The observed journey cannot satisfy the task without resolving a supported obstacle or conflict.", no_qualifying_product: "No inspected product variant satisfies all hard requirements in the completed bounded catalogue traversal.", evidence_unavailable: "Required product or policy information was not established by the observed public pages.", ambiguous: "The objective needs clarification before an exact success claim can be made.", unsupported: "This task exceeds the supported public read-only investigation or lacks a verifiable requirement.", inspection_failed: "The browser could not inspect sufficient page content; this is not evidence of a customer-facing defect.",
  };
  let summary=outcome==="evidence_unavailable"&&unresolvedInterpretation.length?"The investigation did not resolve every requested clause. Some conditions remain interpreter limitations, not established merchant-information gaps.":summaries[outcome];
  if(outcome==="successful"&&objective.intent==="information") {
    const answers=[...globals,...candidates.filter(candidate=>candidate.qualifies).flatMap(candidate=>candidate.checks)].filter(result=>objective.requirements.find(requirement=>requirement.id===result.requirementId)?.kind==="information"&&result.status==="satisfied"),universalAnswers=answers.filter(result=>objective.requirements.find(requirement=>requirement.id===result.requirementId)?.quantifier==="all"),negative=universalAnswers.some(result=>/^No\./.test(result.reason));
    summary=(universalAnswers.length?negative?"No. The complete observed option scope contains an explicitly negative answer. ":"Yes. The requested information was established across the complete observed option scope. ":"The public-information question was answered. ")+unique(answers.map(result=>result.reason)).slice(0,8).join(" ");
  }
  return { outcome, summary, candidates, checks: globals, selectedProductIds: unique(matching.map(c => c.productId)), selectedVariantIds: unique(matching.map(c => c.variantId)), evidenceIds: unique(allChecks.flatMap(c => c.evidenceIds)), remainingUncertainty: unique(remainingUncertainty) };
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
    if (candidate.checks.some(c => reqs.get(c.requirementId)?.hard && (c.status === "failed" && (["category", "colour", "price", "availability", "exclusion"].includes(reqs.get(c.requirementId)!.kind) || ["product_query", "selected_option","selected_options", "size"].includes(reqs.get(c.requirementId)!.key || "")) || c.status !== "satisfied" && reqs.get(c.requirementId)?.kind === "category"))) continue;
    for (const c of candidate.checks) {
      const requirement = reqs.get(c.requirementId);
      if(requirement?.kind==="unknown"||requirement?.key==="literal_predicate"&&c.status==="unknown")continue;
      if (requirement && c.status === "conflict" && !c.evidenceIds.some(id => knowledge.evidence.find(e => e.id === id)?.kind === "internal_record")) findings.push(finding({ category: "conflicting_information", classification: "missing_product_fact", title: `Conflicting public statements for ${product.name}`, pageUrls: [product.url], productIds: [product.id], variantIds: [variant.id], observedBehavior: c.reason, evidenceIds: c.evidenceIds.filter(id => known.has(id)), rootCauseKey: `public-conflict:${canonical(product.url)}:${c.reason.match(/Conflicting visible ([^:]+) statements:/)?.[1] || (requirement.key === "consistency" ? String(requirement.value) : requirement.key || requirement.kind)}`, recommendation: "Ask the merchant to verify the cited contradictory wording and its conditions, resolve the sources, then repeat the same product task.", feasibility: "merchant_evidence_required", missingInformation: ["Which product statement is authoritative and under what conditions?"] }, objective));
      if (!requirement || !requirement.hard || requirement.key === "consistency" || c.status !== "unknown" || !["fit", "attribute", "use", "information", "colour", "price", "availability", "exclusion"].includes(requirement.kind)) continue;
      if(typeof requirement.value==="number"&&requirement.unit&&(variantAttribute(product,variant,requirement.key||"")||numericAssertions(product,variant,requirement.key||"",knowledge).length))continue;
      const ids = c.evidenceIds.filter(id => known.has(id)); if (!ids.length) continue;
      const field = (requirement.kind === "price" || requirement.key === "price") && visiblePriceText(variant) && !scopedPrice(variant, knowledge, product) ? displayedPrice(variant) ? "currency" : "exact_price" : requirement.key || requirement.kind;
      const internal = scopeInternal(product, variant, knowledge).filter(e => [fieldKey(field), field === "head_circumference" ? "headcircumference" : fieldKey(field)].includes(fieldKey(e.field || "")));
      findings.push(finding({ category: "missing_product_information", classification: "missing_product_fact", title: `${field.replace(/_/g, " ")} was not established for ${product.name}`,
        pageUrls: [product.url], productIds: [product.id], variantIds: [variant.id], observedBehavior: c.reason, evidenceIds: ids, internalEvidenceIds: internal.map(e => e.id),
        recommendation: internal.length ? "Place the current exact-variant authorized fact beside the relevant decision controls, retain its source and verify the rendered claim." : `Ask the merchant to provide or verify the exact ${field.replace(/_/g, " ")} for this product and variant before publishing a factual claim.`,
        feasibility: internal.length && requirement.key === "head_circumference" && (requirement.kind === "fit" || requirement.kind === "information" && typeof requirement.value === "number" && Number.isFinite(requirement.value) && requirement.unit === "cm" && requirement.operator === "contains") ? "supported_local_preview" : "merchant_evidence_required", missingInformation: internal.length ? [] : [`Current merchant-confirmed ${field.replace(/_/g, " ")} for ${variant.label}.`],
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
    if (r.kind === "purchase_readiness" || r.kind === "information" && [...returnInformationKeys,"shipping","shipping_charge","warranty"].includes(r.key||"")) {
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

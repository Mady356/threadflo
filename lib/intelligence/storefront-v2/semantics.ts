/**
 * Compositional, store-grounded reasoning for directed shopping objectives.
 *
 * Earlier V2 interpretation mapped objectives onto a fixed vocabulary before browsing, so every unseen
 * property ("keyboard clearance", "burn time", "gsm") became an interpreter limitation. Here the objective
 * is decomposed into role-tagged clauses (question / hard / preference / exclusion / condition) with
 * generic comparators, and only bound to subjects, options and properties AFTER browsing, against the
 * store's own product names, native option values and scoped statements. Native variant identities come
 * from the inspector unchanged; this layer never invents a product, option, price, stock or measurement.
 */
import type { CandidateEvaluation, EvidenceRecord, Finding, GeneralObjective, InvestigationOutcome, KnowledgeGraph, ObjectiveEvaluation, ProductObservation, Requirement, RequirementCheck, VariantObservation } from "./types";
import { moneyMinor } from "./objectives";
import { currencyBinding } from "./diagnosis";

export type ClauseRole = "question" | "hard" | "preference" | "exclusion" | "condition";
export type AnswerKind = "price" | "availability" | "value" | "boolean" | "selection" | "eligibility" | "delivery" | "comparative";
export type Comparator = "eq" | "lt" | "lte" | "gt" | "gte" | "between";
export type Quantity = { comparator: Comparator; value: number; maxValue?: number; unit: string; dims?: number[] };
export type SemanticClause = {
  id: string; role: ClauseRole; text: string; answer?: AnswerKind;
  /** Open-vocabulary property terms (stemmed later); never a fixed category vocabulary. */
  terms: string[];
  /** OR alternatives, e.g. "wool or leather"; each alternative is a term list. */
  alternatives?: string[][];
  quantity?: Quantity; money?: { comparator: Comparator; amountMinor: number; maxMinor?: number; symbol: string };
  /** Shopper-owned quantity that must be supplied by the shopper, e.g. "my chest". */
  personal?: string;
  comparative?: { direction: "min" | "max"; dimension?: string };
  quantifier?: "any" | "all";
  source: "deterministic" | "pretrained_model" | "synthetic_replay";
};
export type SemanticIntent = { text: string; clauses: SemanticClause[]; discovery: boolean; limits: string[] };

// ---------------------------------------------------------------- lexical utilities
const STOP = new Set(("a an the this that these those it its it's they them their there here is are was were be been being am do does did done can could " +
  "will would shall should may might must has have had having i i'm i've me my mine we our us you your yours he she his her of in on at to for from by with " +
  "about into onto over under than then so as if when while what which who whom whose how much many any some each every all both either neither one ones " +
  "also just only please tell know let show find get buy order purchase choose pick want need like would looking look still yet today now right " +
  "option options version versions product products item items thing things one's actually really definitely verified verify sure number exactly " +
  "and or but not no nor per pick go use using used way kind sort type combination combinations list whether kindly compare comparison versus vs difference work works suitable best right before verified confirm confirmed certain definitely include includes including listed currently current presently").split(/\s+/));
const RETURN_WORDS = new Set(["return", "returns", "returned", "returning", "send", "back", "refund", "refunds", "refunded", "exchange", "free", "day", "days", "within", "change", "mind", "changed", "eligible", "allowed", "policy", "unused"]);
export const words = (value: string) => value.toLowerCase().replace(/[’']/g, "'").match(/[\p{L}\p{N}][\p{L}\p{N}'.]*/gu)?.map(w => w.replace(/[.']+$/g, "")) || [];
// English irregular past forms (morphology, not product vocabulary).
const IRREGULAR: Record<string, string> = { flew: "fly", flown: "fly", wore: "wear", worn: "wear", tore: "tear", torn: "tear", broke: "break", broken: "break", rode: "ride", ridden: "ride", drove: "drive", driven: "drive", wrote: "write", written: "write", took: "take", taken: "take", gave: "give", given: "give", ate: "eat", eaten: "eat", fell: "fall", fallen: "fall", went: "go", gone: "go", saw: "see", seen: "see", froze: "freeze", frozen: "freeze", spun: "spin", sewn: "sew", sewed: "sew", shrank: "shrink", shrunk: "shrink", hung: "hang", bent: "bend", spent: "spend", sent: "send", built: "build", bought: "buy", brought: "bring", caught: "catch", dug: "dig", fed: "feed", fit: "fit", held: "hold", kept: "keep", laid: "lay", lit: "light", made: "make", paid: "pay", read: "read", sold: "sell", told: "tell", washed: "wash", dried: "dry" };
export function stem(word: string): string {
  const lower = word.toLowerCase(), irregular = IRREGULAR[lower] ?? (lower.startsWith("un") ? IRREGULAR[lower.slice(2)] : undefined);
  if (irregular) return lower.startsWith("un") && !IRREGULAR[lower] ? `un${irregular}` : irregular;
  let w = word.toLowerCase().replace(/'s$/, "").replace(/(?<=\w)i[sz](e|ed|es|ing|ation)$/, "is$1");
  for (const ending of ["ations", "ation", "ings", "ing", "ied", "ies", "ed", "es", "s", "ly"]) {
    if (w.length - ending.length >= 3 && w.endsWith(ending) && !(ending === "s" && /ss$/.test(w))) { w = w.slice(0, -ending.length) + (ending === "ies" || ending === "ied" ? "y" : ""); break; }
  }
  return w;
}
const stemMatch = (a: string, b: string) => a === b || a.length >= 4 && b.length >= 4 && (a.startsWith(b) || b.startsWith(a));
export const contentTerms = (text: string) => words(text).filter(w => !STOP.has(w) && !/^\d/.test(w) && w.length > 1);
const unique = <T>(values: T[]) => [...new Set(values)];
const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// ---------------------------------------------------------------- quantities and units
const UNIT_TABLE: Array<[RegExp, string, number]> = [
  [/^(?:mm|millimet(?:er|re)s?)$/i, "length", 0.1], [/^(?:cm|centimet(?:er|re)s?)$/i, "length", 1], [/^(?:m|met(?:er|re)s?)$/i, "length", 100],
  [/^(?:in|inch|inches|"|”)$/i, "length", 2.54], [/^(?:ft|foot|feet)$/i, "length", 30.48],
  [/^(?:mg|milligrams?)$/i, "mass", 0.001], [/^(?:g|grams?|grammes?)$/i, "mass", 1], [/^(?:kg|kilos?|kilograms?)$/i, "mass", 1000], [/^(?:oz|ounces?)$/i, "mass", 28.3495], [/^(?:lb|lbs)$/i, "mass", 453.592],
  [/^(?:ml|millilit(?:er|re)s?)$/i, "volume", 1], [/^(?:cl)$/i, "volume", 10], [/^(?:l|lit(?:er|re)s?)$/i, "volume", 1000],
  [/^(?:s|secs?|seconds?)$/i, "time", 1 / 3600], [/^(?:mins?|minutes?)$/i, "time", 1 / 60], [/^(?:h|hrs?|hours?)$/i, "time", 1], [/^(?:days?)$/i, "time", 24], [/^(?:weeks?)$/i, "time", 168],
  [/^(?:gsm|g\/m2|g\/m²)$/i, "areal-mass", 1], [/^(?:w|watts?)$/i, "power", 1], [/^(?:v|volts?)$/i, "voltage", 1], [/^(?:mah)$/i, "charge", 1],
  [/^(?:lm|lumens?)$/i, "light", 1], [/^(?:%|percent)$/i, "percent", 1], [/^(?:°c|c|celsius)$/i, "celsius", 1], [/^(?:°f|f|fahrenheit)$/i, "fahrenheit", 1],
];
export function unitInfo(unit: string): { dimension: string; factor: number } {
  const clean = unit.trim().toLowerCase();
  for (const [pattern, dimension, factor] of UNIT_TABLE) if (pattern.test(clean)) return { dimension, factor };
  // Open-vocabulary count unit ("players", "strings", "cups"): compare like with like.
  return { dimension: `count:${stem(clean)}`, factor: 1 };
}
const NUM = String.raw`\d+(?:[.,]\d+)?`;
const UNIT = String.raw`(?:°\s?[CF]\b|%|"|”|[a-zA-Z][a-zA-Z/²]*)`;
export type NumericMention = { values: number[]; unit: string; dimension: string; index: number; text: string; span: "single" | "range" | "dims" | "upto" | "atleast" };
/** All numbers with units in a statement, normalized to base units of their dimension. */
export function numericMentions(text: string): NumericMention[] {
  const out: NumericMention[] = [];
  const pattern = new RegExp(String.raw`(?:(up to|max(?:imum)?\.?|no more than|at most|at least|min(?:imum)?\.?)\s+)?(${NUM})(?:\s*(?:-|–|—|to)\s*(${NUM}))?(?:\s*(?:x|×|by)\s*(${NUM}))?(?:\s*(?:x|×|by)\s*(${NUM}))?(?:\s?-?\s?)(${UNIT})`, "gi");
  for (const m of text.matchAll(pattern)) {
    const unitRaw = m[6].replace(/^-/, "");
    if (/^(?:x|by|to|and|or|the|a|an|of|in|for|per|is|it|at|on|pm|am|st|nd|rd|th|usd|eur|gbp|inr|cad|aud|nzd|sgd|dollars?|euros?|rupees?|each|only|with|from|plus)$/i.test(unitRaw)) continue;
    if (/[$€£₹]\s*$/.test(text.slice(Math.max(0, (m.index || 0) - 2), m.index))) continue;
    const info = unitInfo(unitRaw), nums = [m[2], m[3], m[4], m[5]].map(n => n === undefined ? undefined : Number(n.replace(",", ".")));
    if (nums.some(n => n !== undefined && !Number.isFinite(n))) continue;
    const scale = (n: number) => n * info.factor;
    const lead = (m[1] || "").toLowerCase();
    if (nums[3] !== undefined || nums[2] !== undefined && nums[1] === undefined) out.push({ values: [nums[0]!, nums[2]!, ...(nums[3] !== undefined ? [nums[3]] : [])].map(scale), unit: unitRaw, dimension: info.dimension, index: m.index || 0, text: m[0], span: "dims" });
    else if (nums[1] !== undefined) out.push({ values: [scale(nums[0]!), scale(nums[1])], unit: unitRaw, dimension: info.dimension, index: m.index || 0, text: m[0], span: "range" });
    else out.push({ values: [scale(nums[0]!)], unit: unitRaw, dimension: info.dimension, index: m.index || 0, text: m[0], span: /up to|max|no more|at most/.test(lead) ? "upto" : /at least|min/.test(lead) ? "atleast" : "single" });
  }
  return out;
}
const MONEY = /(?:(US|CA|AU|NZ|S|HK)?\$|€|£|₹|Rs\.?\s?|\b(?:USD|EUR|GBP|INR|CAD|AUD|NZD|SGD)\s?)(\d[\d,]*(?:\.\d{1,2})?)|(\d[\d,]*(?:\.\d{1,2})?)\s?(?:USD|EUR|GBP|INR|CAD|AUD|NZD|SGD|dollars?|euros?|rupees?)\b/gi;
const symbolCurrencies: Record<string, string[]> = { "$": ["USD", "CAD", "AUD", "NZD", "SGD", "HKD"], "us$": ["USD"], "ca$": ["CAD"], "au$": ["AUD"], "nz$": ["NZD"], "s$": ["SGD"], "hk$": ["HKD"], "€": ["EUR"], "£": ["GBP"], "₹": ["INR"], "rs": ["INR"], "dollar": ["USD", "CAD", "AUD", "NZD", "SGD"], "euro": ["EUR"], "rupee": ["INR"] };
function currencySymbol(raw: string): string {
  const t = raw.toLowerCase().replace(/\s|\./g, "");
  if (/^(?:usd|eur|gbp|inr|cad|aud|nzd|sgd)$/.test(t)) return t.toUpperCase();
  if (/dollar/.test(t)) return "dollar"; if (/euro/.test(t)) return "euro"; if (/rupee/.test(t)) return "rupee";
  return t.endsWith("$") ? t : t;
}
export function currencyCompatible(symbol: string, currency: string) { return symbol === currency || (symbolCurrencies[symbol] || []).includes(currency); }

const CMP_BEFORE: Array<[RegExp, Comparator]> = [
  [/\b(?:no more than|not more than|at most|up to|maximum(?: of)?|max\.?|within|not over|no higher than|not exceeding)\s*$/i, "lte"],
  [/\b(?:at least|minimum(?: of)?|min\.?|no less than|not less than|no fewer than|not under|no shorter than|no smaller than)\s*$/i, "gte"],
  [/\b(?:under|below|less than|fewer than|cheaper than|lower than|shorter than|smaller than|lighter than|beneath)\s*$/i, "lt"],
  [/\b(?:over|above|more than|greater than|longer than|bigger than|larger than|heavier than|exceeding|higher than)\s*$/i, "gt"],
  [/\b(?:exactly|precisely|equal to)\s*$/i, "eq"],
];
const CMP_AFTER: Array<[RegExp, Comparator]> = [
  [/^\s*(?:or (?:less|under|lower|cheaper|below|fewer|smaller|shorter)|max(?:imum)?|at most|tops)\b/i, "lte"],
  [/^\s*(?:or (?:more|over|above|longer|bigger|larger|higher|greater)|\+|minimum|plus)\b/i, "gte"],
];
function comparatorAround(text: string, index: number, length: number, fallback: Comparator): Comparator {
  const before = text.slice(Math.max(0, index - 40), index), after = text.slice(index + length, index + length + 24);
  for (const [p, c] of CMP_BEFORE) if (p.test(before)) return c;
  for (const [p, c] of CMP_AFTER) if (p.test(after)) return c;
  return fallback;
}

/** Measurement concepts are bound by physical dimension, not by product vocabulary ("dimensions" ↔ "160 × 210 cm"). */
const CONCEPT_DIMENSION: Array<[RegExp, string]> = [
  [/^(?:dimension|size|measurement|measure|big|large|small|length|width|height|depth|diameter|long|wide|tall|deep|thick|thickness)$/, "length"],
  [/^(?:weight|weigh|heavy|light|mass)$/, "mass"], [/^(?:capacity|volume|hold)$/, "volume"], [/^(?:runtime|duration|burn|last|lasting)$/, "time"],
  [/^(?:power|wattage)$/, "power"], [/^(?:battery)$/, "charge"], [/^(?:brightness|bright|output)$/, "light"],
];
export function conceptDimension(terms: string[]): string | undefined {
  for (const t of terms.map(stem)) for (const [p, d] of CONCEPT_DIMENSION) if (p.test(t)) return d;
}
// ---------------------------------------------------------------- objective decomposition
const QUESTION_START = /^(?:what|what's|whats|how|which|who|where|when|why|is|are|does|do|did|can|could|will|would|has|have|should|was|were)\b/i;
const DISCOVERY_CUE = /\b(?:which|is there|are there|find|any|recommend|suggest|show me|i (?:need|want|am looking for|'m looking for)|looking for|should i (?:choose|pick|get|buy))\b/i;
const NEGATION_CUE = /\b(?:without|avoid|avoiding|leave out|leaving out|exclude|excluding|except|other than|rather not|don't want|do not want|doesn't|does not|not|no|free of|never)\b|-free\b/i;
const COMPARATOR_NEGATION = /\b(?:no|not)\s+(?:more|less|fewer|higher|lower|over|under|exceeding|bigger|smaller|longer|shorter)\b|\bno (?:higher|later|earlier)\b/gi;
const CONDITION_CUE = /^(?:if|when|since|because|as|after|once|provided)\b|\bchanged? (?:my|our) minds?\b|\bi (?:have|had|installed|bought|ordered|used|opened|washed|wore|live|am|'m|already|tried|added|fitted|assembled|received)\b|\b(?:ago)\b/i;
const PREFERENCE_CUE = /\b(?:prefer|preferably|ideally|would like|nice to have|if possible|rather|bonus)\b/i;
const PERSONAL = /\bmy\s+((?:[a-z]+\s+){0,2}?(?:chest|waist|hips?|head|neck|wrist|foot|feet|hand|arm|leg|inseam|height|size|shoulders?|bust|finger|room|space|desk|car|bike|wall|window|door|tank|pet|dog|cat|horse|child|kid|baby))\b/i;
const FIT_CUE = /\b(?:fit|fits|fitting|comfortabl\w*|suit|suits|big enough|large enough|small enough|right size|over a|roomy enough|tight|loose)\b/i;

function splitClauses(sentence: string): string[] {
  // Protect "between X and Y", "N by M", comparator negations and OR lists before splitting.
  const protectedText = sentence.replace(/\bbetween\s+([^,;]{1,30}?)\s+and\s+/gi, (m) => m.replace(/ and /i, " \u0001 "));
  return protectedText.split(/\s*;\s*|,\s*(?:and|but|or)\s+|,\s+(?=(?:is|are|does|do|has|have|can|will|what|how|which|and|but|costs?|priced|in[- ]stock|available|with|without|excluding|except|apart|other|at|under|over|for|no|not|please|leave|avoid|i)\b)|\s+(?:but|and also|and)\s+(?=(?:is|are|does|do|has|have|can|will|what|how|which|whether|costs?|priced|in[- ]stock|available|has|have|supplied|comes?|includes?|with|without|at least|at most|under|over|no more|not|i|it|its|my|whose|that)\b)|\s+and\s+(?=(?:want|need|would like|plan|hope)\b)|\s+and\s+(?=[a-z]+(?:able|ed|ing)\b)|:\s+/i)
    .map(part => part.replace(/\u0001/g, "and").trim()).filter(Boolean);
}
function questionAnswer(clause: string, mood: "question" | "statement"): AnswerKind | undefined {
  const t = clause.toLowerCase();
  if (/\b(?:return|send (?:it |them )?back|refund|exchange)\w*/.test(t)) return "eligibility";
  if (/\b(?:arrive|reach|deliver(?:ed|y)?|get here|ship(?:ped)? (?:to|by))\b.*\bby\b|\bby (?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow)\b/.test(t)) return "delivery";
  if (/\b(?:cheaper|cheapest|less expensive|more expensive|lighter|lightest|heavier|heaviest|longer|longest|shorter|shortest|bigger|biggest|larger|largest|smaller|smallest|wider|widest|narrower|higher|highest|lower|lowest)\b/.test(t) && /\b(?:which|what|is the|compare)\b/.test(t)) return "comparative";
  if (mood !== "question" && !/\b(?:tell me|let me know|list|show me|give me)\b/.test(t)) return undefined;
  t.replace(/^.*?\b(?:tell me|let me know|show me|give me)\s+/, "");
  if (/\b(?:how much|price|cost|costs|priced|pay)\b/.test(t) && !MONEY.test(t)) { MONEY.lastIndex = 0; return "price"; }
  MONEY.lastIndex = 0;
  if (/\b(?:in[- ]stock|stock|available|availability|sold out|buy (?:it|that|this|one|them)?\s*(?:now|today)?|order (?:it|that|this|one|them)?\s*(?:now|today)|can i (?:buy|order|get)|purchasable)\b/.test(t)) return "availability";
  if (/^(?:which|what (?:option|one|ones|version))\b/.test(t)) return "selection";
  if (/^(?:what|what's|how|when|where|who|tell me|let me know|list|give me|show me)\b/.test(t)) return "value";
  if (QUESTION_START.test(t)) return "boolean";
  return undefined;
}
function quantityIn(clause: string, role: ClauseRole): { quantity?: Quantity; money?: SemanticClause["money"]; rest: string } {
  let rest = clause, money: SemanticClause["money"], quantity: Quantity | undefined;
  const fallback: Comparator = role === "question" ? "eq" : "gte";
  const masked = clause.replace(COMPARATOR_NEGATION, m => m.replace(/^(no|not)/i, x => x.toLowerCase() === "no" ? "~~" : "~~~"));
  const amounts = [...clause.matchAll(MONEY)];
  if (amounts.length) {
    const first = amounts[0], symbol = currencySymbol(first[1] !== undefined || first[0].match(/^\D+/) ? (first[0].match(/^[^\d]+/)?.[0] || "$") : (first[0].match(/[a-z]+$/i)?.[0] || ""));
    const minor = moneyMinor((first[2] || first[3]).replace(/\s/g, ""));
    if (minor !== null) {
      const between = /\bbetween\s*$/i.test(clause.slice(0, first.index)) && amounts[1];
      const second = between ? moneyMinor((amounts[1][2] || amounts[1][3]).replace(/\s/g, "")) : null;
      const comparator = between && second !== null ? "between" : comparatorAround(clause.replace(/~~~?/g, ""), first.index || 0, first[0].length, "lte");
      money = { comparator, amountMinor: minor, maxMinor: second ?? undefined, symbol: symbol || "$" };
      for (const a of amounts) rest = rest.replace(a[0], " ");
    }
  }
  void masked;
  for (const mention of numericMentions(rest)) {
    if (/^(?:days?|weeks?)$/i.test(mention.unit) && /\b(?:ago|within|return|send|back)\b/i.test(clause)) continue; // policy window, handled by policy reasoning
    const comparator = mention.span === "range" && /\bbetween\b/i.test(rest.slice(Math.max(0, mention.index - 10), mention.index)) ? "between" : comparatorAround(rest, mention.index, mention.text.length, mention.span === "dims" ? fallback : fallback);
    quantity = { comparator, value: mention.values[0] / unitInfo(mention.unit).factor, maxValue: comparator === "between" ? mention.values[1] / unitInfo(mention.unit).factor : undefined, unit: mention.unit, dims: mention.span === "dims" ? mention.values.map(v => v / unitInfo(mention.unit).factor) : undefined };
    if (mention.span === "range" && comparator !== "between") quantity.maxValue = mention.values[1] / unitInfo(mention.unit).factor;
    rest = rest.replace(mention.text, " ");
    break;
  }
  return { quantity, money, rest };
}
const COMPARATIVE_DIMENSION: Array<[RegExp, "min" | "max", string | undefined]> = [
  [/\b(?:cheaper|cheapest|less expensive|lower price)\b/i, "min", "price"], [/\b(?:more expensive|pricier|priciest)\b/i, "max", "price"],
  [/\b(?:lighter|lightest)\b/i, "min", "mass"], [/\b(?:heavier|heaviest)\b/i, "max", "mass"],
  [/\b(?:longer|longest|taller|tallest|bigger|biggest|larger|largest|wider|widest|higher|highest|more)\b/i, "max", undefined],
  [/\b(?:shorter|shortest|smaller|smallest|narrower|lower|lowest|fewer|less)\b/i, "min", undefined],
];

/** Generic grammar-driven decomposition. No product, category or property vocabulary is consulted. */
const MONEY_WORD = /^(?:cost|costs|costing|price|priced|pricing|under|over|below|above|less|more|than|max|maximum|min|minimum|least|most|budget|spend|pay|paying|cheaper|expensive|upto|within|around|about|exactly|or|at)$/;
/**
 * A hard constraint is atomic per predicate: price, a measured relation and the remaining properties are checked
 * separately ("an available black adjustable cap under ₹1,500 that fits a 60 cm head" → stock+properties, measured fit, price).
 * Applied to deterministic and model-proposed clauses alike; ids are renumbered.
 */
export function atomizeClauses(input: SemanticClause[]): SemanticClause[] {
  const out: SemanticClause[] = [];
  for (const original of input) {
    const clause: SemanticClause = { ...original }, extra: SemanticClause[] = [];
    const hard = clause.role === "hard" || clause.role === "exclusion";
    if (clause.money) clause.terms = clause.terms.filter(t => !MONEY_WORD.test(t.toLowerCase()));
    if (hard && clause.money && (clause.terms.length || clause.quantity || clause.alternatives?.length || clause.answer)) {
      extra.push({ ...clause, answer: undefined, terms: [], alternatives: undefined, quantity: undefined, quantifier: undefined, personal: undefined }); clause.money = undefined;
    }
    if (hard && clause.quantity && clause.terms.length > 1) {
      const segment = clause.text.replace(/,(?=\d{3})/g, "").split(/\b(?:that|which|with|to|for|and|but)\b|,/i)
        .find(x => new RegExp(`(?<![\\d.])${String(clause.quantity!.value).replace(".", "\\.")}(?!\\d)`).test(x));
      const own = segment ? clause.terms.filter(t => words(segment).some(w => w.toLowerCase() === t.toLowerCase())) : [];
      if (own.length && own.length < clause.terms.length) {
        extra.push({ ...clause, answer: undefined, terms: own, alternatives: undefined, money: undefined });
        clause.terms = clause.terms.filter(t => !own.includes(t)); clause.quantity = undefined;
      }
    }
    if (hard && !clause.answer && !clause.terms.length && !clause.quantity && !clause.money && !clause.alternatives?.length && extra.length) { out.push(...extra); continue; }
    out.push(clause, ...extra);
  }
  return out.map((c, i) => ({ ...c, id: `clause-${i + 1}` }));
}
export function decomposeObjective(text: string): SemanticIntent {
  const sentences = text.replace(/\s+/g, " ").trim().split(/(?<=[?.!])\s+(?=[A-Z0-9"“'])/).filter(Boolean);
  const clauses: SemanticClause[] = [], limits: string[] = [];
  let discovery = false, previous: SemanticClause | undefined;
  for (const sentence of sentences) {
    const mood: "question" | "statement" = /\?\s*$/.test(sentence) || QUESTION_START.test(sentence) ? "question" : "statement";
    const sentenceDiscovery = DISCOVERY_CUE.test(sentence) && !/^(?:how much|what is the price|what does)\b/i.test(sentence) && (/\b(?:which|is there|are there|any|find|recommend|suggest|looking for)\b/i.test(sentence) || /\bi (?:need|want|would like)\s+(?:a|an|one|some|something|any)\b/i.test(sentence));
    // "Show/list all … in-stock/excluding …" enumerates every qualifying option.
    const enumerating = /^(?:please\s+)?(?:show|list|give me|find|tell me)\s+(?:me\s+)?(?:all|every|each)\b/i.test(sentence) && !/\bwhether\b/i.test(sentence) && /\b(?:in[- ]stock|available|excluding|without|except|under|over|at least|no more|cheaper|below|above)\b/i.test(sentence);
    const comparing = /\b(?:compare|comparison|versus|vs\.?|difference between)\b/i.test(sentence);
    discovery ||= enumerating || !comparing && sentenceDiscovery && !/^(?:does|do|is|are|can|will|has|have)\s+(?:the|this|that|my|it)\b/i.test(sentence);
    for (const raw of splitClauses(sentence.replace(/[?.!]+$/, ""))) {
      const clauseText = raw.replace(/^(?:and|but|also|or|then|so)\s+/i, "").replace(/^(?:please|kindly|could you|can you|would you)\s+/i, "").trim();
      if (!clauseText) continue;
      let role: ClauseRole;
      const negatedText = clauseText.replace(COMPARATOR_NEGATION, " ");
      if (CONDITION_CUE.test(clauseText) && !/^(?:if (?:possible|available))\b/i.test(clauseText) && !/\b(?:i need|i want)\b/i.test(clauseText)) role = "condition";
      else if (NEGATION_CUE.test(negatedText) && !/^(?:is|are|does|do|can|will)\b.*\bnot\b/i.test(clauseText) && (!questionAnswer(clauseText, mood) || /\b(?:without|avoid|leave out|exclude|except|free of|other than|don't want|do not want)\b/i.test(clauseText))) role = "exclusion";
      else if (PREFERENCE_CUE.test(clauseText)) role = "preference";
      else if (/^(?:i\s+)?(?:want|need|would like|plan|hope)\s+to\b/i.test(clauseText)) role = "hard";
      else if (mood === "question" && (!sentenceDiscovery || comparing) || /\b(?:tell me|let me know|show me|give me)\b|^list\b/i.test(clauseText)) role = "question";
      else role = "hard";
      let answer = role === "question" ? questionAnswer(clauseText, mood) : role === "hard" && sentenceDiscovery && /^(?:which|what)\b/i.test(clauseText) ? "selection" as AnswerKind : questionAnswer(clauseText, "statement");
      if (role === "question" && !answer) answer = "boolean";
      if (answer === "eligibility" || answer === "delivery") role = role === "condition" ? "condition" : "question";
      if (role === "hard" && answer && !["eligibility", "delivery", "comparative"].includes(answer)) answer = answer === "selection" ? "selection" : undefined;
      const { quantity, money, rest } = quantityIn(clauseText, role);
      // A stated situation with a measured quantity ("I have a 15-inch laptop") is a measured-use requirement on the product.
      if (role === "condition" && quantity && !/\b(?:ago|days?|weeks?)\b/i.test(clauseText) && !questionAnswer(clauseText, "statement")) role = "hard";
      let alternatives: string[][] | undefined;
      const orList = rest.match(/\b([\p{L}-]+(?:\s+[\p{L}-]+)?)\s+or\s+([\p{L}-]+(?:\s+[\p{L}-]+)?)\b/u);
      if (orList && !/\b(?:more|less|fewer|under|over|either)\b/i.test(orList[0])) alternatives = [contentTerms(orList[1]), contentTerms(orList[2])].filter(a => a.length);
      let terms = contentTerms(rest.replace(/\b(?:without|avoid|leave out|exclude|excluding|except|other than|free of|don't want|do not want|at least|at most|no more than|up to|exactly|under|over|below|above|between)\b/gi, " "));
      if (/\b(?:those|these|them|either|one of)\b/i.test(clauseText) && previous?.alternatives?.length && !alternatives) alternatives = previous.alternatives;
      const personal = clauseText.match(PERSONAL)?.[1];
      let comparative: SemanticClause["comparative"];
      if (answer === "comparative") for (const [p, direction, dimension] of COMPARATIVE_DIMENSION) if (p.test(clauseText)) { comparative = { direction, dimension }; break; }
      if (answer === "price" || answer === "availability") terms = terms.filter(t => !/^(?:cost|costs|price|priced|stock|available|availability|sold|pay|much)$/.test(t));
      const quantifier = /\b(?:every|each|all)\b/i.test(clauseText) ? "all" : undefined;
      const clause: SemanticClause = { id: `clause-${clauses.length + 1}`, role, text: clauseText, answer, terms: unique(terms), alternatives, quantity, money, personal: personal && FIT_CUE.test(text) && !/\d/.test(clauseText) ? personal : undefined, comparative, quantifier, source: "deterministic" };
      if (role === "hard" && /\b(?:in[- ]stock|available|ships? today|can (?:order|buy)|order today|buy now)\b/i.test(clauseText)) clause.answer = "availability";
      // One clause can ask for several facts ("the price, stock and dimensions"): split into one answer per fact.
      const extra: SemanticClause[] = [];
      if (role === "question" && clause.answer === "price") {
        if (/\b(?:in[- ]stock|stock|availab\w*|sold out)\b/i.test(clauseText)) extra.push({ ...clause, answer: "availability", terms: [] });
        const residual = clause.terms.filter(t => !/^(?:stock|available|availability|sold|out|tell|me)$/.test(t));
        if (residual.length) extra.push({ ...clause, answer: "value", terms: residual });
        clause.terms = [];
      }
      // A clause with no property, quantity, money or answer (e.g. "I need that verified") adds no predicate.
      if ((role === "hard" || role === "preference") && !clause.answer && !clause.terms.length && !clause.quantity && !clause.money && !clause.alternatives?.length) continue;
      clauses.push(clause); previous = clause;
      for (const e of extra) clauses.push({ ...e, id: `clause-${clauses.length + 1}` });
    }
  }
  if (!clauses.length) limits.push("No clause could be decomposed from the objective.");
  return { text, clauses: atomizeClauses(clauses), discovery, limits };
}

// ---------------------------------------------------------------- grounded statements
export type Statement = { id: string; text: string; scopeText?: string; label?: string; evidenceIds: string[]; stateVariantId?: string; source: "page" | "state" | "policy"; url: string };
const SCOPE_NOUN = /^[\s-]*(?:versions?|options?|models?|variants?|editions?|sizes?|finish(?:es)?|ones?|mounted|mount|style|styles|cut|colou?r(?:way)?s?|type)\b/i;
function splitStatements(text: string): Array<{ text: string; label?: string; head?: string }> {
  const lines = text.split(/\n+/).map(l => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  const out: Array<{ text: string; label?: string; head?: string }> = [];
  let tableHeader: string | undefined;
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];
    // A column-header line: short, no digits or sentence punctuation, and followed by at least two digit-bearing rows without labels.
    const rowLike = (l?: string) => !!l && /\d|;|\b(?:yes|no|not|none|included|includes|only|free)\b/i.test(l) && !/:/.test(l) && l.length <= 120;
    const header = line.split(" ").length >= 3 && line.split(" ").length <= 8 && /^[A-Z]/.test(line) && !/[\d:.;!?$€£₹]/.test(line) && rowLike(lines[i + 1]) && rowLike(lines[i + 2]);
    // Rows under a column-header line carry that header as their property context ("Size Colour Shaft length" → "… 120 cm").
    if (header) { tableHeader = line; continue; }
    if (tableHeader && !rowLike(line)) tableHeader = undefined;
    const tableRow = !!tableHeader && !/:/.test(line);
    if (tableRow) line = `${tableHeader}: ${line}`;
    // innerText renders <dt>/<th> label and value on separate lines; rejoin short label lines (not table headers).
    if (!tableRow && line.length <= 40 && !/^[^:]{2,60}:\s/.test(lines[i + 1] || "") && !/[:.;!?\d$€£₹]/.test(line) && line.split(" ").length <= 5 && lines[i + 1] && /\d|\b(?:yes|no|not|none|included|only)\b/i.test(lines[i + 1]) && lines[i + 1].length <= 160) { line = `${line}: ${lines[i + 1]}`; i++; }
    const labelled = line.match(/^([^:]{2,60}):\s+(.+)$/);
    const label = labelled?.[1], body = labelled ? labelled[2] : line;
    for (const sentence of body.split(/(?<=[.!?])\s+(?=[A-Z])/).map(x => x.trim()).filter(Boolean)) {
      const parts = sentence.split(/\s*;\s*/).map(x => x.trim()).filter(Boolean);
      // A ';' part without its own option mention inherits the scope of the sentence's first part (table rows, "X-mounted …; no plug").
      parts.forEach((part, index) => out.push({ text: label ? `${label}: ${part}` : part, label, head: index > 0 ? parts[0] : undefined }));
    }
  }
  return out;
}
function canonicalURL(value: string) { try { const u = new URL(value); u.hash = ""; return u.href.replace(/\/$/, ""); } catch { return value; } }
export function productStatements(product: ProductObservation, knowledge: KnowledgeGraph): Statement[] {
  const out: Statement[] = [], seen = new Set<string>();
  const axes = productAxes(product);
  const push = (text: string, label: string | undefined, evidenceIds: string[], source: Statement["source"], url: string, stateVariantId?: string, head?: string) => {
    const scopeText = head && !mentionedValues(text, axes).size ? `${head} ${text}` : text;
    const key = `${stateVariantId || ""}|${scopeText.toLowerCase()}`;
    if (seen.has(key) || text.length < 2) return; seen.add(key);
    out.push({ id: `s${out.length + 1}`, text, scopeText, label, evidenceIds, stateVariantId, source, url });
  };
  const productURL = canonicalURL(product.url);
  for (const e of knowledge.evidence) {
    if (e.kind !== "browser_display" || e.productId !== product.id && canonicalURL(e.url) !== productURL) continue;
    const related = e.text.search(/\n(?:related products?|you may also like|recommended|more from|complete the|customers also)\b/i);
    const own = related > 0 ? e.text.slice(0, related) : e.text;
    for (const s of splitStatements(own)) push(s.text, s.label, [e.id], "page", e.url, e.variantId && e.productId === product.id ? e.variantId : undefined, s.head);
  }
  for (const v of product.variants) for (const [key, value] of Object.entries(v.attributes)) {
    if (/^(?:description)$/i.test(key)) continue;
    const body = String(value);
    if (/^visible_facts$/i.test(key)) { for (const s of splitStatements(body)) push(s.text, s.label, v.evidenceIds, "state", product.url, v.id, s.head); continue; }
    for (const s of splitStatements(body)) push(/:/.test(s.text) ? s.text : `${key}: ${s.text}`, key, v.evidenceIds, "state", product.url, v.id, s.head);
  }
  return out;
}
export type Axes = Map<string, string[]>;
const offeredAxes = new WeakMap<ProductObservation, Axes>();
/** Native option axes: captured variant values plus every value the product page's own controls offer. */
export function productAxes(product: ProductObservation, knowledge?: KnowledgeGraph): Axes {
  const cached = offeredAxes.get(product);
  if (cached && !knowledge) return cached;
  const axes: Axes = new Map();
  for (const v of product.variants) for (const [axis, value] of Object.entries(v.options)) axes.set(axis, unique([...(axes.get(axis) || []), value]));
  const page = knowledge?.pages.find(p => p.id === product.pageId || canonicalURL(p.url) === canonicalURL(product.url));
  for (const control of page?.controls || []) {
    const label = `${control.name} ${control.fieldName || ""} ${control.group || ""}`.toLowerCase();
    for (const axis of axes.keys()) if (label.includes(axis.toLowerCase())) {
      const offered = (control.options || []).map(o => o.label.replace(/\s+[—–|-]\s+.*$/, "").trim()).filter(o => o && o.length <= 40 && !/^(?:choose|select|pick)\b/i.test(o));
      if (["radio", "button"].includes(control.role) && (control.group || "").toLowerCase().includes(axis.toLowerCase()) && control.name.length <= 40) offered.push(control.name.replace(/\s+[—–|-]\s+.*$/, "").trim());
      axes.set(axis, unique([...(axes.get(axis) || []), ...offered.filter(o => !/[:$€£₹]/.test(o))]));
    }
  }
  if (knowledge) offeredAxes.set(product, axes);
  return axes;
}
/** Which option values a statement explicitly names (case-aware, so "the paper" is not the "Paper" cover). */
export function mentionedValues(text: string, axes: Axes): Map<string, Set<string>> {
  const found = new Map<string, Set<string>>();
  for (const [axis, values] of axes) for (const value of values) {
    if (values.length < 2) continue;
    const capital = /^[A-Z]/.test(value);
    const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${escape(value)}(?:s|es)?(?![\\p{L}\\p{N}])`, capital ? "gu" : "giu");
    let hit = false;
    for (const m of text.matchAll(pattern)) { hit = true; void m; break; }
    if (!hit && capital) for (const m of text.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${escape(value)}(?:s|es)?(?![\\p{L}\\p{N}])`, "giu"))) {
      const following = text.slice((m.index || 0) + m[0].length);
      if (SCOPE_NOUN.test(following) || new RegExp(`^[\\s-]*${escape(axis)}`, "i").test(following)) { hit = true; break; }
    }
    if (hit) found.set(axis, new Set([...(found.get(axis) || []), value]));
  }
  return found;
}
export function applicable(statement: Statement, variant: VariantObservation, axes: Axes, captured: Map<string, Set<string>>, capturedVariants: Set<string>): boolean {
  const mentions = mentionedValues(statement.scopeText || statement.text, axes);
  if (mentions.size) return [...mentions].every(([axis, values]) => values.has(variant.options[axis]));
  if (!statement.stateVariantId) return true;
  if (statement.stateVariantId === variant.id) return true;
  // Unscoped text captured in a specific selected state applies elsewhere only if it is static across all states.
  const states = captured.get((statement.scopeText || statement.text).toLowerCase()) || new Set();
  return capturedVariants.size > 0 && [...capturedVariants].every(id => states.has(id));
}

// ---------------------------------------------------------------- predicate evaluation
type Polarity = "positive" | "negative" | "unpublished";
const NEG_BEFORE = /\b(?:free of|free from|no|not|non|without|never|isn't|aren't|doesn't|don't|cannot|can't|lacks?|excludes?|excluding|nor)\b[^.;,]{0,24}$/i;
const NEG_LIST = /\b(?:no|without|free of|free from|excluding|excludes|neither|nor|never contains?)\s+(?:[\p{L}-]+\s*(?:,|\band\b|\bor\b)?\s*){0,5}$/iu;
const NEG_AFTER = /^[\s\w-]{0,12}?(?:\b(?:is|are)\s+not\b|\bnot\s+(?:included|supplied|provided|available|suitable|recommended|safe)\b|\bsold separately\b|\bexcluded\b|-free\b|\s+free\b|\bnot\b)/i;
const UNPUBLISHED = /\b(?:not (?:been )?(?:published|stated|specified|tested|measured|rated|listed|available|confirmed|verified|guaranteed)|has not been|have not been|untested|unknown|n\/a|no data|not yet)\b/i;
function polarityOf(text: string, term: string): Polarity | undefined {
  // A "Label: value" prefix names the property; the assertion (and its negation) lives in the value.
  const colon = text.indexOf(": ");
  if (colon > 0 && words(text.slice(colon + 2)).some(t => stemMatch(stem(t), stem(term)))) text = text.slice(colon + 2);
  const tokens = words(text);
  const index = tokens.findIndex(t => stemMatch(stem(t), stem(term)));
  if (index < 0) return undefined;
  const lower = text.toLowerCase(), at = lower.search(new RegExp(`(?<![\\p{L}])${escape(tokens[index])}`, "u"));
  const before = lower.slice(0, Math.max(0, at)), after = lower.slice(at + tokens[index].length);
  const conjunctBefore = before.split(/\b(?:and|but|while|whereas)\b|[,;]/).at(-1) || "";
  const conjunctAfter = after.split(/\b(?:and|but|while|whereas)\b|[,;]/)[0] || "";
  if (UNPUBLISHED.test(conjunctBefore + conjunctAfter)) return "unpublished";
  // Coordinated negation: "free of wool and leather", "no plastic or glass".
  if (NEG_LIST.test(before.split(/[.;]/).at(-1) || "")) return "negative";
  if (NEG_BEFORE.test(conjunctBefore) || NEG_AFTER.test(conjunctAfter)) return "negative";
  return "positive";
}
function relevance(statement: Statement, terms: string[], excluded: Set<string>): number {
  const statementStems = words(statement.text).map(stem).filter(s => !excluded.has(s));
  return terms.filter(t => statementStems.some(s => stemMatch(s, stem(t)))).length;
}
export type ClauseResult = { status: RequirementCheck["status"]; reason: string; evidenceIds: string[]; answer?: string; numeric?: number[] };
function quote(s: Statement) { return `“${s.text.length > 220 ? s.text.slice(0, 217) + "…" : s.text}”`; }
function fmtMoney(price?: VariantObservation["price"]) { return price ? `${(price.amountMinor / 100).toFixed(2)} ${price.currency}` : undefined; }
function compareQuantity(q: Quantity, values: number[], span: NumericMention["span"]): boolean | undefined {
  const target = q.value * unitInfo(q.unit).factor, max = q.maxValue !== undefined ? q.maxValue * unitInfo(q.unit).factor : undefined;
  const tol = (x: number) => Math.abs(x) * 1e-6 + 1e-9;
  if (q.dims && values.length >= 2) {
    const want = q.dims.map(d => d * unitInfo(q.unit).factor).sort((a, b) => a - b), have = [...values].sort((a, b) => a - b);
    if (want.length !== have.length) return undefined;
    const pairs = want.map((w, i) => [w, have[i]]);
    if (q.comparator === "gte") return pairs.every(([w, h]) => h >= w - tol(w)); if (q.comparator === "lte") return pairs.every(([w, h]) => h <= w + tol(w));
    if (q.comparator === "eq") return pairs.every(([w, h]) => Math.abs(h - w) <= tol(w)); return undefined;
  }
  // A published range or limit is a supported span; compare against its relevant end.
  const lo = Math.min(...values), hi = span === "range" || span === "upto" ? Math.max(...values) : Math.max(...values);
  const low = span === "upto" ? 0 : lo, high = span === "atleast" ? Infinity : hi;
  switch (q.comparator) {
    case "eq": return low === high ? Math.abs(low - target) <= tol(target) : target >= low && target <= high ? undefined : false;
    case "gte": return high >= target - tol(target) ? (span === "single" || span === "atleast" || span === "range" || span === "upto" ? true : undefined) : false;
    case "gt": return high > target + tol(target);
    case "lte": return low <= target + tol(target) ? true : false;
    case "lt": return low < target - tol(target);
    case "between": return max !== undefined ? low <= max + tol(max) && high >= target - tol(target) : undefined;
  }
}
export type Grounding = { product: ProductObservation; axes: Axes; statements: Statement[]; captured: Map<string, Set<string>>; capturedVariants: Set<string>; subjectStems: Set<string> };
export function groundProduct(product: ProductObservation, knowledge: KnowledgeGraph, subjectStems: Set<string>): Grounding {
  productAxes(product, knowledge);
  const statements = productStatements(product, knowledge), captured = new Map<string, Set<string>>();
  for (const s of statements) if (s.stateVariantId) { const k = (s.scopeText || s.text).toLowerCase(); captured.set(k, new Set([...(captured.get(k) || []), s.stateVariantId])); }
  const capturedVariants = new Set(statements.filter(s => s.stateVariantId).map(s => s.stateVariantId!));
  return { product, axes: productAxes(product, knowledge), statements, captured, capturedVariants, subjectStems };
}
/** Evaluate one property/quantity clause against one exact native variant. */
function specificity(s: Statement, g: Grounding, variant: VariantObservation) {
  const mentions = mentionedValues(s.scopeText || s.text, g.axes).size;
  if (mentions) return 1 + mentions;
  const states = g.captured.get((s.scopeText || s.text).toLowerCase());
  return s.stateVariantId === variant.id && !(g.capturedVariants.size > 1 && states?.size === g.capturedVariants.size) ? 1 : 0;
}
/** Keep only the most specific scope tier that speaks to the property: an option-scoped statement outranks product-wide prose. */
function topTier<T extends { s: Statement }>(rows: T[], g: Grounding, variant: VariantObservation): T[] {
  if (rows.length < 2) return rows;
  const best = Math.max(...rows.map(x => specificity(x.s, g, variant)));
  return rows.filter(x => specificity(x.s, g, variant) === best);
}
export function evaluatePropertyClause(clause: SemanticClause, variant: VariantObservation, g: Grounding, desirePositive: boolean): ClauseResult {
  const scoped = g.statements.filter(s => applicable(s, variant, g.axes, g.captured, g.capturedVariants));
  const terms = clause.terms.filter(t => !g.subjectStems.has(stem(t)));
  const alternatives = clause.alternatives?.map(a => a.filter(t => !g.subjectStems.has(stem(t)))).filter(a => a.length);
  // Quantities: bind by property-term overlap, then by unit dimension.
  if (clause.quantity) {
    const q = clause.quantity, dim = unitInfo(q.unit).dimension, findings: Array<{ s: Statement; values: number[]; span: NumericMention["span"] }> = [];
    let unpublished: Statement | undefined;
    for (const s of scoped) {
      const rel = relevance(s, terms, g.subjectStems), mentions = numericMentions(s.text).filter(m => m.dimension === dim);
      if (!rel && terms.length && !(dim.startsWith("count:") || ["areal-mass", "charge", "light", "power", "voltage"].includes(dim))) continue;
      if (!mentions.length) { if (rel >= Math.max(1, Math.ceil(terms.length / 2)) && UNPUBLISHED.test(s.text)) unpublished = s; continue; }
      // In a multi-number statement prefer the number nearest the property term.
      const termIndex = terms.length ? Math.max(0, s.text.toLowerCase().search(new RegExp(escape(stem(terms[0])), "i"))) : 0;
      const best = mentions.sort((a, b) => Math.abs(a.index - termIndex) - Math.abs(b.index - termIndex))[0];
      findings.push({ s, values: best.values, span: best.span });
    }
    const tiered = [...topTier(findings, g, variant)]; findings.length = 0; findings.push(...tiered);
    const distinct = unique(findings.map(f => f.values.map(v => +v.toFixed(4)).join("–")));
    if (!findings.length) return unpublished ? { status: "unknown", reason: `The merchant states this is not published or not established: ${quote(unpublished)}. This is missing merchant evidence, not an interpreter limit.`, evidenceIds: unpublished.evidenceIds, answer: `Not published (${quote(unpublished)})` }
      : { status: "unknown", reason: `No statement applicable to ${variant.label} publishes a ${terms.join(" ") || q.unit} value in ${q.unit}; the inspected product page leaves it missing.`, evidenceIds: unique(scoped.slice(0, 1).flatMap(s => s.evidenceIds)), answer: "Not published on the inspected page" };
    if (distinct.length > 1) return { status: "conflict", reason: `Applicable statements for ${variant.label} disagree: ${findings.map(f => quote(f.s)).join(" vs ")}. The same option has conflicting published values.`, evidenceIds: unique(findings.flatMap(f => f.s.evidenceIds)), answer: `Conflicting: ${findings.map(f => f.s.text).join(" / ")}`, numeric: findings[0].values };
    const verdict = compareQuantity(q, findings[0].values, findings[0].span);
    const shown = `${findings[0].s.text}`;
    if (verdict === undefined) return { status: "unknown", reason: `The published value ${quote(findings[0].s)} cannot decide ${q.comparator} ${q.value}${q.maxValue !== undefined ? `–${q.maxValue}` : ""} ${q.unit}.`, evidenceIds: findings[0].s.evidenceIds, answer: shown, numeric: findings[0].values };
    const ok = desirePositive ? verdict : !verdict;
    return { status: ok ? "satisfied" : "failed", reason: `${variant.label}: ${quote(findings[0].s)} ${verdict ? "meets" : "does not meet"} ${q.comparator} ${q.value}${q.maxValue !== undefined ? `–${q.maxValue}` : ""} ${q.unit}.`, evidenceIds: findings[0].s.evidenceIds, answer: shown, numeric: findings[0].values };
  }
  // Value questions ("what is its garment chest", "how many hours"): return the best-bound scoped statement.
  if (clause.answer === "value") {
    const unitWord = clause.text.match(/\bhow (?:many|much)\s+([a-z]+)/i)?.[1], dim = unitWord ? unitInfo(unitWord).dimension : /\bhow long\b/i.test(clause.text) ? undefined : conceptDimension(terms);
    const valueTerms = terms.filter(t => !unitWord || stem(t) !== stem(unitWord));
    let scoredStatements = scoped.map(s => ({ s, r: relevance(s, valueTerms.length ? valueTerms : terms, g.subjectStems) })).filter(x => x.r > 0);
    // Concept fallback: a measurement question binds to statements carrying that physical dimension.
    if (dim && !scoredStatements.some(x => numericMentions(x.s.text).some(m => m.dimension === dim))) scoredStatements = [...scoredStatements, ...scoped.filter(s => numericMentions(s.text).some(m => m.dimension === dim && (m.span === "dims" || !conceptDimension(terms) || dim !== "length"))).map(s => ({ s, r: 0.5 }))];
    const numeric = topTier(scoredStatements.filter(x => numericMentions(x.s.text).some(m => !dim || m.dimension === dim) && !UNPUBLISHED.test(x.s.text)), g, variant);
    const conceptUnpublished = dim ? scoped.filter(s => UNPUBLISHED.test(s.text) && conceptDimension(contentTerms(s.text)) === dim).map(s => ({ s, r: 0.5 })) : [];
    const unpub = [...scoredStatements.filter(x => UNPUBLISHED.test(x.s.text)), ...conceptUnpublished].sort((a, b) => b.r - a.r);
    const best = numeric.length ? Math.max(...numeric.map(x => x.r)) : 0, top = numeric.filter(x => x.r === best);
    if (!top.length && unpub.length) return { status: "unknown", reason: `The merchant states this is not published or not established: ${quote(unpub[0].s)}. This answers the question as missing merchant evidence, not an interpreter limit.`, evidenceIds: unpub[0].s.evidenceIds, answer: `Not published (${quote(unpub[0].s)})` };
    const chosen = top.length ? top : scoredStatements.filter(x => x.r === Math.max(...scoredStatements.map(y => y.r)));
    if (!chosen.length) return { status: "unknown", reason: `No statement applicable to ${variant.label} states ${terms.join(" ")}; the inspected product page leaves it missing.`, evidenceIds: [], answer: "Not stated on the inspected page" };
    const signatures = unique(top.map(x => numericMentions(x.s.text).filter(m => dim ? m.dimension === dim : !m.dimension.startsWith("count:")).map(m => `${m.dimension}:${m.values.map(v => +v.toFixed(3)).join("x")}`).join("|")));
    if (signatures.length > 1 && unique(top.map(x => x.s.text.toLowerCase())).length > 1) return { status: "conflict", reason: `Applicable statements for ${variant.label} disagree: ${unique(top.map(x => quote(x.s))).join(" vs ")}.`, evidenceIds: unique(top.flatMap(x => x.s.evidenceIds)), answer: `Conflicting: ${unique(top.map(x => x.s.text)).join(" / ")}` };
    const texts = unique(chosen.map(x => x.s.text)).slice(0, 2);
    return { status: "satisfied", reason: `${variant.label}: ${texts.map(t => `“${t}”`).join("; ")}.`, evidenceIds: unique(chosen.flatMap(x => x.s.evidenceIds)), answer: texts.join("; ") };
  }
  // Boolean / inclusion properties, with OR alternatives.
  const groups = alternatives?.length ? alternatives : terms.length ? [terms] : [];
  if (!groups.length) return { status: "unsupported", reason: "The clause names no property beyond the product/option subject; nothing further to verify.", evidenceIds: [] };
  const documentFrequency = (term: string) => g.statements.filter(s => words(s.text).some(w => stemMatch(stem(w), stem(term)))).length;
  const groupResults = groups.map(group => {
    let positive: Statement[] = [], negative: Statement[] = [], unpublished: Statement[] = [];
    // The most discriminative mentioned term must match: a generic head noun ("bristles") cannot stand in for "horsehair bristles".
    const present = group.map(t => ({ t, df: documentFrequency(t) })).filter(x => x.df > 0).sort((a, b) => a.df - b.df);
    const key = group.length > 1 && present.length && present[0].df < present[present.length - 1].df ? present[0].t : undefined;
    const head = group[group.length - 1];
    for (const s of scoped) {
      const rel = relevance(s, group, g.subjectStems);
      if (rel < Math.max(1, Math.ceil(group.length / 2))) continue;
      if (key && !words(s.text).some(w => stemMatch(stem(w), stem(key)))) continue;
      // Polarity is read at the most discriminative term (the key), else the head noun, else any mentioned term.
      const pol = polarityOf(s.text, (key && words(s.text).find(w => stemMatch(stem(w), stem(key)))) || words(s.text).find(w => group.some(t => stemMatch(stem(w), stem(t))) && stemMatch(stem(w), stem(head))) || group.find(t => words(s.text).some(w => stemMatch(stem(w), stem(t))))!);
      if (pol === "positive") positive.push(s); else if (pol === "negative") negative.push(s); else if (pol === "unpublished") unpublished.push(s);
    }
    // A fully matching statement outranks partial term matches.
    const full = (list: Statement[]) => list.filter(s => relevance(s, group, g.subjectStems) === group.length);
    if (full(positive).length || full(negative).length) { positive = full(positive); negative = full(negative); }
    const tier = topTier([...positive, ...negative].map(s => ({ s })), g, variant).map(x => x.s);
    positive = positive.filter(s => tier.includes(s)); negative = negative.filter(s => tier.includes(s));
    return { group, positive, negative, unpublished };
  });
  const describe = (r: typeof groupResults[number]) => r.group.join(" ");
  const conflicts = groupResults.filter(r => r.positive.length && r.negative.length);
  if (conflicts.length) return { status: "conflict", reason: `Applicable statements for ${variant.label} disagree about ${conflicts.map(describe).join(", ")}: ${[...conflicts[0].positive, ...conflicts[0].negative].map(quote).join(" vs ")}.`, evidenceIds: unique(conflicts.flatMap(r => [...r.positive, ...r.negative].flatMap(s => s.evidenceIds))), answer: "Conflicting published statements" };
  const yes = groupResults.filter(r => r.positive.length), no = groupResults.filter(r => r.negative.length), unpub = groupResults.filter(r => r.unpublished.length && !r.positive.length && !r.negative.length);
  const evidence = (rs: typeof groupResults) => unique(rs.flatMap(r => [...r.positive, ...r.negative, ...r.unpublished].flatMap(s => s.evidenceIds)));
  const anyYes = yes.length > 0, allNo = no.length === groupResults.length;
  let truth: boolean | undefined = groups.length > 1 ? (anyYes ? true : allNo ? false : undefined) : (anyYes ? true : no.length ? false : undefined);
  if (truth === undefined) {
    if (unpub.length) return { status: "unknown", reason: `The merchant explicitly leaves ${unpub.map(describe).join(", ")} unestablished: ${unpub.flatMap(r => r.unpublished).map(quote).join("; ")}. This is missing merchant evidence, not an interpreter limit.`, evidenceIds: evidence(unpub), answer: `Not established by the merchant (${unpub.flatMap(r => r.unpublished).map(quote).join("; ")})` };
    return { status: "unknown", reason: `No statement applicable to ${variant.label} mentions ${groups.map(g2 => g2.join(" ")).join(" or ")}; the inspected page does not establish it.`, evidenceIds: [], answer: "Not stated on the inspected page" };
  }
  const support = truth ? yes : no;
  const ok = desirePositive ? truth : !truth;
  return { status: ok ? "satisfied" : "failed", reason: `${variant.label}: ${truth ? "yes" : "no"} for ${support.map(describe).join(" / ")} — ${support.flatMap(r => truth ? r.positive : r.negative).slice(0, 2).map(quote).join("; ")}.`, evidenceIds: evidence(support), answer: truth ? "Yes" : "No" };
}

// ---------------------------------------------------------------- policies
const EXCEPTION = /\b(?:cannot|can't|can ?not|not (?:be )?(?:eligible|returnable|accepted|refundable|refunded|exchanged|covered)|non-?returnable|non-?refundable|final sale|excluded|exclusions?|except|unless|only if|will not|won't|no returns?|ineligible|void|not possible)\b/i;
const CUSTOMER_PAYS = /\b(?:customer|buyer|you|shopper)s?\b[^.]{0,40}\b(?:pay|pays|paid|cover|covers|responsible|cost|bear)\b|\bat (?:your|the customer's|the buyer's) (?:own )?(?:cost|expense)\b|\b(?:deducted|restocking fee|return (?:postage|shipping) (?:is|costs?|fee))\b|\bpaid by (?:the )?(?:customer|buyer|you)\b/i;
const FREE_RETURN = /\bfree (?:returns?|return (?:shipping|postage))\b|\bwe (?:cover|pay)\b[^.]{0,30}\breturn|\bprepaid (?:return )?label\b|\bat no (?:extra )?cost\b/i;
export function policyStatements(knowledge: KnowledgeGraph): Statement[] {
  const out: Statement[] = [];
  for (const p of knowledge.policies) for (const s of splitStatements(p.text)) out.push({ id: `p${out.length + 1}`, text: s.text, evidenceIds: p.evidenceIds, source: "policy", url: p.url });
  return out;
}
export function evaluateEligibility(clause: SemanticClause, intent: SemanticIntent, knowledge: KnowledgeGraph, subject: Statement[]): ClauseResult {
  const policy = [...policyStatements(knowledge), ...subject.filter(s => /\b(?:return|refund|exchange|final sale|send back)\w*/i.test(s.text))];
  if (!policy.length) return { status: "unknown", reason: "No return or exchange policy text was observed within the inspection budget.", evidenceIds: [] };
  const situation = unique([...intent.clauses.filter(c => c.role === "condition").flatMap(c => c.terms), ...clause.terms]).filter(t => !RETURN_WORDS.has(t) && !RETURN_WORDS.has(stem(t)));
  // "unflown"/"unused" state the absence of a condition: they never trigger the exception about flying/using.
  const situationStems = situation.filter(t => !/^un[a-z]{3,}/.test(t) || /^(?:under|until|unit|universal|unique)/.test(t)).map(stem);
  const exceptions = policy.filter(s => EXCEPTION.test(s.text) && words(s.text).some(w => !/^un[a-z]{3,}/.test(w) && situationStems.some(t => stemMatch(stem(w), t))));
  // A requirement of the form "must be un-X" is violated when the shopper reports X.
  const requirement = policy.filter(s => /\bmust be\b|\bonly\b.*\b(?:unused|unopened|uninstalled|unworn|unwashed|original)\b/i.test(s.text) && words(s.text).some(w => /^un/.test(w) && situationStems.some(t => stemMatch(stem(w.slice(2)), t))) && !intent.clauses.some(c => words(c.text).some(w => /^un/.test(w) && words(s.text).includes(w))));
  const reasons: string[] = [], evidence: string[] = [];
  let eligible: boolean | undefined;
  if (exceptions.length || requirement.length) { eligible = false; for (const s of [...exceptions, ...requirement].slice(0, 3)) { reasons.push(quote(s)); evidence.push(...s.evidenceIds); } }
  const windowStatement = policy.find(s => /\bwithin\s+\d+\s*days?\b|\b\d+[- ]days?\b/i.test(s.text) && /\breturn|refund|exchange/i.test(s.text));
  const windowDays = windowStatement ? Number(windowStatement.text.match(/(\d+)[- ]?\s*days?/i)?.[1]) : undefined;
  const asked = intent.text.match(/\bwithin\s+(\d+)\s*days?\b/i), elapsed = intent.text.match(/\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fourteen|twenty|thirty)\s+days?\s+(?:ago|after|later|since)\b/i) || intent.text.match(/\bafter\s+(\d+)\s+days?\b/i);
  const toNumber = (v: string) => /^\d+$/.test(v) ? Number(v) : ({ one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fourteen: 14, twenty: 20, thirty: 30 } as Record<string, number>)[v.toLowerCase()];
  if (windowStatement && windowDays !== undefined) {
    const need = asked ? toNumber(asked[1]) : elapsed ? toNumber(elapsed[1]) : undefined;
    if (need !== undefined) { const fits = need <= windowDays; reasons.push(`${quote(windowStatement)} (${need} ≤ ${windowDays} days: ${fits ? "within" : "outside"} the window)`); evidence.push(...windowStatement.evidenceIds); if (!fits) eligible = false; else if (eligible === undefined) eligible = true; }
  }
  let free: boolean | undefined;
  if (/\bfree\b|\bwho pays\b|\bcost\b|\bpostage\b/i.test(clause.text)) {
    const pays = policy.find(s => CUSTOMER_PAYS.test(s.text)), freeS = policy.find(s => FREE_RETURN.test(s.text));
    if (pays) { free = false; reasons.push(quote(pays)); evidence.push(...pays.evidenceIds); } else if (freeS) { free = true; reasons.push(quote(freeS)); evidence.push(...freeS.evidenceIds); }
  }
  if (eligible === undefined && free === undefined) {
    const relevant = policy.filter(s => relevance(s, clause.terms, new Set()) > 0).slice(0, 2);
    return { status: "unknown", reason: `The observed policy does not decide this situation${relevant.length ? `; closest text: ${relevant.map(quote).join("; ")}` : ""}.`, evidenceIds: unique(relevant.flatMap(s => s.evidenceIds)) };
  }
  const answer = eligible === false ? `No — ${reasons.join("; ")}` : free === false ? `${eligible ? "Returnable, but not free" : "Not free"} — ${reasons.join("; ")}` : `Yes — ${reasons.join("; ")}`;
  return { status: "satisfied", reason: `Policy applied to the stated situation: ${answer}`, evidenceIds: unique(evidence), answer };
}
export function evaluateDelivery(clause: SemanticClause, knowledge: KnowledgeGraph): ClauseResult {
  const policy = policyStatements(knowledge).filter(s => /\b(?:deliver|shipping|ship|dispatch|arriv|business days?|guarantee|cut-?off|island|region|zone|express|standard)\w*/i.test(s.text));
  if (!policy.length) return { status: "unknown", reason: "No shipping or delivery policy text was observed within the inspection budget.", evidenceIds: [] };
  const relevant = policy.map(s => ({ s, rel: relevance(s, clause.terms, new Set()) })).filter(x => x.rel > 0).sort((a, b) => b.rel - a.rel).map(x => x.s);
  const caveats = policy.filter(s => /\b(?:not guaranteed|cannot guarantee|can't guarantee|no guarantee|estimates?|estimated|may take|additional|extra|excluded|quote)\b/i.test(s.text));
  const used = unique([...relevant.slice(0, 3), ...caveats.filter(s => relevant.includes(s) || relevance(s, clause.terms, new Set()) > 0).slice(0, 2)]);
  if (!used.length) return { status: "unknown", reason: `The shipping policy does not mention this destination or date: ${policy.slice(0, 2).map(quote).join("; ")}.`, evidenceIds: unique(policy.slice(0, 2).flatMap(s => s.evidenceIds)) };
  const guaranteed = !used.some(s => /\b(?:not guaranteed|cannot guarantee|can't guarantee|no guarantee|estimates?|estimated|may take|additional|extra|quote)\b/i.test(s.text));
  const answer = guaranteed ? `The policy states: ${used.map(quote).join("; ")}` : `Not guaranteed — ${used.map(quote).join("; ")}`;
  return { status: guaranteed ? "unknown" : "satisfied", reason: `Shipping policy applied to the stated destination/date: ${answer}`, evidenceIds: unique(used.flatMap(s => s.evidenceIds)), answer };
}

// ---------------------------------------------------------------- subject binding and full evaluation
function nameStems(name: string) { return contentTerms(name).map(stem); }
export function bindSubjects(intent: SemanticIntent, knowledge: KnowledgeGraph) {
  const objectiveStems = words(intent.text).map(stem), exclusionText = intent.clauses.filter(c => c.role === "exclusion").map(c => c.text).join(" ");
  const scored = knowledge.products.map(p => { const n = nameStems(p.name); return { p, n, hits: n.filter(s => objectiveStems.some(o => stemMatch(o, s))).length }; });
  const full = scored.filter(x => x.n.length && x.hits === x.n.length).map(x => x.p);
  const partial = scored.filter(x => x.hits > 0 && x.hits >= Math.ceil(x.n.length / 2)).sort((a, b) => b.hits - a.hits);
  const products = full.length ? full : partial.length ? partial.filter(x => x.hits === partial[0].hits).map(x => x.p) : knowledge.products;
  const named = full.length > 0 || partial.length > 0;
  const required = new Map<string, Map<string, Set<string>>>(), excluded = new Map<string, Map<string, Set<string>>>();
  for (const p of products) {
    const axes = productAxes(p, knowledge);
    required.set(p.id, mentionedValuesLoose(intent.text.replace(exclusionText, " "), axes));
    excluded.set(p.id, mentionedValuesLoose(exclusionText, axes));
  }
  return { products, named, required, excluded };
}
function mentionedValuesLoose(text: string, axes: Axes) {
  const found = new Map<string, Set<string>>();
  for (const [axis, values] of axes) for (const value of values) if (new RegExp(`(?<![\\p{L}\\p{N}])${escape(value)}(?:s|es)?(?![\\p{L}\\p{N}])`, "iu").test(text)) found.set(axis, new Set([...(found.get(axis) || []), value]));
  return found;
}
/** Late binding: a quantity that names a native option ("240 g") is identity, and one that pre-modifies the product name describes the subject. */
function groundClauses(clauses: SemanticClause[], product: ProductObservation, knowledge: KnowledgeGraph): SemanticClause[] {
  const values = [...productAxes(product, knowledge).values()].flat();
  clauses = clauses.map(c => {
    // A word right after a named option value is that option's head noun ("linen cover", "grid pages"), not a further property.
    const tokens = words(c.text), heads = new Set<string>(), valueTokens = new Set(values.flatMap(v => words(v)));
    tokens.forEach((t, i) => { if (valueTokens.has(t) && tokens[i + 1] && !valueTokens.has(tokens[i + 1])) heads.add(tokens[i + 1]); });
    const optionNamed = tokens.some(t => valueTokens.has(t));
    if (!optionNamed) return c;
    const terms = c.terms.filter(t => !heads.has(t)), alternatives = c.alternatives?.map(a => a.filter(t => !heads.has(t))).filter(a => a.length);
    return { ...c, terms, alternatives: alternatives?.length ? alternatives : undefined };
  });
  const optionQuantities = [...productAxes(product).values()].flat().flatMap(value => numericMentions(value));
  const nameTokens = contentTerms(product.name).map(stem);
  return clauses.flatMap(c => {
    if (!c.quantity) return [c];
    const q = c.quantity, info = unitInfo(q.unit);
    if (optionQuantities.some(m => m.dimension === info.dimension && m.values.length === 1 && Math.abs(m.values[0] - q.value * info.factor) < 1e-6)) return [{ ...c, quantity: undefined }];
    const at = numericMentions(c.text)[0]?.index ?? -1, nameAt = words(c.text).findIndex(w => nameTokens.some(n => stemMatch(stem(w), n)));
    const nameIndex = nameAt < 0 ? -1 : c.text.toLowerCase().indexOf(words(c.text)[nameAt]);
    if (c.role === "question" && c.answer === "boolean" && at >= 0 && nameIndex > at && c.terms.length) return [{ ...c, quantity: undefined }, { ...c, id: `${c.id}-subject`, role: "hard" as const, answer: undefined, terms: [] }];
    return [c];
  });
}
export type SemanticEvaluation = {
  intent: SemanticIntent; requirements: Requirement[]; evaluation: ObjectiveEvaluation; clarification?: string; answers: string[]; conflicts: Array<{ productId: string; variantId: string; reason: string; evidenceIds: string[] }>;
  answeredProperties: Set<string>; covered: boolean;
};
const ROLE_KIND: Record<string, Requirement["kind"]> = { price: "price", availability: "availability", eligibility: "information", delivery: "information", value: "information", boolean: "attribute", selection: "discovery", comparative: "comparison" };
export function clauseRequirement(c: SemanticClause): Requirement {
  const kind: Requirement["kind"] = c.role === "exclusion" ? "exclusion" : c.role === "condition" ? "use" : c.answer ? ROLE_KIND[c.answer] : c.money ? "price" : "attribute";
  const operator: Requirement["operator"] = c.role === "exclusion" ? "not" : c.money ? (c.money.comparator === "eq" ? "is" : c.money.comparator === "gt" ? "gte" : c.money.comparator) as Requirement["operator"] : c.quantity ? (c.quantity.comparator === "eq" ? "is" : c.quantity.comparator === "gt" ? "gte" : c.quantity.comparator) as Requirement["operator"] : c.role === "question" ? "exists" : "contains";
  const value: Requirement["value"] = c.money ? c.money.amountMinor : c.quantity ? c.quantity.value : c.alternatives?.length ? c.alternatives.map(a => a.join(" ")) : c.terms.join(" ") || c.text;
  return { id: c.id, kind, key: `${c.role}:${c.answer || (c.quantity ? "quantity" : "property")}${c.terms.length ? `:${c.terms.join(" ")}` : ""}`.slice(0, 80), operator, value,
    maxValue: c.money?.maxMinor ?? c.quantity?.maxValue, unit: c.quantity?.unit, currency: c.money?.symbol,
    hard: c.role === "hard" || c.role === "exclusion", sourceText: c.text, evidenceRequired: [c.role === "question" ? "Answer bound to the exact product/option or policy source" : "Scoped browser-visible statement applicable to the exact option"],
    quantifier: c.quantifier, query: c.role === "condition" ? { condition: c.text.slice(0, 120) } : undefined };
}

/**
 * Evaluate a decomposed objective against the observed knowledge graph. Returns covered=false when the
 * objective contains clauses this layer cannot ground, so callers keep the existing evaluation.
 */
export function evaluateSemantic(intent: SemanticIntent, knowledge: KnowledgeGraph, options: { completeCoverage?: boolean; mode?: "directed" | "review" } = {}): SemanticEvaluation {
  const binding = bindSubjects(intent, knowledge), answers: string[] = [], conflicts: SemanticEvaluation["conflicts"] = [], answeredProperties = new Set<string>();
  const policyClauses = intent.clauses.filter(c => c.answer === "eligibility" || c.answer === "delivery");
  const productClauses = intent.clauses.filter(c => !policyClauses.includes(c) && c.role !== "condition" && c.role !== "preference");
  const subjectStems = new Set<string>([...binding.products.flatMap(p => nameStems(p.name)), ...binding.products.flatMap(p => [...productAxes(p).values()].flat().flatMap(v => contentTerms(v).map(stem))), ...binding.products.flatMap(p => [...productAxes(p).keys()].flatMap(k => contentTerms(k).map(stem)))]);
  const candidates: CandidateEvaluation[] = [], checksGlobal: RequirementCheck[] = [];
  const selectedProducts: string[] = [], selectedVariants: string[] = [];
  let clarification: string | undefined;
  // Targeted clarification: an answer depends on a shopper-owned quantity that was not supplied.
  const personal = intent.clauses.find(c => c.personal);
  if (personal) clarification = `What is your ${personal.personal} measurement (and how much room you want over it)? The store publishes product measurements, not your own, so fit cannot be decided without it.`;
  // A bare "$" is shared by several currencies: ask unless the store declares or consistently marks one.
  const ambiguousMoney = intent.clauses.find(c => c.money && (symbolCurrencies[c.money.symbol] || []).length > 1);
  if (!clarification && ambiguousMoney && knowledge.pages.length) {
    const declared = currencyBinding(knowledge), marked = unique(knowledge.products.flatMap(p => p.variants).map(v => v.price?.currency).filter((x): x is string => Boolean(x)));
    if (!(declared && currencyCompatible(ambiguousMoney.money!.symbol, declared)) && !(marked.length === 1 && currencyCompatible(ambiguousMoney.money!.symbol, marked[0]) && declared === marked[0]))
      clarification = `Which currency does “${ambiguousMoney.text}” use? The storefront does not declare one, and ${ambiguousMoney.money!.symbol} is shared by several currencies.`;
  }
  const exactQuestion = intent.clauses.some(c => c.role === "question" && ["price", "availability", "value", "boolean"].includes(c.answer || "")) && !intent.discovery;
  if (!clarification && exactQuestion && !binding.named && knowledge.products.length > 1) clarification = `Which product do you mean: ${knowledge.products.slice(0, 4).map(p => p.name).join(", ")}?`;
  const subjectProducts = binding.products;
  for (const product of subjectProducts) {
    const productClausesGrounded = groundClauses(productClauses, product, knowledge);
    const g = groundProduct(product, knowledge, subjectStems), required = binding.required.get(product.id)!, excluded = binding.excluded.get(product.id)!;
    for (const variant of product.variants) {
      const identityOk = [...required].every(([axis, values]) => values.has(variant.options[axis]));
      const excludedHit = [...excluded].some(([axis, values]) => values.has(variant.options[axis]) && !required.get(axis)?.has(variant.options[axis]));
      if (!identityOk && !intent.discovery) continue;
      const checks: RequirementCheck[] = [{ requirementId: "identity", status: identityOk && !excludedHit ? "satisfied" : "failed",
        reason: identityOk ? (excludedHit ? `${variant.label} is an explicitly excluded option.` : `Native option identity ${variant.label} matches the named product/options.`) : `${variant.label} does not match the named option values (${[...required].map(([a, v]) => `${a}: ${[...v].join("/")}`).join("; ")}).`, evidenceIds: variant.evidenceIds }];
      for (const c of productClausesGrounded) {
        const residual = c.terms.filter(t => !subjectStems.has(stem(t)));
        if (c.answer === "price") { const price = variant.price; checks.push({ requirementId: c.id, status: price ? "satisfied" : "unknown", reason: price ? `${variant.label} is priced ${fmtMoney(price)} on its own selected state.` : `${variant.label} has no option-bound price on the inspected page.`, evidenceIds: price?.evidenceIds || [] }); continue; }
        if (c.answer === "availability" && !residual.filter(t => !/^(?:stock|available|availability|sold|out|order|buy|now|today|stocked)$/.test(t)).length && !c.quantity && !c.money) {
          const known = variant.availability !== "unknown", ok = variant.availability === "available";
          checks.push({ requirementId: c.id, status: c.role === "question" ? (known ? "satisfied" : "unknown") : !known ? "unknown" : ok ? "satisfied" : "failed", reason: known ? `${variant.label} is displayed as ${ok ? "in stock/available" : "sold out/unavailable"}.` : `${variant.label} has no displayed availability.`, evidenceIds: variant.evidenceIds });
          continue;
        }
        if (c.answer === "availability" && c.role === "hard") {
          const known = variant.availability !== "unknown";
          checks.push({ requirementId: c.id + "-stock", status: !known ? "unknown" : variant.availability === "available" ? "satisfied" : "failed", reason: `${variant.label} is displayed as ${variant.availability === "available" ? "in stock/available" : variant.availability === "sold_out" ? "sold out/unavailable" : "unknown availability"}.`, evidenceIds: variant.evidenceIds });
        }
        if (c.money) {
          const price = variant.price, symbolOk = price && currencyCompatible(c.money.symbol, price.currency);
          if (!price || !symbolOk) { checks.push({ requirementId: c.id, status: "unknown", reason: price ? `The requested ${c.money.symbol} amount and the displayed ${price.currency} price are not comparable.` : `${variant.label} has no option-bound price.`, evidenceIds: price?.evidenceIds || [] }); continue; }
          const a = price.amountMinor, t = c.money.amountMinor, ok = c.money.comparator === "lte" ? a <= t : c.money.comparator === "lt" ? a < t : c.money.comparator === "gte" ? a >= t : c.money.comparator === "gt" ? a > t : c.money.comparator === "between" ? a >= t && a <= (c.money.maxMinor ?? t) : a === t;
          checks.push({ requirementId: c.id, status: ok ? "satisfied" : "failed", reason: `${variant.label} costs ${fmtMoney(price)}; required ${c.money.comparator} ${(t / 100).toFixed(2)}${c.money.maxMinor ? `–${(c.money.maxMinor / 100).toFixed(2)}` : ""} (${c.money.symbol}).`, evidenceIds: price.evidenceIds });
          continue;
        }
        if (c.answer === "comparative" && c.comparative?.dimension === "price") { checks.push({ requirementId: c.id, status: variant.price ? "satisfied" : "unknown", reason: variant.price ? `${variant.label}: ${fmtMoney(variant.price)}.` : "No option-bound price.", evidenceIds: variant.price?.evidenceIds || [] }); continue; }
        // Exclusion of an option value (e.g. "leave out Seagrass") is identity-level, already applied.
        const altResidual = c.alternatives?.flatMap(a => a).filter(t => !subjectStems.has(stem(t))) ?? residual;
        if (c.role === "exclusion" && (!residual.length || c.alternatives && !altResidual.length) && !c.quantity) { checks.push({ requirementId: c.id, status: excludedHit ? "failed" : "satisfied", reason: excludedHit ? `${variant.label} is an excluded option.` : `${variant.label} is not an excluded option.`, evidenceIds: variant.evidenceIds }); continue; }
        if (!residual.length && !c.quantity && !c.alternatives?.length) { checks.push({ requirementId: c.id, status: "not_applicable", reason: "This clause only names the product/option subject; identity binding covers it.", evidenceIds: [] }); continue; }
        const result = evaluatePropertyClause({ ...c, terms: residual }, variant, g, c.role !== "exclusion");
        checks.push({ requirementId: c.id, status: result.status, reason: result.reason, evidenceIds: result.evidenceIds });
        if (result.status === "conflict" && identityOk) conflicts.push({ productId: product.id, variantId: variant.id, reason: result.reason, evidenceIds: result.evidenceIds });
        if (result.status !== "unknown" || /not (?:published|established|stated)/i.test(result.reason)) answeredProperties.add(`${product.id}|${residual.join(" ")}`);
      }
      const hardIds = new Set([...intent.clauses.filter(c => c.role === "hard" || c.role === "exclusion").map(c => c.id), ...productClausesGrounded.filter(c => c.role === "hard").map(c => c.id)]);
      const qualifies = checks.every(ch => ch.requirementId === "identity" ? ch.status === "satisfied" : !(hardIds.has(ch.requirementId) || ch.requirementId.endsWith("-stock")) || ["satisfied", "not_applicable"].includes(ch.status));
      candidates.push({ productId: product.id, variantId: variant.id, name: `${product.name} · ${variant.label}`, checks, qualifies });
    }
  }
  const subjectStatements = subjectProducts.flatMap(p => productStatements(p, knowledge));
  for (const c of policyClauses) {
    const r = c.answer === "eligibility" ? evaluateEligibility(c, intent, knowledge, subjectStatements) : evaluateDelivery(c, knowledge);
    checksGlobal.push({ requirementId: c.id, status: r.status, reason: r.reason, evidenceIds: r.evidenceIds });
    if (r.answer) answers.push(r.answer);
  }
  // Comparative answer across bound candidates.
  for (const c of productClauses.filter(c => c.answer === "comparative")) {
    const rows = candidates.filter(x => x.checks.find(ch => ch.requirementId === "identity")?.status === "satisfied");
    const values = rows.map(row => { const p = knowledge.products.find(p => p.id === row.productId)!, v = p.variants.find(v => v.id === row.variantId)!; return { row, value: c.comparative?.dimension === "price" ? v.price?.amountMinor : undefined }; }).filter(x => x.value !== undefined);
    if (values.length >= 2) { const best = values.sort((a, b) => c.comparative!.direction === "min" ? a.value! - b.value! : b.value! - a.value!)[0]; answers.push(`${c.comparative!.direction === "min" ? "Lowest" : "Highest"}: ${best.row.name}`); }
  }
  // Outcome.
  const identityRows = candidates.filter(x => x.checks.find(ch => ch.requirementId === "identity")?.status === "satisfied");
  const qualifying = candidates.filter(x => x.qualifies);
  const questionIds = new Set(intent.clauses.filter(c => c.role === "question").map(c => c.id));
  const hardIds = new Set(intent.clauses.filter(c => c.role === "hard" || c.role === "exclusion").map(c => c.id));
  const bound = intent.discovery ? qualifying : identityRows;
  const relevantConflicts = conflicts.filter(x => bound.some(b => b.variantId === x.variantId) || !intent.discovery);
  for (const row of bound) {
    const parts = row.checks.filter(ch => (questionIds.has(ch.requirementId) || hardIds.has(ch.requirementId) || ch.requirementId.endsWith("-stock")) && ch.status !== "not_applicable").map(ch => `${ch.reason}`);
    answers.push(`${row.name}: ${unique(parts).join(" ")}`.slice(0, 900));
    selectedProducts.push(row.productId); selectedVariants.push(row.variantId);
  }
  const unansweredQuestions = intent.clauses.filter(c => c.role === "question" && c.answer !== "eligibility" && c.answer !== "delivery" && c.answer !== "comparative").filter(c => !bound.length || bound.some(row => { const ch = row.checks.find(x => x.requirementId === c.id); return !ch || ch.status === "unknown" && !/not (?:published|established|stated)|explicitly leaves|missing merchant evidence|leaves it missing/i.test(ch.reason); }));
  // Every explicitly named option value must be bound to an observed native option before an answer is complete.
  const missingNamed = intent.discovery ? [] : subjectProducts.flatMap(p => [...(binding.required.get(p.id) || [])].flatMap(([axis, values]) => [...values].filter(value => !identityRows.some(row => row.productId === p.id && p.variants.find(v => v.id === row.variantId)?.options[axis] === value)).map(value => `${p.name} ${value}`)));
  // Exact (non-discovery) tasks still enforce their hard conditions: "every" needs all named options, otherwise one witness.
  const hardGate = (() => {
    const gated = intent.clauses.filter(c => c.role === "hard" || c.role === "exclusion");
    if (intent.discovery || !gated.length || !identityRows.length) return { blocked: false, outcome: "successful" as InvestigationOutcome };
    const universal = gated.some(c => c.quantifier === "all"), passing = identityRows.filter(r => r.qualifies);
    const failedRow = (r: CandidateEvaluation) => r.checks.some(ch => (hardIds.has(ch.requirementId) || ch.requirementId.endsWith("-stock")) && ch.status === "failed");
    if (universal ? passing.length === identityRows.length : passing.length > 0) return { blocked: false, outcome: "successful" as InvestigationOutcome };
    if (universal && identityRows.some(failedRow)) return { blocked: true, outcome: "blocked" as InvestigationOutcome };
    return { blocked: true, outcome: (identityRows.every(failedRow) && options.completeCoverage !== false ? "no_qualifying_product" : "evidence_unavailable") as InvestigationOutcome };
  })();
  // An all/every claim needs complete bounded coverage and an observed native option for every offered value.
  const universalOpen = !intent.discovery && intent.clauses.some(c => c.quantifier === "all" && c.role !== "condition") && (!options.completeCoverage || subjectProducts.some(p => [...productAxes(p, knowledge)].some(([axis, values]) => (binding.required.get(p.id)?.get(axis) ? [...binding.required.get(p.id)!.get(axis)!] : values).some(value => !identityRows.some(row => row.productId === p.id && p.variants.find(v => v.id === row.variantId)?.options[axis] === value)))));
  const policyOpen = checksGlobal.some(ch => ch.status === "unknown");
  const productObserved = subjectProducts.length > 0 && knowledge.products.length > 0;
  let outcome: InvestigationOutcome;
  if (!knowledge.pages.length) outcome = "inspection_failed";
  else if (clarification) outcome = "ambiguous";
  else if (relevantConflicts.length) outcome = "blocked";
  else if (intent.discovery) {
    const all = candidates.length && candidates.every(x => !x.qualifies);
    const decided = candidates.every(x => x.qualifies || x.checks.some(ch => (hardIds.has(ch.requirementId) || ch.requirementId === "identity" || ch.requirementId.endsWith("-stock")) && ch.status === "failed"));
    outcome = qualifying.length ? (policyOpen ? "partially_successful" : "successful") : all && decided && productObserved && options.completeCoverage ? "no_qualifying_product" : "evidence_unavailable";
  } else if (!identityRows.length && productClauses.length) outcome = "evidence_unavailable";
  else if (missingNamed.length) outcome = identityRows.length ? "partially_successful" : "evidence_unavailable";
  else if (universalOpen) outcome = "evidence_unavailable";
  else if (hardGate.blocked) outcome = hardGate.outcome;
  else outcome = unansweredQuestions.length || policyOpen ? (identityRows.length && !policyOpen ? "partially_successful" : "evidence_unavailable") : "successful";
  if (outcome === "no_qualifying_product") answers.unshift("No: no inspected option satisfies every hard condition.");
  const summaryHead: Record<InvestigationOutcome, string> = {
    successful: intent.discovery ? "Qualifying option(s) found." : "Answered from the inspected public pages.", partially_successful: "Partly answered; some requested facts remain unestablished.", blocked: "The exact option has conflicting published facts; the conflict is reported rather than resolved.",
    no_qualifying_product: "No inspected option satisfies every hard condition.", evidence_unavailable: "The inspected pages do not establish every requested fact.", ambiguous: "A targeted clarification is needed before this can be answered.",
    unsupported: "Unsupported request.", inspection_failed: "The storefront could not be inspected.",
  };
  const conflictText = relevantConflicts.map(x => x.reason);
  const summary = [summaryHead[outcome], clarification ? `Question: ${clarification}` : "", ...conflictText.slice(0, 2), ...answers.slice(0, 8)].filter(Boolean).join(" ").slice(0, 3000);
  // Requirements mirror the checks that are actually run: option identity, each clause, and the stock gate of a compound hard clause.
  const requirements = [...(productClauses.length ? [{ id: "identity", kind: "category" as const, key: "identity:native_options", operator: "is" as const, value: binding.products.map(p => p.name).join(" / ") || intent.text.slice(0, 80), hard: true, sourceText: intent.text, evidenceRequired: ["Native product/option identity of every answered or selected option"] }] : []),
    ...intent.clauses.flatMap(c => [clauseRequirement(c), ...(c.role === "hard" && c.answer === "availability" && (c.quantity || c.money || c.terms.some(t => !/^(?:stock|available|availability|sold|out|order|buy|now|today|stocked)$/.test(t))) ? [{ ...clauseRequirement(c), id: `${c.id}-stock`, kind: "availability" as const, key: `hard:availability:${c.id}`, operator: "is" as const, value: "available", maxValue: undefined, unit: undefined, currency: undefined }] : [])])];
  if (intent.discovery && intent.clauses.some(c => c.quantifier === "all")) requirements.push({ id: "enumerate", kind: "discovery", key: "enumerate_matches", operator: "exists", value: true, hard: true, sourceText: intent.text, evidenceRequired: ["Every observed native option satisfying all hard conditions, not only the first witness"], quantifier: "all" });
  const allChecks = [...checksGlobal, ...candidates.flatMap(x => x.checks)];
  const remainingUncertainty = unique([
    ...(clarification ? [clarification] : []),
    ...unansweredQuestions.map(c => `Unanswered: ${c.text}`), ...missingNamed.map(name => `Named option not observed: ${name}`),
    ...(universalOpen ? ["An all/every claim needs every offered option observed within complete bounded coverage; a single positive option is insufficient."] : []),
    ...(options.completeCoverage ? [] : ["Only pages reached within the inspection budget are covered; unseen products may qualify."]),
    "Public display observations do not establish actual internal sellable stock or independently verified measurements.",
  ]);
  const covered = intent.clauses.length > 0 && intent.limits.length === 0;
  return { intent, requirements, clarification, answers, conflicts: relevantConflicts, answeredProperties, covered,
    evaluation: { outcome, summary, candidates, checks: checksGlobal, selectedProductIds: outcome === "ambiguous" || outcome === "no_qualifying_product" ? [] : unique(selectedProducts), selectedVariantIds: outcome === "ambiguous" || outcome === "no_qualifying_product" ? [] : unique(selectedVariants), evidenceIds: unique(allChecks.flatMap(c => c.evidenceIds)), remainingUncertainty } };
}

/** Findings consistent with the semantic result: no conflict across different options, no missing-fact claim for an answered property. */
export function reconcileFindings(findings: Finding[], result: SemanticEvaluation, objective: GeneralObjective, knowledge: KnowledgeGraph): Finding[] {
  const conflictVariants = new Set(result.conflicts.map(c => c.variantId));
  const kept = findings.filter(f => {
    if (f.category === "conflicting_information") return f.variantIds.some(id => conflictVariants.has(id)) || f.productIds.some(id => result.conflicts.some(c => c.productId === id));
    if (f.category === "missing_product_information") return !f.productIds.some(id => [...result.answeredProperties].some(k => k.startsWith(`${id}|`)));
    return true;
  });
  for (const c of result.conflicts) {
    if (kept.some(f => f.category === "conflicting_information" && f.variantIds.includes(c.variantId))) continue;
    const product = knowledge.products.find(p => p.id === c.productId);
    kept.push({ id: `semantic-conflict-${c.variantId}`, category: "conflicting_information", classification: "missing_product_fact", title: "The same option publishes conflicting values",
      pageUrls: product ? [product.url] : [], productIds: [c.productId], variantIds: [c.variantId], objective: objective.text, observedBehavior: c.reason, evidenceIds: c.evidenceIds, internalEvidenceIds: [],
      whyItMayMatter: "A shopper cannot tell which published value applies to this exact option.", alternativeExplanations: ["One statement may be outdated or refer to a different revision; merchant confirmation is needed."],
      observationConfidence: "high", explanationConfidence: "moderate", potentialMerchantImpact: { status: "unmeasured", description: "Not measured." }, recommendation: "Confirm the correct value and publish one consistent statement for this option.",
      feasibility: "merchant_evidence_required", missingInformation: ["The merchant's authoritative value for this option"], verification: "Re-inspect the product page after correction.",
      priority: { level: "medium", reasons: ["Decision-critical fact disagrees for one exact option"], observedSeverity: "friction", measuredFrequency: null, demandEvidence: null, effort: "small", reversible: true, adverseEffects: [] }, rootCauseKey: `semantic-conflict:${c.productId}` });
  }
  return kept;
}
export type { EvidenceRecord };

import { prepareCustomerReply, type ProductEvidence } from "../product-evidence";

export const DIRECTIONS = {
  product: { name: "Product introduction", visual: "Centred product on a quiet backdrop", audience: "People seeing the product for the first time", copy: "A closer look.", layout: "catalogue" },
  details: { name: "Design details", visual: "A larger crop-free product area and contrasting typography", audience: "People comparing visible design details", copy: "See the details.", layout: "editorial" },
  styling: { name: "Styling exploration", visual: "An atmospheric supporting scene behind the original product photograph", audience: "People exploring how to style a cap", copy: "Explore the look.", layout: "editorial" },
} as const;

export const METHODS = ["compose", "background", "clip"] as const;
export const CHECKS = ["productFidelity", "claimAccuracy", "brandCompliance", "creativeQuality", "readability", "technical", "permissions"] as const;
export type Check = typeof CHECKS[number];
export type Method = typeof METHODS[number];
export type Direction = keyof typeof DIRECTIONS;
export type Brand = { colours: { background: string; ink: string; accent: string }; font: "sans-serif" | "serif" | "monospace"; tone: string; position: string; restrictions: string; preferences: string; examples: string };
export type ResearchRow = { id: string; kind: string; payload: Record<string, unknown>; created_at: string };
export type Concept = ReturnType<typeof makeConcept>;

export class AdvertisingInputError extends Error {}

export function plain(value: unknown, max: number, required = false) {
  if (value === undefined && !required) return "";
  if (typeof value !== "string" || value.length > max || /[\u0000-\u001f\u007f]/.test(value) || (required && !value.trim()))
    throw new AdvertisingInputError("Enter valid bounded text.");
  return value.trim();
}

export function brandSpec(input: Record<string, unknown>): Brand {
  const colour = (value: unknown, fallback: string) => {
    if (value == null || value === "") return fallback;
    if (typeof value !== "string" || !/^#[a-f\d]{6}$/i.test(value)) throw new AdvertisingInputError("Enter a six-digit hex brand colour.");
    return value;
  };
  const font = input.font ?? "sans-serif";
  if (font !== "sans-serif" && font !== "serif" && font !== "monospace") throw new AdvertisingInputError("Choose a supported brand typeface.");
  return { colours: { background:colour(input.background,"#f6efdf"), ink:colour(input.ink,"#18291e"), accent:colour(input.accent,"#dedac6") },
    font, tone:plain(input.tone,150), position:plain(input.position,200), restrictions:plain(input.restrictions,500),
    preferences:plain(input.preferences,250), examples:plain(input.examples,500) };
}

export const researchTypes = ["question","review","purchase","return","historical_ad","external","hypothesis"] as const;
export function reviewedObservation(input: Record<string, unknown>) {
  if (input.reviewed !== true || !researchTypes.some(kind => kind === input.kind)) throw new AdvertisingInputError("Confirm review of a supported source.");
  const observedAt = plain(input.observedAt,40,true);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(observedAt) || !Number.isFinite(Date.parse(observedAt)) ||
      new Date(observedAt).toISOString().slice(0,10) !== observedAt) throw new AdvertisingInputError("Enter a valid observation date.");
  const authority = input.authority;
  if (authority !== "observed" && authority !== "merchant_statement" && authority !== "hypothesis") throw new AdvertisingInputError("Identify the source authority.");
  if (input.kind === "hypothesis" && authority !== "hypothesis") throw new AdvertisingInputError("Record this as a hypothesis.");
  return { kind:input.kind, authority, observedAt, source:plain(input.source,160,true), summary:plain(input.summary,500,true) };
}

export const feedbackTypes = ["accept_concept","reject_hypothesis","correct_claim","revise_copy","reject_media","brand_change","approve_output"] as const;
export const performanceReferenceFields = ["campaignReference","placement","attributionWindow","observedAt","metric","value","unit","source"] as const;
type DirectionChoice = { direction: Direction; method: Method; sources: number[] };
export const directionSchema = {
  type:"object", additionalProperties:false, required:["choices"], properties:{choices:{type:"array", minItems:2,maxItems:3,items:{
    type:"object", additionalProperties:false, required:["direction","method","sources"], properties:{
      direction:{type:"string",enum:Object.keys(DIRECTIONS)}, method:{type:"string",enum:METHODS},
      sources:{type:"array",maxItems:4,items:{type:"integer",minimum:0}}
    }
  }}}
};

function makeConcept(choice: DirectionChoice, objective: string, product: ProductEvidence, rows: ResearchRow[]) {
  const direction = DIRECTIONS[choice.direction];
  return { ...direction, id:choice.direction, objective, method:choice.method, audienceStatus:"unvalidated_hypothesis",
    headline:product.product.title.slice(0,48), caption:direction.copy, copyChoices:[direction.copy,"Explore the design.","Get to know this design."],
    claims:[] as string[], reviewedProductFacts:prepareCustomerReply(product).facts,
    evidence:choice.sources.map(i=>rows[i].id),
    rationale:"Show the original product and test the visual direction. The selected evidence suggests a question to explore and does not establish demand.",
    scenes:["Original product introduction", "Additional approved product views", ...(choice.method==="clip"?["Supporting scene with no product claim"]:[])],
    placement:"Product-introduction social creative", sourceRequirements:["Approved product photography","Approved mark where available"],
    generation:choice.method==="compose"?{images:0,clips:0}:{images:choice.method==="background"?1:0,clips:choice.method==="clip"?1:0},
    evaluation:CHECKS };
}

export function chooseDirections(value: unknown, count: number): DirectionChoice[] {
  const options = (value as {choices?: unknown})?.choices;
  if (!Array.isArray(options) || options.length < 2 || options.length > 3) throw new AdvertisingInputError("Expected two or three creative directions.");
  const seen = new Set<string>();
  return options.map(item => {
    if (!item || typeof item !== "object" || Object.keys(item).sort().join() !== "direction,method,sources" ||
      !Object.hasOwn(DIRECTIONS,item.direction) || seen.has(item.direction) || !METHODS.includes(item.method) ||
      !Array.isArray(item.sources) || item.sources.length > 4 ||
      item.sources.some((i: unknown)=>typeof i !== "number" || !Number.isInteger(i) || i<0 || i>=count)) throw new AdvertisingInputError("Plan contains unsupported directions or references.");
    seen.add(item.direction);
    return { direction:item.direction, method:item.method, sources:[...new Set<number>(item.sources)] };
  });
}

export async function researchStrategy(product: ProductEvidence, objective: string, memory: ResearchRow[],
  director?: (context: unknown) => Promise<unknown>, brand?:Record<string,unknown>) {
  const rows = memory.filter(item=>item.kind==="observation").slice(0,20);
  const feedback = memory.filter(item=>item.kind==="feedback").slice(0,12);
  const rejected = new Set(feedback.filter(item=>item.payload.type==="reject_hypothesis").map(item=>item.payload.concept));
  const choices = Object.keys(DIRECTIONS).map((direction,index)=>({
    direction, method:METHODS[index], sources:rows.flatMap((row,i)=>row.payload.authority==="observed"?[i]:[]).slice(0,3)
  }));
  choices.sort((a,b)=>Number(rejected.has(a.direction))-Number(rejected.has(b.direction)));
  const context = {objective, brand, facts:prepareCustomerReply(product).facts, observations:rows, feedback};
  const picked = chooseDirections(director ? await director(context) : {choices},rows.length);
  picked.sort((a,b)=>Number(rejected.has(a.direction))-Number(rejected.has(b.direction)));
  return { version:2 as const, objective, planner:director?"structured_fixture":"deterministic_fixture", product:product.product,
    profile:product.profile, coverage:product.coverage, sources:rows, feedback,
    unknowns:[...product.missing,...(product.fields.some(field=>field.conflictCount)?["Product passport contains conflicting observations."]:[]),
      "Audience demand and campaign outcomes are unknown.", ...(rows.length?[]:["No reviewed customer observations supplied."])],
    concepts:picked.map(option=>makeConcept(option,objective,product,rows)) };
}

function luminance(colour:string) {
  const channels = (colour.match(/[a-f\d]{2}/gi)??[]).map(channel=>parseInt(channel,16)/255)
    .map(channel=>channel<=.04045?channel/12.92:((channel+.055)/1.055)**2.4);
  return channels[0]*.2126+channels[1]*.7152+channels[2]*.0722;
}

export function evaluateFinish(brand:Brand, claims:string, productPhotos:number) {
  const ink=luminance(brand.colours.ink), paper=luminance(brand.colours.background);
  const contrast=(Math.max(ink,paper)+.05)/(Math.min(ink,paper)+.05);
  return {
    hardFailures:[...(contrast<4.5?["Headline and captions need sufficient contrast."]:[]),
      ...(claims?["This plan contains copy outside the bounded claim contract."]:[]),
      ...(!productPhotos?["An approved product image is required."]:[])],
    checks:{productFidelity:"compare original views in both outputs",claimAccuracy:"bounded copy with no product claims",
      brandCompliance:"review exact logo and selected brand version",creativeQuality:"merchant judgment",
      readability:{contrast:Number(contrast.toFixed(2)),minimum:4.5},technical:"PNG and complete MP4 decoded",
      permissions:"confirm usage rights for every source and placement"},
    visualModel:"not_run", referenceComparison:"unchanged original product images in composed product scenes; manual comparison required",
  };
}

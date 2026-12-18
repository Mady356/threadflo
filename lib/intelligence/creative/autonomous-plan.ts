import { prepareCustomerReply, type ProductEvidence } from "../product-evidence";
import { AdvertisingInputError, plain } from "./director";
import { CreativeError } from "./store";

export const researchTools = ["category","competitor","customer","use_case","season","placement"] as const;
export const sceneMethods = ["photo","cutout","background","photo_motion","original_clip","support_clip","image_to_video"] as const;
export const features = ["silhouette","brim","panels","seams","colour","texture","logo","closure","details","temporal"] as const;
type Tool = typeof researchTools[number];
export type Method = typeof sceneMethods[number];
export type Source = {id:string; tool:string; question:string; operation:string; identity:string; url:string|null;
  observedAt:string|null; retrievedAt:string; summary:string; limitation:string};
const str = {type:"string"};
const arr = (items:object)=>({type:"array",items});
const choice = (values:readonly string[])=>({type:"string",enum:values});
const shape = (properties:Record<string,object>)=>({type:"object",additionalProperties:false,properties,required:Object.keys(properties)});
export const planningSchema = shape({searches:arr(shape({tool:choice(researchTools),question:str,query:str})),gaps:arr(str)});
const claims = shape({observationId:str,text:str});
const scene = shape({method:choice(sceneMethods),description:str,reference:choice(["primary","alternate","approved_clip"]),prompt:str});
const concept = shape({name:str,thesis:str,useCase:str,motivation:str,evidence:arr(str),assumptions:arr(str),message:str,
  hook:str,headline:str,caption:str,claims:arr(claims),visualLanguage:str,scenes:arr(scene),placement:str,
  responseHypothesis:str,experiment:str});
export const conceptSchema = shape({known:arr(str),interpretation:str,alternatives:arr(str),conflicts:arr(str),unknowns:arr(str),
  hypotheses:arr(str),concepts:arr(concept)});
export const visualSchema = shape({features:shape(Object.fromEntries(features.map(feature=>[feature,choice(["consistent","flag","uncertain","not_visible"])]))),
  notes:str});

export type Search = {tool:Tool;question:string;query:string};
type ReviewedClaim = {observationId:string;text:string};
export type Scene = {method:Method;description:string;reference:"primary"|"alternate"|"approved_clip";prompt:string};
export type Concept = {id:string;name:string;thesis:string;useCase:string;motivation:string;evidence:string[];assumptions:string[];
  message:string;hook:string;headline:string;caption:string;claims:ReviewedClaim[];visualLanguage:string;scenes:Scene[];
  placement:string;responseHypothesis:string;experiment:string;comparison:{evidence:number;brand:string;originality:string;
  fidelity:string;feasibility:string;requirements:string[];learning:string;score:number}};
export type Synthesis = {known:string[];interpretation:string;alternatives:string[];conflicts:string[];unknowns:string[];
  hypotheses:string[];concepts:Concept[];recommended:string;recommendation:string};
export type Visual = {features:Record<typeof features[number],"consistent"|"flag"|"uncertain"|"not_visible">;notes:string};

export function searches(value:{searches:Search[];gaps:string[]}) {
  const unique = new Set<string>();
  const rows = value.searches.slice(0,4).map(row=>{
    const query=plain(row.query,90,true), question=plain(row.question,180,true);
    if (!researchTools.includes(row.tool) || !/^[\p{L}\p{N} -]+$/u.test(query))
      throw new CreativeError("The research tool request is outside the bounded catalogue.");
    const key = row.tool+":"+query.toLowerCase();
    if (unique.has(key)) throw new CreativeError("The research plan repeats a search.");
    unique.add(key);
    return {tool:row.tool,question,query};
  });
  return {searches:rows,gaps:lines(value.gaps)};
}

const changeable = /[%₹$€£]|\b(?:price|discount|save \d|in stock|sold out|free shipping|buy one|only \d|limited (?:offer|stock)|today only)\b/i;
const factual = /\d|\b(?:waterproof|water.resistant|breathable|sweatproof|quick.dry|upf|uv.protection|guaranteed|hypoallergenic|adjustable|one.size|fits? all|made with|100 percent|best.selling|certified|organic|cotton|recycled|handmade|machine washable)\b/i;
const lines = (items:string[])=>items.slice(0,8).map(item=>plain(item,300,true));

export function reviewCopy(headline:string,caption:string,claims:ReviewedClaim[],evidence:ProductEvidence) {
  const catalogue = prepareCustomerReply(evidence).facts;
  const title = plain(headline,48,true), copy = plain(caption,72,true);
  const bound = claims.slice(0,4);
  if (bound.length!==claims.length || new Set(bound.map(c=>c.observationId)).size!==bound.length ||
      bound.some(c=>!catalogue.some(f=>f.observationId===c.observationId && f.text===c.text)))
    throw new CreativeError("Factual copy must match an exact reviewed passport observation.");
  for (const text of [title,copy]) {
    if (changeable.test(text)) throw new CreativeError("Offer, availability and price copy require a verified commercial source.");
    if (factual.test(text) && !bound.some(c=>c.text===text)) throw new CreativeError("Review the evidence for factual advertising copy.");
  }
  if (bound.some(c=>c.text!==title && c.text!==copy)) throw new CreativeError("Bind fact references to the exact words in the export.");
  return {headline:title,caption:copy,claims:bound};
}

export function compile(value:Omit<Synthesis,"recommended"|"recommendation">,sources:Source[],evidence:ProductEvidence,
  assets:{alternate:boolean;clip:boolean;logo:boolean;cutout:boolean}) : Synthesis {
  const used = new Set<string>();
  const concepts = value.concepts.slice(0,4).flatMap((item,index)=>{
    try {
      const copy=reviewCopy(item.headline,item.caption,item.claims,evidence);
      const name=plain(item.name,48,true), thesis=plain(item.thesis,240,true);
      const refs=[...new Set(item.evidence)].filter(id=>sources.some(source=>source.id===id));
      if (!refs.length || refs.length!==new Set(item.evidence).size || used.has(name.toLowerCase()) || used.has(thesis.toLowerCase())
        || used.has(copy.headline.toLowerCase()) || item.scenes.length<2 || item.scenes.length>4) return [];
      const scenes=item.scenes.map((s,i)=>{
        if (!sceneMethods.includes(s.method) || (s.reference==="alternate" && !assets.alternate) ||
          (s.method==="original_clip")!==(s.reference==="approved_clip") || (s.method==="original_clip" && !assets.clip) ||
          (["background","cutout"].includes(s.method) && !assets.cutout) ||
          (i===0 && ["original_clip","support_clip","image_to_video"].includes(s.method)))
          throw new CreativeError("The proposed scene cannot use the available references.");
        return {...s,description:plain(s.description,180,true),prompt:plain(s.prompt,420)};
      });
      const generated=scenes.filter(s=>["background","image_to_video","support_clip"].includes(s.method));
      const risk=scenes.some(s=>s.method==="image_to_video")?3:generated.length?2:1;
      const requirements=generated.map(s=>s.method==="background"?"OpenAI Images background":"Runway video");
      const score=refs.length*2-risk-requirements.length;
      const clean={id:"concept-"+(index+1),name,thesis,...copy,useCase:plain(item.useCase,180,true),motivation:plain(item.motivation,180,true),
        evidence:refs,assumptions:lines(item.assumptions),message:plain(item.message,200,true),hook:plain(item.hook,160,true),
        visualLanguage:plain(item.visualLanguage,200,true),scenes,placement:plain(item.placement,100,true),
        responseHypothesis:plain(item.responseHypothesis,220,true),experiment:plain(item.experiment,220,true),
        comparison:{evidence:refs.length,brand:assets.logo?"Uses the approved logo. Merchant checks tone.":"Merchant checks tone and brand treatment.",
          originality:"Distinct thesis and headline within this research run.",fidelity:["","Approved photography","Review generated supporting media","Review product motion closely"][risk],
          feasibility:"All required sources are available in the project.",requirements,learning:item.experiment.slice(0,220),score}};
      used.add(name.toLowerCase()); used.add(thesis.toLowerCase()); used.add(copy.headline.toLowerCase());
      return [clean];
    } catch (error) {
      if (error instanceof CreativeError || error instanceof AdvertisingInputError) return [];
      throw error;
    }
  });
  if (concepts.length<2) throw new CreativeError("The proposed concepts need a new research pass or clearer constraints.");
  const preferred=[...concepts].sort((a,b)=>b.comparison.score-a.comparison.score)[0];
  return {known:lines(value.known),interpretation:plain(value.interpretation,500,true),alternatives:lines(value.alternatives),conflicts:lines(value.conflicts),
    unknowns:lines(value.unknowns),hypotheses:lines(value.hypotheses),concepts,recommended:preferred.id,
    recommendation:"Favours stronger evidence links, fewer paid operations and lower product-fidelity risk. Customer response is an experiment hypothesis."};
}

export function visualDisposition(values:Visual[]) {
  const flags=values.flatMap((value,frame)=>features.filter(key=>value.features[key]==="flag").map(feature=>({frame,feature})));
  const unknown=values.flatMap((value,frame)=>features.filter(key=>value.features[key]==="uncertain").map(feature=>({frame,feature})));
  return {flags,unknown,decision:flags.length?"reject":unknown.length||!values.length?"abstain":"manual_review"};
}

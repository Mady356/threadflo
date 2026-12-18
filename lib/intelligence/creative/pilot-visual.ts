import { createHash } from "node:crypto";
import { open } from "node:fs/promises";
import sharp from "sharp";
import type { Providers } from "./autonomous-providers";
import { visualDisposition, visualSchema, type Visual } from "./autonomous-plan";
import { acceptedSupportingVideo, sampleCreativeFrames } from "./render";

const conditionNames=["exact","permissible","colour","brim","panel_seam","logo","closure","substitution","occlusion","temporal"] as const;
type Label="consistent"|"defect"|"abstain";
export type BlindCase={id:string;condition:typeof conditionNames[number];truth:Label;reviews:Label[];
  reference:string;candidate:string;video?:{seconds:number;scenes:number}};
export type BlindDataset={kind:"synthetic"|"approved_real";cases:BlindCase[]};
export type BlindInput={reference:Buffer;frames:Buffer[]};
export type BlindObservation={label:Label;costMinor:number|null;currency:string|null};
export type BlindEvaluator={kind:"deterministic"|"fixture_transport"|"live_model";evaluate:(input:BlindInput)=>Promise<BlindObservation>};
const labels=new Set<Label>(["consistent","defect","abstain"]);
const sha=(bytes:Buffer)=>createHash("sha256").update(bytes).digest("hex");

async function boundedFile(path:string,limit:number) {
  const handle=await open(path,"r");
  try {
    const file=await handle.stat();
    if (!file.isFile() || file.size<1 || file.size>limit) throw Error("Invalid visual benchmark asset size.");
    const bytes=Buffer.alloc(file.size+1);
    const {bytesRead}=await handle.read(bytes,0,bytes.length,0);
    if (bytesRead!==file.size) throw Error("Benchmark asset changed while reading.");
    return bytes.subarray(0,bytesRead);
  } finally { await handle.close(); }
}

async function pixels(bytes:Buffer) {
  return sharp(bytes,{limitInputPixels:10_000_000}).rotate().png().toBuffer();
}

export async function blindDataset(dataset:BlindDataset,resolve:(name:string)=>string,evaluator:BlindEvaluator) {
  if (!["synthetic","approved_real"].includes(dataset.kind) || !dataset.cases.length || dataset.cases.length>250)
    throw Error("Select a bounded independently reviewed benchmark.");
  const ids=new Set<string>();
  const results:{id:string;condition:string;truth:Label;reviewerDisagreement:boolean;result:Label;latencyMs:number;
    costMinor:number|null;currency:string|null;referenceDigest:string;frameDigests:string[]}[]=[];
  for (const entry of dataset.cases) {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(entry.id) || ids.has(entry.id) || !conditionNames.includes(entry.condition)
      || !labels.has(entry.truth) || entry.reviews.length<2 || entry.reviews.length>10 || entry.reviews.some(label=>!labels.has(label)))
      throw Error("Invalid benchmark label or independent review record.");
    ids.add(entry.id);
    const reference=await pixels(await boundedFile(resolve(entry.reference),5_000_000));
    const input=await boundedFile(resolve(entry.candidate),entry.video?8_000_000:5_000_000);
    let frames:Buffer[];
    if (entry.video) {
      const {seconds,scenes}=entry.video;
      if (!Number.isFinite(seconds)||seconds<1||seconds>12||!Number.isInteger(scenes)||scenes<1||scenes>4)
        throw Error("Invalid ordered video sampling specification.");
      const checked=await acceptedSupportingVideo(input,true);
      if (Math.abs((checked.duration??0)-seconds)>0.12) throw Error("Benchmark video duration differs from its decoded duration.");
      frames=(await sampleCreativeFrames(input,seconds,scenes,()=>[0.05,0.27,0.6,0.94])).flat();
    } else frames=[await pixels(input)];
    const start=performance.now();
    // The evaluator sees decoded bytes and order only. No labels, IDs, file paths, or defect names.
    const observation=await evaluator.evaluate({reference,frames});
    if (!labels.has(observation.label) || (observation.costMinor!==null &&
      (!Number.isSafeInteger(observation.costMinor) || observation.costMinor<0 || !/^[A-Z]{3}$/.test(observation.currency??""))))
      throw Error("Invalid benchmark evaluator response.");
    results.push({id:entry.id,condition:entry.condition,truth:entry.truth,reviewerDisagreement:new Set(entry.reviews).size>1,
      result:observation.label,latencyMs:Math.max(0,Math.round(performance.now()-start)),costMinor:observation.costMinor,
      currency:observation.currency,referenceDigest:sha(reference),frameDigests:frames.map(sha)});
  }
  const assessed=results.length;
  return {dataset:dataset.kind,evaluator:evaluator.kind,assessed,results,
    falseAcceptances:results.filter(row=>row.truth==="defect"&&row.result==="consistent").length,
    falseRejections:results.filter(row=>row.truth==="consistent"&&row.result==="defect").length,
    abstentions:results.filter(row=>row.result==="abstain").length,
    reviewerDisagreement:results.filter(row=>row.reviewerDisagreement).length,
    meanLatencyMs:Math.round(results.reduce((sum,row)=>sum+row.latencyMs,0)/assessed),
    unresolvedCosts:results.filter(row=>row.costMinor===null).length,
    reportedByCurrency:Object.fromEntries([...new Set(results.flatMap(row=>row.currency?[row.currency]:[]))].map(currency=>[currency,
      results.filter(row=>row.currency===currency).reduce((sum,row)=>sum+(row.costMinor??0),0)]))};
}

export const exactPixelBaseline:BlindEvaluator={
  kind:"deterministic",
  async evaluate({reference,frames}) {
    return {label:frames.every(frame=>frame.equals(reference))?"consistent":"abstain",costMinor:null,currency:null};
  },
};

const blindedInstruction="Compare the approved reference first against ordered candidate samples. Inspect silhouette, brim, panels, seams, colour, texture, logo, closure, other details and temporal consistency. Allow plausible changes in angle and lighting. Mark uncertainty for occlusion or insufficient evidence. Flag actual product inconsistencies. Human review of the complete media remains required.";

/** Supply the already-authorised, monetarily metered operation from the caller. */
export function structuredBlindEvaluator(run:(invoke:()=>Promise<{value:Visual}>)=>Promise<BlindObservation|{value:Visual}>,
  provider:Providers,kind:Exclude<BlindEvaluator["kind"],"deterministic">):BlindEvaluator {
  return {kind,async evaluate({reference,frames}) {
    const value=await run(()=>provider.structure<Visual>("ad4_blind_visual",visualSchema,blindedInstruction,{},[reference,...frames]
      .map((bytes,index)=>({bytes,mime:"image/png",name:index===0?"Reference":"Candidate sample"}))));
    if ("label" in value) return value;
    const verdict=visualDisposition([value.value]).decision;
    return {label:verdict==="reject"?"defect":verdict==="abstain"?"abstain":"consistent",costMinor:null,currency:null};
  }};
}

import { createHash } from "node:crypto";
import sharp from "sharp";
import { advertisingStructured, type VisionFile } from "@/lib/server/vision-provider";
import { provisionalOpenAIImages } from "./media";
import { runwayClip } from "./video-provider";
import { fixtureSupportingClip } from "./render";
import { features, type Search, type Source } from "./autonomous-plan";
import type { Project } from "./store";

const wiki = "https://en.wikipedia.org/w/rest.php/v1/search/page";
const fixtureHost = "video-fixtures.threadflo.invalid";

export type ProviderGrant = {approvedBy:string;account:string;business:string;project:string;evidence:string;expiresAt:string;
  dataProcessingApproved:true;outputHandlingApproved:true;allowanceVersion:string;journal:string;optIn:true;
  textModel:string;imageModel:string;openAIKey:string;runwayKey:string;outputHosts:string[]};
export function providerSet(config:{transport:typeof fetch;openAIKey:string;runwayKey:string;textModel:string;imageModel:string;
  outputHosts:string[];mode:"fixture"|"authorised";journal?:string;allowanceVersion?:string}) {
  return {
    mode:config.mode,journal:config.journal,allowanceVersion:config.allowanceVersion,
    textModel:config.textModel,imageModel:config.imageModel,
    structure:<T>(name:string,schema:object,instruction:string,context:unknown,files:VisionFile[]=[]) =>
      advertisingStructured<T>(name,schema,instruction,context,files,{key:config.openAIKey,model:config.textModel,transport:config.transport}),
    search:(query:Search,now:string)=>publicResearch(query,now,config.transport),
    image:provisionalOpenAIImages(config.openAIKey,config.transport),
    video:runwayClip(config.runwayKey,config.outputHosts,config.transport),
  };
}
export type Providers = ReturnType<typeof providerSet>;

/** The local HTTP workflow only creates fixture projects. An operator-owned runner may
 * supply a time-limited grant for an explicitly registered project and evidence digest. */
export function authorisedProviders(project:Project,evidence:string,grant:ProviderGrant,transport:typeof fetch=fetch) {
  if (project.fixture || grant.optIn!==true || !grant.approvedBy?.trim() || !grant.account?.trim() || grant.business!==project.business ||
     grant.project!==project.id || grant.evidence!==evidence || !grant.dataProcessingApproved || !grant.outputHandlingApproved ||
     !(Date.parse(grant.expiresAt)>Date.now()) || !grant.journal?.startsWith("/") || !grant.allowanceVersion?.trim() ||
     !grant.openAIKey?.trim() || !grant.runwayKey?.trim() || !/^gpt-[\w.-]+$/.test(grant.textModel) ||
     !/^gpt-image-[\w.-]+$/.test(grant.imageModel) || !grant.outputHosts.length ||
     grant.outputHosts.some(host=>!/^[-a-z0-9]+(?:\.[-a-z0-9]+)+$/.test(host)))
    throw Error("Provider activation prerequisites are missing.");
  return providerSet({...grant,transport,mode:"authorised"});
}

const plainExcerpt=(value:unknown,max:number)=> typeof value==="string"
  ? value.replace(/<[^>]*>/g," ").replace(/[\u0000-\u001f]+/g," ").replace(/\s+/g," ").trim().split(" ").slice(0,18).join(" ").slice(0,max) : "";

export async function publicResearch(search:Search,now:string,transport:typeof fetch) : Promise<Source[]> {
  const url=new URL(wiki);
  url.searchParams.set("q",search.query);
  url.searchParams.set("limit","3");
  const response=await transport(url,{headers:{"User-Agent":"ThreadfloResearch/1.0 (https://github.com/Mady356/threadflo)","Accept":"application/json"},
    signal:AbortSignal.timeout(8_000),redirect:"error"});
  if (!response.ok || !response.body) throw Error("Public research source unavailable.");
  const reader=response.body.getReader();
  const chunks:Uint8Array[]=[];
  let length=0;
  try {
    for (;;) {
      const {done,value}=await reader.read();
      if (done) break;
      length+=value.length;
      if (length>256_000) { await reader.cancel(); throw Error("Public research exceeded its bounded response."); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const payload=JSON.parse(Buffer.concat(chunks).toString());
  if (!Array.isArray(payload.pages)) throw Error("Unexpected public research response.");
  return payload.pages.slice(0,3).flatMap((page:{key?:unknown;description?:unknown;excerpt?:unknown;title?:unknown})=>{
    if (typeof page.key!=="string" || !page.key.length || page.key.length>160) return [];
    const summary=plainExcerpt(page.description || page.excerpt,140);
    if (!summary) return [];
    return [{id:createHash("sha256").update(search.tool+":"+page.key).digest("hex").slice(0,14),tool:search.tool,
      question:search.question,operation:"Wikimedia REST search: "+search.query,identity:plainExcerpt(page.title,100)||"Wikimedia",
      url:"https://en.wikipedia.org/wiki/"+encodeURIComponent(page.key), observedAt:null,retrievedAt:now,summary,
      limitation:"Public background evidence. No merchant demand, audience preference or campaign profitability can be inferred."}];
  });
}

const corpus:Record<string,{key:string;title:string;description:string}> = {
  category:{key:"Baseball_cap",title:"Synthetic category background",description:"A cap shape offers recognizable silhouette cues in a product introduction."},
  use_case:{key:"Capsule_wardrobe",title:"Synthetic styling note",description:"Repeated styling with familiar layers can communicate a use-case hypothesis."},
  customer:{key:"Customer_experience",title:"Synthetic customer discussion",description:"Shoppers may seek a clear look at the back before comparing options."},
  competitor:{key:"Advertising",title:"Synthetic public creative note",description:"A public example uses a short detail reveal. Profitability and reach are unknown."},
  season:{key:"Season",title:"Synthetic seasonal note",description:"Styling and lighting choices can vary with local seasons."},
  placement:{key:"Online_advertising",title:"Synthetic placement note",description:"A short vertical layout can be explored as a creative-format hypothesis."},
};

type FixtureContext={objective?:string; sources?:Source[]; searches?:Search[]; scene?:string; frame?:number;
  case?:string; assets?:{cutout:boolean;alternate:boolean}; feedback?:unknown[]};
function fixtureResponse(name:string,context:FixtureContext) {
  const objective=context.objective?.toLowerCase()??"";
  const detail=/stitch|detail|back|construction|closure/.test(objective);
  const outfit=/style|outfit|wardrobe|pair/.test(objective);
  if (name==="ad3_research") {
    const selected=detail?["customer","competitor"]:outfit?["use_case","season"]:["category","placement"];
    return {gaps:["Which merchandise details should the advertising show first?"],searches:selected.map(tool=>({
      tool,question:"Which public observations help test the "+tool.replace("_"," ")+" hypothesis?",query:"cap "+tool.replace("_"," "),
    }))};
  }
  if (name==="ad3_visual") {
    const outcome = Object.fromEntries(features.map(key=>[key,key==="closure"?"not_visible":"consistent"]));
    const defect:Record<string,string>={colour:"colour",brim:"brim",logo:"logo",details:"panels",temporal:"temporal"};
    if (context.case && defect[context.case]) outcome[defect[context.case]]="flag";
    if (context.case==="obscured") outcome.brim="uncertain";
    if (context.scene==="image_to_video") { outcome.logo="flag"; outcome.temporal="flag"; }
    return {features:outcome,notes:"Synthetic transport observation for evaluation-path verification."};
  }
  const sourceIds=(context.sources??[]).filter(row=>row.tool==="passport" || row.url!==null).map(row=>row.id);
  const cards=detail
    ? [["Give the details a turn","Look back","A closer look at Field Cap","Make the reverse angle the opening question."],
       ["A study in lines","Follow the line","See Field Cap from another angle","Follow the brim into the stitch line."]]
    : outfit ? [["A cap between moments","Out the door","A finishing touch for the way out","Show a path from familiar layers to the doorway."],
      ["The outfit afterthought","Finish the look","A fresh angle for Field Cap","Treat the cap as the final styling decision."]]
    : [["A cap enters the frame","Meet Field Cap","A closer look at the everyday","Reveal the silhouette before the supporting atmosphere."],
       ["A familiar shape, reconsidered","Take another look","Field Cap, from a different angle","Use an unexpected crop to invite a second look."]];
  const firstMethods=detail?["photo","image_to_video",context.assets?.cutout?"background":"photo_motion","support_clip"]:outfit
    ? ["photo","support_clip","photo_motion"] : ["photo",context.assets?.cutout?"background":"photo_motion","support_clip","photo_motion"];
  return {
    known:["Approved product references establish what can be shown.","Recorded creative reviews describe acceptance criteria."],
    interpretation:detail?"Viewers may use detail shots to resolve questions before engaging.":outfit
      ?"Styling context may help viewers imagine how they would use the cap.":"A silhouette-led reveal may make a first introduction easier to understand.",
    alternatives:["Any observed attention may come from the opening crop or edit pace."],conflicts:[],
    unknowns:["No measured conversion or profitable placement is established."],hypotheses:["Compare visual sequence while keeping the offer and spend fixed."],
    concepts:cards.map(([name,headline,caption,thesis],index)=>({name,headline,caption,thesis,evidence:index?sourceIds.slice(0,2):sourceIds,
      useCase:detail?"Detail comparison":outfit?"Everyday outfit styling":"First introduction",motivation:"See the cap clearly and imagine a use.",
      assumptions:["The audience and its response require testing."],message:headline,hook:thesis,claims:[],
      visualLanguage:"Deliberate transitions with the approved cap imagery and exact logo.",
      scenes:(index?["photo","photo_motion"]:firstMethods).map((method,i)=>({method,description:i===0?"Establish the exact product from the approved photograph.":"Develop the thesis with a new visual beat.",
        reference:i>0 && context.assets?.alternate && method==="photo_motion"?"alternate":"primary",
        prompt:method==="support_clip"?"Abstract movement of light on a neutral surface":thesis})),
      placement:"Portrait social feed",responseHypothesis:"Viewers may choose to continue watching after the opening.",
      experiment:"Compare three-second hold and reviewer effort in a matched test."})),
  };
}

export function fixtureProviders(override?:typeof fetch) {
  const transport:typeof fetch=override??(async (input,init)=>{
    const url=new URL(String(input));
    if (url.hostname==="en.wikipedia.org") {
      const query=url.searchParams.get("q")??"";
      const tool=query.slice(4).replace(" ","_");
      return Response.json({pages:[corpus[tool]??corpus.category]});
    }
    if (url.pathname==="/v1/responses") {
      const request=JSON.parse(String(init?.body));
      const content=request.input[0].content.at(-1).text as string;
      const context=JSON.parse(content.slice(content.indexOf("\n\n")+2));
      const value=fixtureResponse(request.text.format.name,context);
      return Response.json({status:"completed",model:request.model,usage:{input_tokens:100,output_tokens:150,total_tokens:250},
        output:[{content:[{type:"output_text",text:JSON.stringify(value)}]}]});
    }
    if (url.pathname==="/v1/images/generations") {
      const request=JSON.parse(String(init?.body));
      const seed=createHash("sha256").update(request.prompt).digest();
      const bytes=await sharp({create:{width:1024,height:1024,channels:3,background:{r:120+seed[0]%64,g:100+seed[1]%64,b:90+seed[2]%64}}}).png().toBuffer();
      return Response.json({usage:{images:1},data:[{b64_json:bytes.toString("base64")}]},{headers:{"x-request-id":"fixture-image-"+seed.toString("hex").slice(0,12)}});
    }
    if (url.pathname==="/v1/image_to_video") return Response.json({id:"fixture-"+createHash("sha256").update(String(init?.body)).digest("hex").slice(0,24)});
    if (url.pathname.startsWith("/v1/tasks/")) return Response.json({status:"SUCCEEDED",output:[`https://${fixtureHost}/clip.mp4`]});
    if (url.hostname===fixtureHost) return new Response(new Uint8Array(await fixtureSupportingClip()));
    throw Error("Unexpected fixture provider request.");
  });
  return providerSet({mode:"fixture",transport,openAIKey:"fixture",runwayKey:"fixture",
    textModel:"gpt-4.1-mini",imageModel:"gpt-image-2.6-flare",outputHosts:[fixtureHost]});
}

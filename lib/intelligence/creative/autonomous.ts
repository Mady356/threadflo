import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import sharp from "sharp";
import { prepareCustomerReply } from "../product-evidence";
import { evidenceBinding, latestBrand } from "./advertising";
import { brandSpec, CHECKS, evaluateFinish, plain, type Brand } from "./director";
import { compile, conceptSchema, planningSchema, reviewCopy, searches, visualDisposition, visualSchema,
  type Concept, type Method, type Source, type Synthesis, type Visual } from "./autonomous-plan";
import { expireUnfinishedCreativePayloads } from "./autonomous-storage";
import { approvePilotEstimate, estimatePilot, pilotDetails, pilotFinancialTotals } from "./pilot-authority";
import { pilotAssets, type ObjectFactory, type PilotAssets } from "./pilot-storage";
import { fixtureProviders, type Providers } from "./autonomous-providers";
import { creativeSchema as schema, hash, Operations } from "./autonomous-usage";
import { acceptedSupportingVideo, checkRenderedMark, renderExports, sampleCreativeFrames, still } from "./render";
import type { Recipe } from "./recipe";
import { artifactFor, CreativeError, projectFor, retain, transaction, type CreativeOwner, type Project } from "./store";

type Research = {objective:string;constraints:string;brand:Brand;brandVersion:string|null;synthesis:Synthesis;sources:Source[];planningGaps:string[];
  mode:string;reviewedLearning:string[];claimCatalogue:ReturnType<typeof prepareCustomerReply>["facts"]};
type Production = {concept:Concept;objective:string;brand:Brand;brandVersion:string|null;research:string;replace?:number;reason:string};
type Run<T = Record<string,unknown>> = {id:string;project:string;parent:string|null;revision:number|null;kind:"research"|"production";
  input:T;result:Research|null;evidence:string;status:string;created_at:Date;attempts:number};
type SceneRow = {position:number;method:Method;artifact:string;clip:string|null;inherited_from:string|null};
type Artifact = Awaited<ReturnType<typeof artifactFor>>;
type Authorize = (project:Project,verifyRevision?:boolean)=>Promise<void>;
export type ResearchSignals = {id:string;summary:string;limitation:string;observedAt?:string}[];
type Worker = {authorize:Authorize;signals?:(project:Project)=>Promise<ResearchSignals>;
  providers?:(project:Project,run:{id:string;lease:string;plan:Record<string,unknown>;evidence:string},authorize:()=>Promise<void>)=>Providers|Promise<Providers>;
  objects?:ObjectFactory};


const researchInstruction="Plan evidence retrieval for this advertising objective. Select only useful tools from the provided allowlist. Generic public sources can be used for hypotheses. Do not place merchant, product, customer or private information in a public search. Use generic category words and a specific question.";
const conceptInstruction="Synthesize useful evidence and propose two to four original, genuinely distinct advertising concepts for the objective. Reference exact source IDs. Distinguish direct evidence, conflicting evidence, alternative explanations and hypotheses. Visible ads do not establish profitability. Each concept needs two to four feasible scenes. Open on an original product photograph. Only approved assets may represent the product. Background and support prompts must omit products, brands, words and logos. Use original creative copy suitable for human review. Factual copy must be an exact reviewed claim included in claims. Never propose price, offer, or availability copy. Assess feedback only as this merchant's reviewed production preference.";
const visualInstruction="Compare the approved reference photo first with the remaining PNG or ordered video frames. Identify actual product changes versus framing, lighting, resizing or composited backgrounds. Review silhouette, brim, panels, seams, colour, texture, logo, closure and distinguishing details. Compare ordered frames for consistency. The contributing scene method may deliberately show only supporting footage. For features that should be visible but cannot be assessed, say uncertain. Return flags for mismatches, never verify commercial claims. Abstain if detail is insufficient.";
const paidMethods=["background","support_clip","image_to_video"] as const;

export async function autonomousDetails(db:Pool,project:Project) {
  const {rows}=await db.query(`select id,kind,status,stage,input,result,error,revision,created_at,parent from ${schema}.ad_runs
    where project=$1 order by created_at desc limit 20`,[project.id]);
  const {rows:usage}=await db.query(`select o.run,o.name,o.provider,o.model,o.status,o.external_id,o.usage,c.currency,
    c.reserved_minor,c.actual_minor,c.overrun from ${schema}.ad_operations o join ${schema}.ad_runs r on r.id=o.run
    left join ${schema}.charges c on c.request=o.id and c.business=$2 where r.project=$1 order by o.updated_at limit 240`,[project.id,project.business]);
  const [estimates,totals]=await Promise.all([pilotDetails(db,project),pilotFinancialTotals(db,project)]);
  return {runs:rows,usage,estimates,totals};
}

export async function changeAutonomous(db:Pool,owner:CreativeOwner,project:Project,input:Record<string,unknown>) {
  if (input.action==="expireAdPayloads") {
    if (!project.fixture) throw new CreativeError("Use the operator storage maintenance command for a pilot project.",403);
    return expireUnfinishedCreativePayloads(db,owner,project.id);
  }
  return transaction(db,async client=>{
    await projectFor(client,owner,project.id,true);
    if (input.action==="confirmPilotEstimate") return approvePilotEstimate(client,project,input);
    if (input.action==="revokeAdAsset") {
      if (input.reviewed!==true) throw new CreativeError("Confirm that this source is revoked.",409);
      const {rowCount}=await client.query(`update ${schema}.artifacts set lineage=lineage||jsonb_build_object('revokedAt',now())
        where project=$1 and id::text=$2 and task is null and kind in ('photo','logo','reference_clip','audio')`,[project.id,input.artifact]);
      if (!rowCount) throw new CreativeError("Approved source not found.",404);
      return;
    }
    if (input.action==="shareAdBrand") {
      if (input.reviewed!==true) throw new CreativeError("Confirm this brand guidance is approved for the branch.",409);
      const {examples:_examples,...brand}=brandSpec(input);
      await client.query(`insert into ${schema}.ad_shared_brand(business,branch,actor,brand) values($1,$2,$3,$4)`,[project.business,project.branch,owner.userId,{...brand,examples:""}]);
      return;
    }
    if (input.action==="cancelAdRun") {
      const cancelled=await client.query(`update ${schema}.ad_runs set status='cancelled',lease=null,lease_until=null where project=$1 and id::text=$2
        and status in ('queued','waiting','running') returning id`,[project.id,input.run]);
      if (cancelled.rowCount) await client.query(`update ${schema}.charges c set status='uncertain'
        from ${schema}.ad_operations o where c.request=o.id and c.business=$1 and o.run::text=$2 and c.status='submitting'`,[project.business,input.run]);
      return;
    }
    if (input.action==="researchAd" && input.unique===true && (await client.query(
      `select 1 from ${schema}.ad_runs where project=$1 and kind='research' and input=$2`,
      [project.id,{objective:plain(input.objective,300,true),constraints:plain(input.constraints,350)}])).rowCount) return;
    const active=(await client.query(`select 1 from ${schema}.ad_runs where project=$1 and status in ('queued','running','waiting')`,[project.id])).rowCount;
    if (active) throw new CreativeError("A research or production run is already active.",409);
    const evidence=evidenceBinding(project.evidence);
    if (input.action==="researchAd") {
      const plan={objective:plain(input.objective,300,true),constraints:plain(input.constraints,350)};
      if (!project.fixture) return estimatePilot(client,project,"research",plan,null);
      await client.query(`insert into ${schema}.ad_runs(project,kind,evidence,input) values($1,'research',$2,$3)`,
        [project.id,evidence,plan]);
      return;
    }
    if (input.action!=="selectAdConcept" && input.action!=="regenerateAdScene")
      throw new CreativeError("Unknown advertising run action.");
    const expected=input.action==="selectAdConcept"?"research":"production";
    const {rows:[parent]}=await client.query<Run<Production>>(`select * from ${schema}.ad_runs
      where project=$1 and id::text=$2 and kind=$3 and status='completed' and evidence=$4`,[project.id,input.run,expected,evidence]);
    if (!parent) throw new CreativeError("The reviewed advertising plan is unavailable.",409);
    let production:Production;
    if (expected==="research") {
      const plan=parent.result;
      const selected=plan?.synthesis.concepts.find(concept=>concept.id===input.concept);
      if (!plan || !selected || input.reviewed!==true ||
        input.headline!==selected.headline || input.caption!==selected.caption)
        throw new CreativeError("Review and confirm the exact headline, caption and selected concept.",409);
      reviewCopy(selected.headline,selected.caption,selected.claims,project.evidence);
      production={concept:selected,objective:plan.objective,brand:plan.brand,brandVersion:plan.brandVersion,
        research:parent.id,reason:plain(input.reason,350)};
    } else {
      const position=Number(input.scene);
      const method:Method|undefined = input.method==="photo"?"photo":input.method==="photo_motion"?"photo_motion":undefined;
      if (!Number.isInteger(position) || !parent.input.concept.scenes[position] || !method)
        throw new CreativeError("Select the scene and an approved photo-based replacement.");
      production={...parent.input,replace:position,reason:plain(input.reason,350,true),concept:{...parent.input.concept,
        scenes:parent.input.concept.scenes.map((scene,index)=>index===position?{...scene,method,reference:"primary",prompt:""}:scene)}};
    }
    if (!project.fixture) return estimatePilot(client,project,"production",production,parent.id);
    const {rows:[latest]}=await client.query(`select greatest(
       coalesce((select max(revision) from ${schema}.tasks where project=$1),0),
       coalesce((select max(revision) from ${schema}.ad_runs where project=$1),0)) revision`,[project.id]);
    const revision=latest.revision+1;
    if (revision>20) throw new CreativeError("Start a new project after 20 revisions.",409);
    await client.query(`insert into ${schema}.ad_runs(project,parent,kind,evidence,input,revision)
      values($1,$2,'production',$3,$4,$5)`,[project.id,parent.id,evidence,production,revision]);
  });
}

export async function assertAdSources(db:Pool|PoolClient,project:string) {
  const {rows:[scope]}=await db.query(`select count(*) filter(where a.kind='photo') photos,
    count(*) filter(where (a.lineage ? 'revokedAt') or (coalesce(p.bytes,a.bytes) is null and o.artifact is null)) unavailable
    from ${schema}.artifacts a left join ${schema}.artifact_payloads p on p.artifact=a.id
    left join ${schema}.ad_pilot_objects o on o.artifact=a.id and o.digest=a.sha256
    where a.project=$1 and a.task is null and a.kind in ('photo','logo','reference_clip','audio')`,[project]);
  if (!Number(scope.photos) || Number(scope.unavailable)) throw new CreativeError("An approved source has been revoked or is unavailable.",409);
}

async function assetsFor(db:Pool,project:Project,storage?:PilotAssets) {
  await assertAdSources(db,project.id);
  const {rows}=await db.query<{id:string;kind:string}>(`select id,kind from ${schema}.artifacts where project=$1 and task is null
    and kind in ('photo','logo','reference_clip','audio') order by (lineage->>'position')::int`,[project.id]);
  const assets=await Promise.all(rows.map(row=>storage?storage.read(row.id,true):artifactFor(db,project.id,row.id)));
  const photos=assets.filter(row=>row.kind==="photo");
  if (!photos.length) throw new CreativeError("Approved photos are unavailable.");
  return {assets,photos,logo:assets.find(asset=>asset.kind==="logo"),clip:assets.find(asset=>asset.kind==="reference_clip"),
    audio:assets.find(asset=>asset.kind==="audio")};
}

async function storeSnapshot(db:Pool,run:string,lease:string,result:unknown) {
  return db.query(`update ${schema}.ad_runs set status='completed',result=$3,lease=null,lease_until=null
    where id=$1 and lease=$2 and status='running' and lease_until>now()`,[run,lease,result]);
}

async function research(db:Pool,run:Run<{objective:string;constraints:string}>,project:Project,ops:Operations,
  providers:Providers,worker:Worker,storage?:PilotAssets) {
  const now=run.created_at.toISOString();
  const {photos,logo,clip}=await assetsFor(db,project,storage);
  const pixels=await sharp(photos[0].bytes).metadata();
  const owner={businessId:project.business,userId:project.actor,branch:project.branch};
  const {rows:[shared]}=await db.query<{id:string;brand:Brand}>(`select id,brand from ${schema}.ad_shared_brand
    where business=$1 and branch=$2 order by created_at desc,id desc limit 1`,[project.business,project.branch]);
  const privateBrand=await latestBrand(db,owner);
  // Private operational context stays on the originating actor's product and branch.
  const {rows:memory}=await db.query<{id:string;kind:string;payload:Record<string,unknown>;created_at:Date}>(`select id,kind,payload,created_at from ${schema}.ad_memory
    where business=$1 and actor=$2 and branch=$3 and product=$4 and kind in ('observation','feedback')
    and created_at<=$5 order by created_at desc,id desc limit 24`,[project.business,project.actor,project.branch,project.product,run.created_at]);
  const {rows:learning}=await db.query<{id:string;input:Production;result:{task:string;visual:{decision:string}};decision:string|null;note:string|null}>(`select r.id,r.input,r.result,f.decision,f.note
    from ${schema}.ad_runs r join ${schema}.projects p on p.id=r.project
    left join ${schema}.finished_reviews f on f.task::text=r.result->>'task'
    where p.business=$1 and p.actor=$2 and p.branch=$3 and p.product=$4 and r.evidence=$5
    and r.status='completed' and r.kind='production' and r.created_at<=$6
    order by r.created_at desc,r.id desc limit 10`,[project.business,project.actor,project.branch,project.product,run.evidence,run.created_at]);
  const source=(id:string,tool:string,summary:string,limitation:string,observedAt:string|null=null):Source=>({
    id,tool,question:run.input.objective,operation:"Authorised scoped retrieval",identity:tool,url:null,retrievedAt:now,observedAt,summary,limitation});
  const catalogue=prepareCustomerReply(project.evidence);
  const sources:Source[]=[source("passport","passport",catalogue.facts.map(f=>f.text).join(" ")||"Approved product imagery is attached to the project.",
    "Exact reviewed passport scope. Pricing, current stock and Shopify availability remain unverified.",project.evidence.retrievedAt),
    ...memory.map(item=>({
      ...source(item.id,typeof item.payload.kind==="string"?"merchant_"+item.payload.kind:item.kind,
        String(item.payload.summary??item.payload.note??item.kind).slice(0,300),
        "Actor-reviewed evidence in the current branch. Creative acceptance does not imply performance.",
        typeof item.payload.observedAt==="string"?item.payload.observedAt:item.created_at.toISOString()),
      identity:typeof item.payload.source==="string"?item.payload.source.slice(0,160):item.kind,
    })),
    ...learning.map(item=>source(item.id,"production_learning",
      `${item.input.concept.scenes.map(scene=>scene.method).join(", ")}. Evaluation: ${item.result?.visual?.decision??"unknown"}. Merchant review: ${item.decision??"pending"}. ${item.note??item.input.reason}`.slice(0,450),
      "Prior work for this actor and exact passport digest. No conversion attribution.")),
  ];
  const signals=await worker.signals?.(project)??[];
  for (const signal of signals) sources.push(source(signal.id,"canonical_report",signal.summary,signal.limitation,signal.observedAt??null));
  const assets={alternate:photos.length>1,cutout:pixels.hasAlpha===true,clip:Boolean(clip),logo:Boolean(logo)};
  const brand=(privateBrand?.payload as Brand|undefined)??shared?.brand??brandSpec({});
  const firstContext={...run.input,category:project.evidence.product.category,internal:sources,assets,feedback:learning.map(row=>row.decision)};
  const plan=searches(await ops.sync("plan","openai-responses",providers.textModel,firstContext,true,
    ()=>providers.structure<Parameters<typeof searches>[0]>("ad3_research",planningSchema,researchInstruction,firstContext)));
  for (const search of plan.searches) {
    const query={...search,query:boundPublicQuery(search.query)};
    const outcome=await ops.sync("public-"+search.tool+"-"+hash(query).slice(0,10),providers.researchId,"public-search-v1",query,false,async()=>{
      try { return {value:await providers.search(query,now)}; }
      catch { return {value:[] as Source[]}; }
    });
    if (!outcome.length) sources.push({...source("gap-"+hash(query).slice(0,12),search.tool,"No usable public source was returned.","Unresolved, unavailable or unsuitable public evidence."),
      question:search.question,operation:"Approved public tools for "+query.query});
    for (const entry of outcome) if (!sources.some(existing=>existing.id===entry.id)) sources.push(entry);
  }
  const context={...run.input,product:project.evidence.product.title,brand,assets,sources,planningGaps:plan.gaps,claims:catalogue.facts};
  const raw=await ops.sync("synthesis","openai-responses",providers.textModel,context,true,
    ()=>providers.structure<Parameters<typeof compile>[0]>("ad3_concepts",conceptSchema,conceptInstruction,context));
  return {...run.input,sources,planningGaps:plan.gaps,synthesis:compile(raw,sources,project.evidence,assets),brand,
    brandVersion:privateBrand?.id??shared?.id??null,mode:providers.mode,reviewedLearning:learning.filter(row=>row.decision).map(row=>row.id),
    claimCatalogue:catalogue.facts} satisfies Research;
}

// Never send model-derived names, arbitrary text, URLs, or identifiers to the public search provider.
const publicWords=new Set("cap baseball clothing hat headwear accessory category placement use case customer competitor season design style styling details creative advertising social fit outfit review".split(" "));
export function boundPublicQuery(inbound:string) {
  const words=inbound.toLowerCase().split(/ +/).filter(word=>publicWords.has(word));
  return [...new Set(words)].slice(0,8).join(" ") || "cap";
}

export async function assertRunLease(db:Pool|PoolClient,id:string,lease:string,lock=false) {
  const {rowCount}=await db.query(`select id from ${schema}.ad_runs where id=$1 and lease=$2 and status='running' and lease_until>now() ${lock?"for update":""}`,
    [id,lease]);
  if (!rowCount) throw new CreativeError("This advertising run no longer has its worker lease.",409);
}

function visionFile(asset:Buffer,name:string) {return {bytes:asset,mime:"image/png",name};}

async function production(db:Pool,run:Run<Production>,lease:string,project:Project,ops:Operations,providers:Providers,authorize:()=>Promise<void>,storage?:PilotAssets) {
  const {concept,brand}=run.input;
  const save=(db:PoolClient,task:string|null,file:Parameters<typeof retain>[3])=>storage
    ?storage.retain(db,task,file):retain(db,project.id,task,file);
  const read=(id:string)=>storage?storage.read(id):artifactFor(db,project.id,id);
  const {assets,photos,logo,clip:approvedClip,audio}=await assetsFor(db,project,storage);
  const base=(await db.query<{recipe:Recipe}>(`select recipe from ${schema}.tasks where project=$1 and kind='candidate' order by revision desc limit 1`,[project.id])).rows[0].recipe;
  reviewCopy(concept.headline,concept.caption,concept.claims,project.evidence);
  const recipe:Recipe={...base,title:concept.headline,caption:concept.caption,approvedClaims:concept.claims.map(claim=>claim.text).join(" "),
    production:{version:3,strategy:run.input.research,direction:"product",layout:"catalogue",method:"compose",brand,
      brandVersion:run.input.brandVersion,evidence:run.evidence,outline:concept.scenes.map(scene=>scene.description),requiredChecks:CHECKS}};
  const previous=run.input.replace===undefined?[]:(await db.query<SceneRow>(`select * from ${schema}.ad_scenes where run=$1 order by position`,[run.parent])).rows;
  const saved=(await db.query<SceneRow>(`select * from ${schema}.ad_scenes where run=$1 order by position`,[run.id])).rows;
  const lineage={planVersion:3,run:run.id,fixture:project.fixture,evidence:run.evidence,revision:run.revision,
    sources:assets.map(({id,sha256})=>({id,sha256}))};
  const scenes:{card:Buffer;clip?:Buffer;id:string;sha256:string;position:number;clipArtifact?:{id:string;sha256:string};motion:boolean}[]=[];
  for (const [position,scene] of concept.scenes.entries()) {
    await authorize();
    let retained=saved.find(row=>row.position===position);
    if (!retained && position!==run.input.replace && previous.length) {
      const origin=previous.find(row=>row.position===position);
      if (!origin || origin.method!==scene.method) throw new CreativeError("An approved scene version could not be inherited.");
      retained=await transaction(db,async client=>{
        await assertRunLease(client,run.id,lease,true);
        const {rows:[row]}=await client.query<SceneRow>(`insert into ${schema}.ad_scenes(run,position,method,artifact,clip,inherited_from)
          values($1,$2,$3,$4,$5,$6) returning *`,[run.id,position,scene.method,origin.artifact,origin.clip,run.parent]);
        return row;
      });
    }
    if (!retained) {
      const photo=photos[scene.reference==="alternate"?1:0];
      let backdrop:Buffer|undefined, media:Buffer|undefined, externalId:string|null=null;
      if (scene.method==="background") {
        const prompt="Abstract empty environment. No products, people, words or logos. "+scene.prompt;
        const encoded=await ops.sync("image-"+position,providers.image.id,providers.imageModel,{prompt},true,async(request)=>{
          const receipt=await providers.image.generate({id:request,prompt,model:providers.imageModel});
          return {value:receipt.bytes.toString("base64"),externalId:receipt.externalId,usage:receipt.usage,bytes:receipt.bytes};
        });
        backdrop=Buffer.from(encoded,"base64");
      }
      if (scene.method==="support_clip" || scene.method==="image_to_video") {
        const source=scene.method==="support_clip"
          ? await sharp({create:{width:320,height:180,channels:3,background:brand.colours.accent}}).png().toBuffer()
          : await sharp(photo.bytes).rotate().resize(768,768,{fit:"inside",withoutEnlargement:true}).png().toBuffer();
        const prompt=scene.method==="support_clip"?"Atmospheric supporting shot. No product, text, or logos. "+scene.prompt
          :"Preserve product geometry, detail and logo without modification. "+scene.prompt;
        const outcome=await ops.clip("clip-"+position,{prompt,digest:hash(source)},{image:source,prompt});
        if (!outcome) return null;
        ({bytes:media,externalId}=outcome);
        await acceptedSupportingVideo(media);
      }
      const card=await still(recipe,photo.bytes,logo?.bytes,project.fixture,backdrop);
      await authorize();
      retained=await transaction(db,async client=>{
        await assertRunLease(client,run.id,lease,true);
        await client.query(`select id from ${schema}.projects where id=$1 for update`,[project.id]);
        const image=await save(client,null,{kind:"candidate",mime:"image/png",bytes:card,lineage:{...lineage,position,method:scene.method}});
        const video=scene.method==="original_clip"?approvedClip?.id??null:media
          ? await save(client,null,{kind:"support_clip",mime:"video/mp4",bytes:media,lineage:{...lineage,position,method:scene.method,externalId}})
          : null;
        const {rows:[row]}=await client.query<SceneRow>(`insert into ${schema}.ad_scenes(run,position,method,artifact,clip)
          values($1,$2,$3,$4,$5) returning *`,[run.id,position,scene.method,image,video]);
        return row;
      });
    }
    const image=await read(retained.artifact);
    const clipArtifact=retained.clip?await read(retained.clip):undefined;
    scenes.push({card:image.bytes,clip:clipArtifact?.bytes,id:image.id,sha256:image.sha256,position,
      clipArtifact:clipArtifact&&{id:clipArtifact.id,sha256:clipArtifact.sha256},motion:scene.method==="photo_motion"});
  }
  const files=await renderExports(recipe,[],undefined,project.fixture,scenes[0].card,{sequence:scenes,audio:audio?.bytes});
  const mark=await checkRenderedMark(files[0].bytes,logo?.bytes);
  await db.query(`update ${schema}.ad_runs set stage='evaluating' where id=$1 and lease=$2 and status='running'`,[run.id,lease]);
  const frames=await sampleCreativeFrames(files[1].bytes,recipe.seconds,scenes.length,position=>
    concept.scenes[position].method==="image_to_video"?[0.08,0.3,0.62,0.92]:[0.18,0.75]);
  const reviews=[] as {position:number;result:Visual}[];
  for (const [position,sampled] of frames.entries()) {
    const scene=concept.scenes[position];
    const photo=photos[scene.reference==="alternate"?1:0];
    const reference=await sharp(photo.bytes).rotate().resize(768,768,{fit:"inside",withoutEnlargement:true}).png().toBuffer();
    const references=[visionFile(reference,"Approved reference"),...sampled.map((frame,index)=>visionFile(frame,"Video frame "+(index+1)))];
    if (position===0) references.push(visionFile(files[0].bytes,"Finished PNG"));
    const visualContext={scene:scene.method,frame:position,referenceHash:hash(reference),frameHashes:sampled.map(hash),
      still:position===0?hash(files[0].bytes):null};
    const result=await ops.sync("visual-"+position,"openai-responses",providers.textModel,visualContext,true,
      ()=>providers.structure<Visual>("ad3_visual",visualSchema,visualInstruction,visualContext,references));
    if (scene.method!=="support_clip") {
      for (const feature of ["silhouette","brim","colour"] as const)
        if (result.features[feature]==="not_visible") result.features[feature]="uncertain";
    }
    reviews.push({position,result});
  }
  const visual=visualDisposition(reviews.map(row=>row.result));
  const detail=evaluateFinish(brand,"",photos.length);
  const {rows:[usage]}=await db.query(`select count(*)::int operations, count(c.request)::int charged,
    count(*) filter(where c.request is not null and c.actual_minor is null)::int unresolved
    from ${schema}.ad_operations o left join ${schema}.charges c on c.request=o.id and c.business=$2 where o.run=$1`,[run.id,project.business]);
  await authorize();
  return transaction(db,async client=>{
    await assertRunLease(client,run.id,lease,true);
    await client.query(`select id from ${schema}.projects where id=$1 for update`,[project.id]);
    const {rows:[task]}=await client.query<{id:string}>(`insert into ${schema}.tasks(project,revision,kind,status,recipe,completed_at)
      values($1,$2,'export','completed',$3,now()) returning id`,[project.id,run.revision,recipe]);
    const results={...detail,visualModel:providers.textModel,referenceComparison:"Approved photography and representative ordered video frames.",visual,reviews,mark,sampledFrames:frames.flat().length,
      claims:concept.claims,hardFailures:[...detail.hardFailures,...(mark.status==="changed"?["The PNG mark differs from the approved artwork."]:[]),...(visual.decision==="reject"?["Resolve the flagged product changes in the affected scenes."]:[])]};
    await client.query(`insert into ${schema}.finished_evaluations(task,results) values($1,$2)`,[task.id,results]);
    const outputLineage={...lineage,task:task.id,renderer:"threadflo-compose-v3",sources:[
      ...lineage.sources,...scenes.flatMap(({id,sha256,clipArtifact})=>[{id,sha256},...(clipArtifact?[clipArtifact]:[])])]};
    for (const {technical,...file} of files) await save(client,task.id,{...file,lineage:{...outputLineage,technical}});
    const result={task:task.id,visual,reviews,scenes:scenes.map(({id,sha256,position})=>({id,sha256,position,method:concept.scenes[position].method,
      inherited:previous.some(row=>row.artifact===id)})),usage,model:providers.textModel,
      estimatedProviderOperations:concept.scenes.filter(scene=>(paidMethods as readonly string[]).includes(scene.method)).length+scenes.length};
    await client.query(`update ${schema}.ad_runs set status='completed',result=$2,lease=null,lease_until=null where id=$1`,[run.id,result]);
    await client.query(`update ${schema}.ad_operations set result=null where run=$1 and (name like 'image-%' or name like 'clip-%')`,[run.id]);
    return result;
  });
}

export async function workAutonomous(db:Pool,worker:Worker) {
  const lease=randomUUID();
  const run=await transaction(db,async client=>{
    await client.query(`update ${schema}.ad_runs set status='failed',error='Worker attempts exhausted.'
      where status in ('running','waiting') and coalesce(lease_until,runnable_at)<=now() and attempts>=40 returning id`).then(async result=>{
      if (result.rowCount) await client.query(`update ${schema}.charges c set status='uncertain' from ${schema}.ad_operations o
        where c.request=o.id and c.status='submitting' and o.run=any($1::uuid[])`,[result.rows.map(row=>row.id)]);
    });
    const {rows:[job]}=await client.query<Run>(`with next as (
      select id from ${schema}.ad_runs where ((status in ('queued','waiting') and runnable_at<=now())
        or (status='running' and lease_until<=now())) order by runnable_at,created_at for update skip locked limit 1)
      update ${schema}.ad_runs r set status='running',stage=case when r.kind='research' then 'researching' else 'generating' end,lease=$1,lease_until=now()+interval '5 minutes',attempts=attempts+1
      from next where r.id=next.id returning r.*`,[lease]);
    return job;
  });
  if (!run) return null;
  const renew=setInterval(()=>{ void db.query(`update ${schema}.ad_runs set lease_until=now()+interval '5 minutes'
    where id=$1 and lease=$2 and status='running' and lease_until>now()`,[run.id,lease]).catch(()=>{}); },30_000);
  try {
    const {rows:[project]}=await db.query<Project>(`select * from ${schema}.projects where id=$1`,[run.project]);
    const authorize=async()=>{await worker.authorize(project,true); await assertRunLease(db,run.id,lease); await assertAdSources(db,project.id);};
    await authorize();
    if (evidenceBinding(project.evidence)!==run.evidence) throw new CreativeError("Product evidence changed.",409);
    const providers=await worker.providers?.(project,{id:run.id,lease,plan:run.input,evidence:run.evidence},authorize)??(project.fixture?fixtureProviders():undefined);
    if (!providers || (project.fixture && providers.mode!=="fixture") || (!project.fixture && providers.mode!=="authorised"))
      throw new CreativeError("No provider configuration is authorised for this project.",403);
    if (!project.fixture && (!providers.reservationFence || !providers.storageBackend || !worker.objects))
      throw new CreativeError("The pilot requires a bound grant, monetary reservation and private asset storage.",403);
    const storage=!project.fixture && providers.storageBackend && worker.objects
      ?pilotAssets(db,project,providers.storageBackend,worker.objects,authorize):undefined;
    const ops=new Operations(db,run.id,project,providers,authorize);
    if (run.kind==="research") {
      const result=await research(db,run as Run<{objective:string;constraints:string}>,project,ops,providers,worker,storage);
      await authorize();
      await storeSnapshot(db,run.id,lease,result);
    } else if (!await production(db,run as unknown as Run<Production>,lease,project,ops,providers,authorize,storage)) {
      await db.query(`update ${schema}.ad_runs set status='waiting',stage='provider_wait',runnable_at=now()+$3::int*interval '1 second',lease=null,lease_until=null
        where id=$1 and lease=$2 and status='running'`,[run.id,lease,providers.mode==="fixture"?1:10]);
    }
  } catch (error) {
    if (["40001","40P01","08006","57P01"].includes((error as {code?:string})?.code??"")) {
      await db.query(`update ${schema}.ad_runs set status='waiting',stage='provider_wait',runnable_at=now()+interval '1 second',
        lease=null,lease_until=null where id=$1 and lease=$2 and status='running'`,[run.id,lease]);
      return run.id;
    }
    await db.query(`update ${schema}.ad_runs set status='failed' ,error=$3,lease=null,lease_until=null where id=$1 and lease=$2`,
      [run.id,lease,error instanceof CreativeError?error.message:"Advertising execution stopped. Inspect the provider and worker configuration."]);
    await db.query(`update ${schema}.charges c set status='uncertain' from ${schema}.ad_operations o
      join ${schema}.ad_runs r on r.id=o.run join ${schema}.projects p on p.id=r.project
      where r.id=$1 and r.status in ('failed','cancelled') and c.business=p.business and c.request=o.id and c.status='submitting'`,[run.id]);
    if (process.env.THREADFLO_CREATIVE_DIAGNOSTICS==="1") console.error("[advertising worker]",error instanceof CreativeError?error.message:(error as Error)?.name);
  } finally { clearInterval(renew); }
  return run.id;
}

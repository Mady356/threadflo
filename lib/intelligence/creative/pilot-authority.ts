import { createHash } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { evidenceBinding } from "./advertising";
import type { Concept } from "./autonomous-plan";
import { mediaEstimate, type Price } from "./media";
import { CreativeError, projectFor, transaction, type CreativeOwner, type Project } from "./store";

const schema="intelligence_creative";
type DB=Pool|PoolClient;
export type CredentialName="openai"|"runway"|"youtube";
export type PilotSettings = {
  textModel:string; imageModel:string; accounts:{openai:string;runway:string;youtube?:string};
  outputHosts:string[]; researchSources:("wikimedia"|"youtube")[]; allowanceVersion:string;
  processing:{productImages:boolean;reviewedEvidence:boolean;providerOutputs:boolean;rightsRecord:string};
  objectBackend:string; abandonedDays:number;
  shopify?:{account:string;variant:string;reviewRecord:string};
};
type Rate=Awaited<ReturnType<typeof mediaEstimate>>;
type Line={key:string;quantity:number;rate:Rate};
type Quote={currency:string;minimumMinor:number|null;maximumMinor:number;remainingMinor:number;allowanceVersion:string;
  lines:Line[];settings:PilotSettings;parameters:Record<string,unknown>;files:string;retries:number;
  external:{wikimedia:number;youtube:number};excludes:string[]};
export type Estimate={id:string;project:string;actor:string;kind:"research"|"production";parent:string|null;
  evidence:string;plan:Record<string,unknown>;quote:Quote;binding:string;approved_at:Date|null;run:string|null};
export type PilotLease={id:string;lease:string;plan:Record<string,unknown>;evidence:string};
type OperatorCheck=(operator:string,business:string,branch:string)=>Promise<void>;
const safeName=(value:unknown)=>typeof value==="string" && /^[a-zA-Z0-9_.:-]{1,100}$/.test(value);
const safeRecord=(value:unknown)=>typeof value==="string" && /^[a-zA-Z0-9_./: -]{1,180}$/.test(value);
const digest=(value:unknown):string=>createHash("sha256").update(JSON.stringify(value,(_key,part)=>
  part && typeof part==="object" && !Array.isArray(part)
    ? Object.fromEntries(Object.entries(part).sort(([a],[b])=>a.localeCompare(b))):part)).digest("hex");

function validSettings(input:PilotSettings):PilotSettings {
  if (!/^gpt-[a-z0-9.-]{1,64}$/i.test(input.textModel) || !/^gpt-image-[a-z0-9.-]{1,60}$/i.test(input.imageModel)
      || !input.accounts || !safeName(input.accounts.openai) || !safeName(input.accounts.runway) ||
      !input.processing?.productImages || !input.processing.reviewedEvidence || !input.processing.providerOutputs ||
      !safeRecord(input.processing.rightsRecord) || !safeName(input.allowanceVersion) || !safeName(input.objectBackend) ||
      !Number.isInteger(input.abandonedDays) || input.abandonedDays<1 || input.abandonedDays>3650 ||
      !Array.isArray(input.outputHosts) || !input.outputHosts.length || input.outputHosts.length>8 ||
      input.outputHosts.some(host=>!/^[-a-z0-9]+(?:\.[-a-z0-9]+)+$/.test(host)) ||
      !Array.isArray(input.researchSources) || input.researchSources.some(source=>!["wikimedia","youtube"].includes(source)) ||
      (input.shopify && (!safeName(input.shopify.account) || !/^gid:\/\/shopify\/ProductVariant\/\d{1,24}$/.test(input.shopify.variant) ||
        !safeRecord(input.shopify.reviewRecord))) ||
      (input.researchSources.includes("youtube") && (!input.accounts.youtube || !safeName(input.accounts.youtube))))
    throw new CreativeError("Complete the operator's account, rights, retention and provider configuration.",409);
  // Store explicit non-secret fields only.
  return {textModel:input.textModel,imageModel:input.imageModel,allowanceVersion:input.allowanceVersion,
    accounts:{openai:input.accounts.openai,runway:input.accounts.runway,...(input.accounts.youtube?{youtube:input.accounts.youtube}:{})},
    outputHosts:[...new Set(input.outputHosts)].sort(),researchSources:[...new Set(input.researchSources)].sort(),
    processing:{productImages:true,reviewedEvidence:true,providerOutputs:true,rightsRecord:input.processing.rightsRecord},
    objectBackend:input.objectBackend,abandonedDays:input.abandonedDays,
    ...(input.shopify?{shopify:{account:input.shopify.account,variant:input.shopify.variant,reviewRecord:input.shopify.reviewRecord}}:{})};
}

export async function configurePilot(db:Pool,project:Project,operator:string,input:PilotSettings,verify:OperatorCheck) {
  await verify(operator,project.business,project.branch);
  const settings=validSettings(input);
  if (project.fixture) throw new CreativeError("Register a separate pilot draft before configuring provider accounts.",409);
  await transaction(db,async client=>{
    await client.query(`select id from ${schema}.projects where id=$1 for update`,[project.id]);
    const active=await client.query(`select 1 from ${schema}.ad_runs where project=$1 and status in ('queued','running','waiting')`,[project.id]);
    if (active.rowCount) throw new CreativeError("Stop pending pilot work before changing its configuration.",409);
    await client.query(`insert into ${schema}.ad_pilot_profiles(project,operator,settings) values($1,$2,$3)
      on conflict(project) do update set operator=excluded.operator,settings=excluded.settings,configured_at=now()`,[project.id,operator,settings]);
  });
}

async function approvedSources(db:DB,project:Project) {
  const {rows}=await db.query(`select a.id,a.sha256,a.kind,a.lineage ? 'revokedAt' revoked,
    (coalesce(p.bytes,a.bytes) is not null or o.artifact is not null) available
    from ${schema}.artifacts a left join ${schema}.artifact_payloads p on p.artifact=a.id
    left join ${schema}.ad_pilot_objects o on o.artifact=a.id and o.digest=a.sha256
    where a.project=$1 and a.task is null and a.kind in ('photo','logo','reference_clip','audio') order by a.id`,[project.id]);
  if (!rows.some(r=>r.kind==="photo") || rows.some(r=>r.revoked || !r.available))
    throw new CreativeError("An approved source was revoked or is unavailable.",409);
  return digest(rows.map(({id,sha256,kind})=>({id,sha256,kind})));
}

async function currentSettings(db:DB,project:Project) {
  const {rows:[row]}=await db.query<{settings:PilotSettings}>(`select settings from ${schema}.ad_pilot_profiles where project=$1`,[project.id]);
  if (!row) throw new CreativeError("The operator must configure this pilot project before estimating spend.",409);
  return row.settings;
}

async function budgetState(db:DB,project:Project) {
  const {rows:[budget]}=await db.query<{currency:string;allowance_version:string;limit_minor:number;committed:string;blocked:boolean}>(`
    select b.currency,b.allowance_version,b.limit_minor,
      coalesce(sum(coalesce(c.actual_minor,c.reserved_minor)) filter(where c.status<>'failed' and c.allowance_version=b.allowance_version and c.currency=b.currency),0) committed,
      coalesce(bool_or(c.overrun or c.status='uncertain' or (c.status='submitting' and c.submitted_at<now()-interval '2 minutes' and c.external_id is null)),false) blocked
    from ${schema}.budgets b left join ${schema}.charges c on c.business=b.business where b.business=$1 group by b.business`,[project.business]);
  if (!budget) throw new CreativeError("The operator must configure a numeric business allowance.",409);
  return {...budget,remaining:Math.max(0,budget.limit_minor-Number(budget.committed))};
}

export async function estimatePilot(db:PoolClient,project:Project,kind:Estimate["kind"],plan:Record<string,unknown>,parent:string|null) {
  const settings=await currentSettings(db,project), budget=await budgetState(db,project);
  if (settings.allowanceVersion!==budget.allowance_version) throw new CreativeError("The spending allowance changed.",409);
  const {rows:[recipe]}=await db.query(`select recipe->>'preset' preset,recipe->>'seconds' seconds
    from ${schema}.tasks where project=$1 and kind='candidate' order by revision desc limit 1`,[project.id]);
  const scenes=(plan.concept as Concept|undefined)?.scenes??[];
  const newScenes=plan.replace===undefined?scenes:scenes.filter((_,i)=>i===plan.replace);
  const rates=[
    {key:"responses",quantity:kind==="research"?2:scenes.length,provider:"openai-responses",model:settings.textModel},
    {key:"images",quantity:newScenes.filter(s=>s.method==="background").length,provider:"openai-images",model:settings.imageModel},
    {key:"video",quantity:newScenes.filter(s=>["support_clip","image_to_video"].includes(s.method)).length,provider:"runway-gen4.5",model:"gen4.5"},
  ].filter(row=>row.quantity>0);
  const lines:Line[]=[];
  for (const {key,quantity,provider,model} of rates) lines.push({key,quantity,rate:await mediaEstimate(db,project.business,provider,model)});
  const maximumMinor=lines.reduce((sum,row)=>sum+row.quantity*row.rate.maximumMinor,0);
  if (!Number.isSafeInteger(maximumMinor) || maximumMinor<1) throw new CreativeError("An exact plan is required for a pilot estimate.",409);
  const lows=lines.map(row=>row.rate.price.expectedMinor);
  const minimumMinor=lows.every((value,index)=>Number.isInteger(value) && Number(value)>=0 && Number(value)<=lines[index].rate.maximumMinor)
    ? lines.reduce((sum,row,index)=>sum+row.quantity*Number(lows[index]),0):null;
  // Pricing snapshots, data scope, exact scene configuration and approved input bytes are bound together.
  const quote:Quote={currency:budget.currency,allowanceVersion:budget.allowance_version,minimumMinor,maximumMinor,remainingMinor:budget.remaining,
    lines,settings,parameters:{...recipe,responsesMaxOutputTokens:5000,imageSize:"1024x1024",imageQuality:"low",imageCount:1,
      videoRatio:"1280:720",videoSeconds:4,visualSamples:"scene positions and transitions v1"},
    files:await approvedSources(db,project),retries:0,external:{wikimedia:kind==="research"&&settings.researchSources.includes("wikimedia")?4:0,
      youtube:kind==="research"&&settings.researchSources.includes("youtube")?4:0},excludes:["rendering","storage","egress","campaign spend"]};
  const evidence=evidenceBinding(project.evidence), binding=digest({project:project.id,business:project.business,branch:project.branch,
    product:project.product,actor:project.actor,evidence,kind,parent,plan,quote});
  const {rows:[estimate]}=await db.query<Estimate>(`insert into ${schema}.ad_pilot_estimates(project,actor,kind,parent,evidence,plan,quote,binding)
    values($1,$2,$3,$4,$5,$6,$7,$8) returning *`,[project.id,project.actor,kind,parent,evidence,plan,quote,binding]);
  return estimate;
}

async function verifyEstimate(db:DB,project:Project,estimate:Estimate) {
  const quote=estimate.quote;
  const settings=await currentSettings(db,project);
  const current=digest({project:project.id,business:project.business,branch:project.branch,product:project.product,
    actor:project.actor,evidence:evidenceBinding(project.evidence),kind:estimate.kind,parent:estimate.parent,plan:estimate.plan,quote});
  const {rows:[recipe]}=await db.query(`select recipe->>'preset' preset,recipe->>'seconds' seconds from ${schema}.tasks
    where project=$1 and kind='candidate' order by revision desc limit 1`,[project.id]);
  if (estimate.binding!==current || digest(settings)!==digest(quote.settings) || quote.files!==await approvedSources(db,project) ||
      recipe?.preset!==quote.parameters.preset || recipe?.seconds!==quote.parameters.seconds)
    throw new CreativeError("The approved plan, source assets or configuration changed. Request a new estimate.",409);
  for (const {rate} of quote.lines) {
    const active=await mediaEstimate(db,project.business,rate.price.provider,rate.price.model);
    const age=Date.now()-Date.parse(active.price.date);
    if (digest(active)!==digest(rate) || !Number.isFinite(age) || age<0 || age>30*86_400_000)
      throw new CreativeError("The approved rate changed or expired. Request a new estimate.",409);
  }
  const budget=await budgetState(db,project);
  if (budget.currency!==quote.currency || budget.allowance_version!==quote.allowanceVersion)
    throw new CreativeError("The approved allowance changed.",409);
  return budget;
}

export async function approvePilotEstimate(db:PoolClient,project:Project,input:Record<string,unknown>) {
  const {rows:[estimate]}=await db.query<Estimate>(`select * from ${schema}.ad_pilot_estimates where id::text=$1 and project=$2 and actor=$3 for update`,
    [input.estimate,project.id,project.actor]);
  if (!estimate || input.binding!==estimate.binding || input.maximumMinor!==estimate.quote.maximumMinor || input.confirmed!==true)
    throw new CreativeError("Confirm the exact plan and maximum charge shown in the estimate.",409);
  const budget=await verifyEstimate(db,project,estimate);
  if (budget.blocked || budget.remaining<estimate.quote.maximumMinor)
    throw new CreativeError("Reconcile outstanding charges or restore the approved allowance before continuing.",409);
  await db.query(`update ${schema}.ad_pilot_estimates set approved_at=coalesce(approved_at,now()) where id=$1`,[estimate.id]);
}

export async function activatePilot(db:Pool,owner:CreativeOwner,id:string,operator:string,expiry:string,verify:OperatorCheck) {
  return transaction(db,async client=>{
    const {rows:[known]}=await client.query<Estimate>(`select * from ${schema}.ad_pilot_estimates where id::text=$1`,[id]);
    if (!known) throw new CreativeError("Pilot estimate unavailable.",404);
    const project=await projectFor(client,owner,known.project,true);
    await verify(operator,project.business,project.branch);
    const {rows:[estimate]}=await client.query<Estimate>(`select * from ${schema}.ad_pilot_estimates where id=$1 for update`,[id]);
    const until=Date.parse(expiry);
    if (project.fixture || !estimate.approved_at || estimate.run || !Number.isFinite(until) || until<=Date.now() || until>Date.now()+24*3_600_000)
      throw new CreativeError("Activate a separately approved estimate with an expiry within 24 hours.",409);
    const budget=await verifyEstimate(client,project,estimate);
    if (budget.blocked || budget.remaining<estimate.quote.maximumMinor) throw new CreativeError("Allowance is no longer available.",409);
    if ((await client.query(`select 1 from ${schema}.ad_runs where project=$1 and status in ('queued','running','waiting')`,[project.id])).rowCount)
      throw new CreativeError("A pilot run is already active.",409);
    const {rows:[latest]}=await client.query(`select greatest(
      coalesce((select max(revision) from ${schema}.tasks where project=$1),0),
      coalesce((select max(revision) from ${schema}.ad_runs where project=$1),0)) revision`,[project.id]);
    const revision=estimate.kind==="research"?null:Number(latest.revision)+1;
    if (revision!==null && revision>20) throw new CreativeError("Start a new project after 20 revisions.",409);
    const {rows:[run]}=await client.query<{id:string}>(`insert into ${schema}.ad_runs(project,parent,kind,evidence,input,revision)
      values($1,$2,$3,$4,$5,$6) returning id`,[project.id,estimate.parent,estimate.kind,estimate.evidence,estimate.plan,revision]);
    await client.query(`insert into ${schema}.ad_pilot_grants(estimate,operator,binding,expires_at) values($1,$2,$3,$4)`,
      [estimate.id,operator,estimate.binding,expiry]);
    await client.query(`update ${schema}.ad_pilot_estimates set run=$2 where id=$1`,[estimate.id,run.id]);
    return run.id;
  });
}

export async function revokePilot(db:Pool,estimate:string,operator:string,verify:OperatorCheck) {
  return transaction(db,async client=>{
    const {rows:[project]}=await client.query<Project>(`select p.* from ${schema}.projects p join ${schema}.ad_pilot_estimates e on e.project=p.id
      where e.id::text=$1 for update of p`,[estimate]);
    if (!project) throw new CreativeError("Pilot estimate unavailable.",404);
    await verify(operator,project.business,project.branch);
    const {rowCount}=await client.query(`update ${schema}.ad_pilot_grants set revoked_at=coalesce(revoked_at,now()) where estimate::text=$1`,[estimate]);
    if (!rowCount) throw new CreativeError("Pilot grant unavailable.",404);
    await client.query(`update ${schema}.ad_runs r set status='cancelled',lease=null,lease_until=null
      from ${schema}.ad_pilot_estimates e where e.id::text=$1 and r.id=e.run and r.status in ('queued','running','waiting')`,[estimate]);
    await client.query(`update ${schema}.charges c set status='uncertain' from ${schema}.ad_operations o,${schema}.ad_pilot_estimates e
      where e.id::text=$1 and e.run=o.run and o.id=c.request and c.business=$2 and c.status='submitting'`,[estimate,project.business]);
  });
}

export async function pilotGrant(db:DB,project:Project,run:PilotLease,lock=false) {
  if (lock) await db.query(`select id from ${schema}.projects where id=$1 for share`,[project.id]);
  const {rows:[row]}=await db.query<Estimate & {operator:string}>(`select e.*,g.operator from ${schema}.ad_pilot_estimates e
    join ${schema}.ad_pilot_grants g on e.id=g.estimate join ${schema}.ad_runs r on r.id=e.run
    where r.id=$1 and r.project=$2 and r.lease=$3 and r.lease_until>clock_timestamp() and r.status='running'
    and e.approved_at is not null and g.revoked_at is null and g.expires_at>clock_timestamp() and g.binding=e.binding
    and r.input=e.plan and r.evidence=e.evidence ${lock?"for share of g,r":""}`,[run.id,project.id,run.lease]);
  if (!row || row.evidence!==run.evidence || digest(row.plan)!==digest(run.plan))
    throw new CreativeError("Provider grant is unavailable, expired, revoked or no longer matches the approved plan.",403);
  await verifyEstimate(db,project,row);
  return row;
}

export async function pilotDetails(db:Pool,project:Project) {
  if (project.fixture) return [];
  const budget=await budgetState(db,project).catch(error=>{
    if (error instanceof CreativeError) return null;
    throw error;
  });
  const {rows}=await db.query(`select e.id,e.kind,e.binding,e.approved_at,e.run,e.quote-'settings'-'files' quote,
    g.revoked_at,g.expires_at,r.status,f.decision,
    coalesce(sum(c.reserved_minor) filter(where c.status<>'failed' and c.actual_minor is null),0)::int reserved,
    coalesce(sum(c.actual_minor),0)::int reported, count(c.request) filter(where c.status<>'failed' and c.actual_minor is null)::int unresolved,
    count(c.request) filter(where c.overrun or c.status='uncertain')::int discrepancies
    from ${schema}.ad_pilot_estimates e left join ${schema}.ad_pilot_grants g on g.estimate=e.id
    left join ${schema}.ad_runs r on r.id=e.run left join ${schema}.ad_operations o on r.id=o.run
    left join ${schema}.charges c on c.request=o.id and c.business=$2
    left join ${schema}.finished_reviews f on f.task::text=r.result->>'task'
    where e.project=$1 group by e.id,g.estimate,r.id,f.decision order by e.created_at desc limit 10`,[project.id,project.business]);
  return rows.map(row=>({...row,remaining:budget?.remaining??null,blocked:budget?.blocked??true}));
}


export async function pilotFinancialTotals(db:Pool,project:Project) {
  if (project.fixture) return [];
  const {rows}=await db.query(`with runs as (
    select r.id,r.status,f.decision from ${schema}.ad_runs r left join ${schema}.finished_reviews f on f.task::text=r.result->>'task'
    where r.project=$1
  )
  select c.currency,coalesce(sum(c.actual_minor),0)::int reported,
    coalesce(sum(c.actual_minor) filter(where r.decision='rejected' or r.status in ('cancelled','failed')),0)::int rejected,
    count(*) filter(where c.actual_minor is null)::int unresolved,
    count(distinct r.id) filter(where r.decision='approved')::int approved
  from runs r join ${schema}.ad_operations o on r.id=o.run
  join ${schema}.charges c on c.request=o.id and c.business=$2 and c.status<>'failed' group by c.currency`,[project.id,project.business]);
  return rows;
}


export async function configurePilotAllowance(db:Pool,project:Project,operator:string,
  input:{currency:string;limitMinor:number;allowanceVersion:string;prices:Price[]},verify:OperatorCheck) {
  await verify(operator,project.business,project.branch);
  const {currency,limitMinor,allowanceVersion,prices}=input;
  if (project.fixture || !/^[A-Z]{3}$/.test(currency) || !Number.isSafeInteger(limitMinor)||limitMinor<1||limitMinor>2_147_483_647 ||
      !safeName(allowanceVersion) || !Array.isArray(prices)||!prices.length||prices.length>12)
    throw new CreativeError("Provide a versioned currency, numeric maximum and provider tariffs.",409);
  const rates=prices.map(rate=>{
    const age=Date.now()-Date.parse(rate.date);
    if (!["openai-responses","openai-images","runway-gen4.5"].includes(rate.provider) || !safeName(rate.model) ||
        !safeName(rate.version) || !safeRecord(rate.source) || !/^\d{4}-\d{2}-\d{2}$/.test(rate.date) ||
        !Number.isFinite(age)||age<0||age>30*86_400_000 || !Number.isSafeInteger(rate.maxMinor)||rate.maxMinor<1||rate.maxMinor>limitMinor ||
        (rate.expectedMinor!==undefined && (!Number.isInteger(rate.expectedMinor)||rate.expectedMinor<0||rate.expectedMinor>rate.maxMinor)))
      throw new CreativeError("A provider tariff is invalid, stale or outside the approved currency limit.",409);
    return {provider:rate.provider,model:rate.model,version:rate.version,source:rate.source,date:rate.date,maxMinor:rate.maxMinor,
      ...(rate.expectedMinor!==undefined?{expectedMinor:rate.expectedMinor}:{})};
  });
  if (new Set(rates.map(rate=>rate.provider+":"+rate.model)).size!==rates.length)
    throw new CreativeError("Provide one current tariff per provider and model.",409);
  await transaction(db,async client=>{
    const {rows:[prior]}=await client.query(`select * from ${schema}.budgets where business=$1 for update`,[project.business]);
    if (prior && prior.allowance_version===allowanceVersion) {
      if (prior.currency!==currency || prior.limit_minor!==limitMinor || digest(prior.prices)!==digest(rates))
        throw new CreativeError("Use a new allowance version when changing a business spending limit or tariffs.",409);
      return;
    }
    await client.query(`insert into ${schema}.budgets(business,currency,limit_minor,allowance_version,price,prices)
      values($1,$2,$3,$4,$5,$6) on conflict (business) do update
      set currency=excluded.currency,limit_minor=excluded.limit_minor,allowance_version=excluded.allowance_version,price=excluded.price,prices=excluded.prices`,
      [project.business,currency,limitMinor,allowanceVersion,rates[0],JSON.stringify(rates)]);
  });
}

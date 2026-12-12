/** Scoped, durable read-only investigations. Recommendations never publish or mutate merchant stock. */
import { createHash, randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { AuthError } from "./auth";
import { uuid } from "./intelligence-workspace";
import { storefrontDatabase, investigateStorefront } from "./storefront";
import type { ProductEvidenceBundle } from "@/lib/intelligence/storefront/types";
import type { OperationalActor } from "./operational/authz";
import { knowledgeFingerprint, normalizeInvestigationBudget, runGeneralInvestigation, validatedStorefrontURL } from "./storefront-general-inspector";
import type { GeneralInvestigation, StorefrontTarget, InvestigationBudget, InvestigationMode, Approach, EvidenceRecord, Finding } from "@/lib/intelligence/storefront-v2/types";

type Progress = { message: string; phase?: string; pages?: number; interactions?: number };
export type GeneralRunInput = { targetId: string; objective: string; mode: InvestigationMode; viewport: "mobile" | "desktop"; approach: Approach; budget: InvestigationBudget; previousRunId?: string; startPath?: string };
type Row = { id: string; business_id: string; entity_id: string; target_id: string; revision: number; execution_id: string | null; status: string;
  input: GeneralRunInput; target_revision: number; target_snapshot: StorefrontTarget; result: GeneralInvestigation | null; progress: Progress;
  source_fingerprint: string | null; decisions: Record<string, { decision: string; reason: string; recordedAt: string }>; preview_id: string | null; created_at: string; updated_at: string };
type TargetRow = { id: string; revision: number; target: StorefrontTarget; internal_evidence: EvidenceRecord[] };
export type GeneralRunner = typeof runGeneralInvestigation;
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const factFingerprint=(facts:EvidenceRecord[])=>digest(facts.map(({id,url,field,value,unit,variantLabel,validUntil,verified,productId,variantId,kind,pageVersion,observedAt,recordedAt,text})=>({id,url,field,value,unit,variantLabel,validUntil,verified,productId,variantId,kind,pageVersion,observedAt,recordedAt,text})).sort((a,b)=>a.id.localeCompare(b.id)));
const sourceFingerprint=(result:GeneralInvestigation,facts:EvidenceRecord[])=>digest({
  html:knowledgeFingerprint(result),facts:factFingerprint(facts),
  pages:result.knowledge.pages.map(page=>({url:page.url,text:page.text,controls:page.controls.map(({role,name,type,options,value,disabled,checked})=>({role,name,type,options,value,disabled,checked})),issues:page.viewportIssues})).sort((a,b)=>a.url.localeCompare(b.url)),
  products:result.knowledge.products.map(product=>({url:product.url,name:product.name,category:product.category,description:product.description,attributes:product.attributes,variants:product.variants.map(variant=>({label:variant.label,options:variant.options,price:variant.price?{amount:variant.price.amountMinor,currency:variant.price.currency}:null,availability:variant.availability,attributes:variant.attributes,measurements:variant.measurements?.map(({kind,min,max,unit})=>({kind,min,max,unit}))})).sort((a,b)=>JSON.stringify(a.options).localeCompare(JSON.stringify(b.options)))})).sort((a,b)=>a.url.localeCompare(b.url)),
  policies:result.knowledge.policies.map(({url,kind,text})=>({url,kind,text})).sort((a,b)=>a.url.localeCompare(b.url)),
  outcome:result.evaluation.outcome,checks:result.evaluation.candidates.map(candidate=>({product:candidate.productId,variant:candidate.variantId,qualifies:candidate.qualifies,checks:candidate.checks.map(({requirementId,status})=>({requirementId,status}))})).sort((a,b)=>(a.product+a.variant).localeCompare(b.product+b.variant)),
});
const grantFingerprint=(target:StorefrontTarget)=>digest({origin:target.origin,paths:target.allowedPathPrefixes,kind:target.kind,approval:target.approval,robotsPolicy:target.robotsPolicy});
const localHeadFitRequirement=(requirement:GeneralInvestigation["objective"]["requirements"][number])=>requirement.key==="head_circumference"&&requirement.unit==="cm"&&typeof requirement.value==="number"&&(requirement.kind==="fit"||requirement.kind==="information"&&Number.isFinite(requirement.value)&&requirement.operator==="contains");
function previewAvailable(result:GeneralInvestigation,finding:Finding,facts:EvidenceRecord[]) {
 if(result.status!=="completed"||finding.category!=="missing_product_information"||finding.classification!=="missing_product_fact"||finding.feasibility!=="supported_local_preview"||!result.objective.requirements.some(localHeadFitRequirement))return false;
 return result.knowledge.products.some(product=>{
  if(!finding.productIds.includes(product.id))return false;
  return product.variants.some(variant=>{
   if(!finding.variantIds.includes(variant.id))return false;
   const labels=[variant.label,...Object.values(variant.options)].map(value=>value.trim().toLowerCase());
   const records=facts.filter(source=>source.kind==="internal_record"&&source.verified&&source.url===product.url&&(!source.productId||source.productId===product.id)&&(!source.variantId||source.variantId===variant.id)&&source.variantLabel&&labels.includes(source.variantLabel.trim().toLowerCase())&&Date.parse(source.validUntil||"")>Date.now());
   const measurement=records.find(source=>finding.internalEvidenceIds.includes(source.id)&&["headCircumference","head_circumference"].includes(source.field||"")&&source.unit==="cm");
   const range=measurement?.value as {min?:unknown;max?:unknown}|undefined;
   return typeof range?.min==="number"&&typeof range.max==="number"&&range.min>0&&range.max<=99&&range.min<=range.max&&records.some(source=>source.field==="currency"&&source.value==="INR")&&["priceMinor","available_to_sell","reserved"].every(field=>records.some(source=>source.field===field&&typeof source.value==="number"&&Number.isSafeInteger(source.value)&&source.value>=0));
  });
 });
}

async function tx<T>(db: Pool, work: (client: PoolClient) => Promise<T>) { const client = await db.connect(); try { await client.query("begin"); const value = await work(client); await client.query("commit"); return value; } catch (error) { await client.query("rollback"); throw error; } finally { client.release(); } }
async function event(client: PoolClient, row: Row, actor: string, name: string) {
  await client.query("insert into storefront_fixture.general_events(run_id,revision,event,actor,snapshot) values($1,$2,$3,$4,$5)", [row.id,row.revision,name,actor,JSON.stringify({status:row.status,progress:row.progress,result:row.result,decisions:row.decisions,previewId:row.preview_id})]);
}
async function runRow(db: Pool | PoolClient, actor: OperationalActor, entity: string, id: string, lock = false) {
  const { rows: [row] } = await db.query<Row>(`select * from storefront_fixture.general_runs where business_id=$1 and entity_id=$2 and id=$3${lock ? " for update" : ""}`, [actor.businessId,entity,uuid(id)]);
  if (!row) throw new AuthError("This investigation is unavailable in this store.",404); return row;
}
async function targetRow(db: Pool | PoolClient, actor: OperationalActor, entity: string, id: string, lock = false) {
  const { rows: [row] } = await db.query<TargetRow>(`select id,revision,target,internal_evidence from storefront_fixture.general_targets where business_id=$1 and entity_id=$2 and id=$3${lock ? " for share" : ""}`,[actor.businessId,entity,id]);
  if (!row || row.target.approval.allowedBusinessId !== actor.businessId || (!Number.isFinite(Date.parse(row.target.approval.expiresAt)) || Date.parse(row.target.approval.expiresAt) <= Date.now())) throw new AuthError("This storefront does not have current inspection approval for your business.",403);
  return row;
}
async function priorReceipt(client: PoolClient, actor: OperationalActor, entity: string, requestId: string, hash: string) {
  await client.query("select pg_advisory_xact_lock(hashtextextended($1,0))",[`storefront-general:${actor.businessId}:${entity}:${uuid(requestId)}`]);
  const { rows: [prior] } = await client.query<{request_hash:string;run_id:string}>("select request_hash,run_id from storefront_fixture.general_receipts where business_id=$1 and entity_id=$2 and request_id=$3",[actor.businessId,entity,requestId]);
  if (prior && prior.request_hash !== hash) throw new AuthError("This request identifier belongs to a different action.",409); return prior;
}
async function saveReceipt(client: PoolClient, actor: OperationalActor, entity: string, requestId: string, hash: string, id: string) { await client.query("insert into storefront_fixture.general_receipts(business_id,entity_id,request_id,request_hash,run_id) values($1,$2,$3,$4,$5)",[actor.businessId,entity,requestId,hash,id]); }
function inputOf(value: Record<string, unknown>): GeneralRunInput {
  if (typeof value.targetId !== "string" || !/^[a-z0-9-]{1,80}$/i.test(value.targetId)) throw new AuthError("Choose an approved storefront.",400);
  const objective = typeof value.objective === "string" ? value.objective.trim() : "";
  const mode = value.mode ?? "directed", viewport = value.viewport ?? "mobile", approach = value.approach ?? "deterministic";
  if (typeof mode!=="string"||typeof viewport!=="string"||typeof approach!=="string"||!["directed","review"].includes(mode) || !["mobile","desktop"].includes(viewport) || !["deterministic","model_assisted","hybrid"].includes(approach) || objective.length > 1600 || (mode === "directed" && !objective)) throw new AuthError("Choose a review or describe a shopping task in 1–1600 characters.",400);
  if(value.startPath!==undefined&&(typeof value.startPath!=="string"||value.startPath.length>1000))throw new AuthError("Choose a storefront page using a path of at most 1000 characters.",400);
  // A provider implementation is not spending permission. No connection is selected by environment-key discovery.
  if (approach !== "deterministic") throw new AuthError("No approved model connection or Storefront spending allocation is configured. Use deterministic investigation; model replay comparisons are reported separately.",409);
  if(value.budget!==undefined&&(!value.budget||typeof value.budget!=="object"||Array.isArray(value.budget)))throw new AuthError("Investigation limits must be a structured object.",400);
  let budget: InvestigationBudget;
  try { budget = normalizeInvestigationBudget((value.budget ?? {}) as Partial<InvestigationBudget>); } catch { throw new AuthError("Choose valid page, interaction, runtime and model limits.",400); }
  if (budget.maxModelCalls || budget.maxModelTokens) throw new AuthError("Model usage must be zero until a connection and spending allocation are approved.",400);
  return {targetId:value.targetId,objective,mode:mode as InvestigationMode,viewport:viewport as "mobile"|"desktop",approach:approach as Approach,budget,previousRunId:value.previousRunId ? uuid(value.previousRunId) : undefined,startPath:typeof value.startPath==="string"?value.startPath.trim().slice(0,1000):undefined};
}
export async function generalChoices(actor: OperationalActor, entity: string) {
  const db = await storefrontDatabase(actor,entity);
  const [targets,runs] = await Promise.all([
    db.query("select id,revision,target from storefront_fixture.general_targets where business_id=$1 and entity_id=$2 order by id",[actor.businessId,entity]),
    db.query("select id,target_id as \"targetId\",input->>'objective' as objective,input->>'mode' as mode,status,revision,created_at as \"createdAt\",updated_at as \"updatedAt\" from storefront_fixture.general_runs where business_id=$1 and entity_id=$2 order by created_at desc limit 60",[actor.businessId,entity]),
  ]);
  return {targets:targets.rows.map(row=>({id:row.id,name:row.target.name,startUrl:row.target.startUrl,kind:row.target.kind,revision:row.revision})),runs:runs.rows,modelAvailable:false};
}
export async function generalDetail(actor: OperationalActor, entity: string, id: string) {
  const db = await storefrontDatabase(actor,entity), row = await runRow(db,actor,entity,id);
  const [target,history] = await Promise.all([targetRow(db,actor,entity,row.target_id),db.query("select revision,event,recorded_at as \"recordedAt\" from storefront_fixture.general_events where run_id=$1 order by revision",[id])]);
  return {id:row.id,entity,targetId:row.target_id,revision:row.revision,status:row.status,input:row.input,progress:row.progress,result:row.result,decisions:row.decisions,previewId:row.preview_id,previewableFindingIds:row.result?.findings.filter(finding=>previewAvailable(row.result!,finding,target.internal_evidence)).map(finding=>finding.id)||[],createdAt:row.created_at,updatedAt:row.updated_at,history:history.rows,
    stale:row.status === "stale" || target.revision !== row.target_revision || grantFingerprint(target.target)!==grantFingerprint(row.target_snapshot) || (Boolean(row.result)&&factFingerprint(target.internal_evidence)!==factFingerprint(row.result!.knowledge.evidence.filter(source=>source.kind==="internal_record"))) || (Boolean(row.result) && Date.parse(row.result!.completedAt) + 3_600_000 < Date.now())};
}
export async function generalByRequest(actor: OperationalActor, entity: string, requestId: string) {
  const db=await storefrontDatabase(actor,entity);const {rows:[receipt]}=await db.query("select run_id from storefront_fixture.general_receipts where business_id=$1 and entity_id=$2 and request_id=$3",[actor.businessId,entity,uuid(requestId)]);
  return receipt ? generalDetail(actor,entity,receipt.run_id) : null;
}
async function execute(actor: OperationalActor, entity: string, row: Row, runner: GeneralRunner, db:Pool) {
  const execution=row.execution_id;
  try {
    await storefrontDatabase(actor,entity);
    const target=await targetRow(db,actor,entity,row.target_id);
    if(target.revision!==row.target_revision||grantFingerprint(target.target)!==grantFingerprint(row.target_snapshot))throw new AuthError("The storefront approval changed before browsing started. Run a current investigation.",409);
    const result=await runner({target:row.target_snapshot,mode:row.input.mode,objectiveText:row.input.objective,viewport:row.input.viewport,approach:row.input.approach,budget:row.input.budget,internalEvidence:target.internal_evidence,
      onProgress:async progress=>{await tx(db,async client=>{const current=await runRow(client,actor,entity,row.id,true);if(current.execution_id!==execution||current.status!=="investigating")throw new AuthError("Another execution or review now owns this investigation.",409);
        const {rows:[updated]}=await client.query<Row>("update storefront_fixture.general_runs set progress=$1,revision=revision+1,updated_at=now() where id=$2 returning *",[JSON.stringify(progress),row.id]);await event(client,updated,actor.userId,"inspection_progress");});}});
    await storefrontDatabase(actor,entity);
    await tx(db,async client=>{const current=await runRow(client,actor,entity,row.id,true),fresh=await targetRow(client,actor,entity,row.target_id,true);if(current.execution_id!==execution||fresh.revision!==row.target_revision||factFingerprint(fresh.internal_evidence)!==factFingerprint(target.internal_evidence)||grantFingerprint(fresh.target)!==grantFingerprint(row.target_snapshot))throw new AuthError("The investigation or storefront approval changed. Run a current investigation.",409);
      const {rows:[updated]}=await client.query<Row>("update storefront_fixture.general_runs set result=$1,source_fingerprint=$2,status=$3,execution_id=null,progress=$4,revision=revision+1,updated_at=now() where id=$5 returning *",[JSON.stringify(result),sourceFingerprint(result,target.internal_evidence),result.status==="failed"?"failed":"completed",JSON.stringify({message:result.evaluation.summary,phase:"completed",pages:result.usage.pages,interactions:result.usage.interactions}),row.id]);await event(client,updated,actor.userId,"inspection_completed");});
  } catch(error) {
    await tx(db,async client=>{const current=await runRow(client,actor,entity,row.id,true);if(current.execution_id!==execution||current.status!=="investigating")return;const {rows:[failed]}=await client.query<Row>("update storefront_fixture.general_runs set status='failed',execution_id=null,progress=$1,revision=revision+1,updated_at=now() where id=$2 returning *",[JSON.stringify({message:"Inspection did not finish. Reopen or rerun this saved investigation.",phase:"failed"}),row.id]);await event(client,failed,actor.userId,"inspection_interrupted");});
    if(error instanceof AuthError)throw error;
  }
  return generalDetail(actor,entity,row.id);
}
export async function startGeneralInvestigation(actor: OperationalActor, entity: string, value: Record<string,unknown>, runner: GeneralRunner=runGeneralInvestigation) {
  const db=await storefrontDatabase(actor,entity),input=inputOf(value),target=await targetRow(db,actor,entity,input.targetId),requestId=uuid(value.requestId),hash=digest({action:"investigate",actor:actor.userId,input});
  if(input.previousRunId)await runRow(db,actor,entity,input.previousRunId);
  if(input.startPath){let url:URL;try{url=new URL(input.startPath,target.target.origin);}catch{throw new AuthError("Choose a valid page inside the approved storefront.",400);}if(url.origin!==target.target.origin||url.username||url.password||url.hash||!target.target.allowedPathPrefixes.some(prefix=>url.pathname.startsWith(prefix)))throw new AuthError("Choose a page inside the approved storefront.",400);target.target={...target.target,startUrl:url.href};}
  try{validatedStorefrontURL(target.target.startUrl,target.target);}catch{throw new AuthError("Choose an approved, public read-only storefront path without account or credential parameters.",400);}
  const created=await tx(db,async client=>{const prior=await priorReceipt(client,actor,entity,requestId,hash);if(prior)return {row:await runRow(client,actor,entity,prior.run_id),created:false};
    const {rows:[row]}=await client.query<Row>("insert into storefront_fixture.general_runs(id,business_id,entity_id,target_id,requester,execution_id,status,input,target_revision,target_snapshot,progress) values($1,$2,$3,$4,$5,$6,'investigating',$7,$8,$9,$10) returning *",[randomUUID(),actor.businessId,entity,input.targetId,actor.userId,randomUUID(),JSON.stringify(input),target.revision,JSON.stringify(target.target),JSON.stringify({message:"Starting an anonymous, read-only browser.",phase:"starting"})]);await saveReceipt(client,actor,entity,requestId,hash,row.id);
    if(input.previousRunId){const previous=await runRow(client,actor,entity,input.previousRunId,true);if(previous.status==="investigating"){const {rows:[superseded]}=await client.query<Row>("update storefront_fixture.general_runs set status='failed',execution_id=null,revision=revision+1,progress=$1,updated_at=now() where id=$2 returning *",[JSON.stringify({message:"Replaced by an explicit new run; prior observations remain in history.",phase:"superseded"}),previous.id]);await event(client,superseded,actor.userId,"superseded_by_new_run");}}
    await event(client,row,actor.userId,"investigation_started");return {row,created:true};});
  return created.created ? execute(actor,entity,created.row,runner,db) : generalDetail(actor,entity,created.row.id);
}
export async function reviewGeneralFinding(actor: OperationalActor,entity:string,value:Record<string,unknown>,runner:GeneralRunner=runGeneralInvestigation){
  const db=await storefrontDatabase(actor,entity);if(!["owner","admin"].includes(actor.role))throw new AuthError("An owner or administrator must review recommendations.",403);
  const id=uuid(value.id),requestId=uuid(value.requestId),decision=String(value.decision),findingId=String(value.findingId),reason=typeof value.reason==="string"?value.reason.trim():"";
  if(typeof value.decision!=="string"||typeof value.findingId!=="string"||!Number.isSafeInteger(value.revision)||!["accept","dismiss","revise"].includes(decision)||reason.length>1000||(decision==="revise"&&!reason))throw new AuthError("Choose a current recommendation and add a revision note when requesting changes.",400);
  const hash=digest({action:"review",actor:actor.userId,id,revision:value.revision,decision,findingId,reason});
  // Exact successful replays return their receipt before doing any browser work.
  const replay=await tx(db,async client=>priorReceipt(client,actor,entity,requestId,hash));if(replay)return generalDetail(actor,entity,replay.run_id);
  const before=await runRow(db,actor,entity,id),target=await targetRow(db,actor,entity,before.target_id);
  if(before.revision!==value.revision||before.status!=="completed"||!before.result?.findings.some(f=>f.id===findingId))throw new AuthError("Reload the completed investigation before reviewing this recommendation.",409);
  if(decision==="accept"){
    if(before.result.status!=="completed")throw new AuthError("This bounded inspection is incomplete. Increase its limits or narrow the task and run it again before accepting.",409);
    const fresh=await runner({target:{...target.target,startUrl:before.target_snapshot.startUrl},mode:before.input.mode,objectiveText:before.input.objective,viewport:before.input.viewport,approach:"deterministic",budget:before.input.budget,internalEvidence:target.internal_evidence});
    if(target.revision!==before.target_revision||fresh.status!=="completed"||sourceFingerprint(fresh,target.internal_evidence)!==before.source_fingerprint){
      await tx(db,async client=>{const current=await runRow(client,actor,entity,id,true);if(current.revision!==before.revision)return;const {rows:[stale]}=await client.query<Row>("update storefront_fixture.general_runs set status='stale',revision=revision+1,updated_at=now() where id=$1 returning *",[id]);await event(client,stale,actor.userId,"evidence_changed");});
      throw new AuthError("The storefront evidence changed or could not be revalidated. Run a new investigation before accepting.",409);
    }
  }
  await storefrontDatabase(actor,entity);
  await tx(db,async client=>{const prior=await priorReceipt(client,actor,entity,requestId,hash);if(prior)return;const current=await runRow(client,actor,entity,id,true),grant=await targetRow(client,actor,entity,current.target_id,true);if(current.revision!==value.revision||grant.revision!==current.target_revision||grantFingerprint(grant.target)!==grantFingerprint(target.target)||factFingerprint(grant.internal_evidence)!==factFingerprint(target.internal_evidence))throw new AuthError("The investigation or approval changed during review. Reload it.",409);
    const decisions={...current.decisions,[findingId]:{decision,reason,recordedAt:new Date().toISOString()}};const {rows:[updated]}=await client.query<Row>("update storefront_fixture.general_runs set decisions=$1,revision=revision+1,updated_at=now() where id=$2 returning *",[JSON.stringify(decisions),id]);await event(client,updated,actor.userId,`recommendation_${decision}`);await saveReceipt(client,actor,entity,requestId,hash,id);
    await client.query("insert into intelligence_audit(operation_id,business_id,entity_id,requester,approver,before_totals,after_totals,result,capability,record_kind,record_id) values($1,$2,$3,$4,$4,'{}','{}',$5,'storefront.review','storefront',$6)",[requestId,actor.businessId,entity,actor.userId,JSON.stringify({decision,findingId,localOnly:true,published:false}),id]);});return generalDetail(actor,entity,id);
}

/** A source-backed reconstruction using V1's renderer, explicitly not a faithful theme preview. */
export async function createGeneralLocalPreview(actor:OperationalActor,entity:string,value:Record<string,unknown>,runner:GeneralRunner=runGeneralInvestigation){
 const db=await storefrontDatabase(actor,entity),id=uuid(value.id),requestId=uuid(value.requestId),before=await runRow(db,actor,entity,id),findingId=String(value.findingId);
 if(typeof value.findingId!=="string"||!Number.isSafeInteger(value.revision))throw new AuthError("Choose a current finding before generating its demonstration.",400);
 const hash=digest({action:"preview",actor:actor.userId,id,revision:value.revision,findingId});
 const prior=await tx(db,client=>priorReceipt(client,actor,entity,requestId,hash));
 if(prior||before.preview_id){const saved=await runRow(db,actor,entity,prior?.run_id||id);if(saved.preview_id)return {previewId:saved.preview_id};}
 if(before.revision!==value.revision||before.status!=="completed"||!before.result||before.result.status!=="completed")throw new AuthError("Run a current, complete investigation before building a local demonstration.",409);
 const finding=before.result.findings.find(item=>item.id===findingId);
 if(!finding||finding.category!=="missing_product_information"||finding.classification!=="missing_product_fact"||finding.feasibility!=="supported_local_preview")throw new AuthError("This change needs an implementation specification. A supported product-information edit is not established.",409);
 const target=await targetRow(db,actor,entity,before.target_id);
 const fresh=await runner({target:{...target.target,startUrl:before.target_snapshot.startUrl},mode:before.input.mode,objectiveText:before.input.objective,viewport:before.input.viewport,approach:"deterministic",budget:before.input.budget,internalEvidence:target.internal_evidence});
 if(fresh.status!=="completed"||sourceFingerprint(fresh,target.internal_evidence)!==before.source_fingerprint||target.revision!==before.target_revision)throw new AuthError("The storefront changed. Run a new investigation before generating the demonstration.",409);
 const fit=before.result.objective.requirements.find(localHeadFitRequirement);
 const products=before.result.knowledge.products.filter(product=>finding.productIds.includes(product.id));
 const matches=products.flatMap(product=>product.variants.flatMap(variant=>{
   if(!finding.variantIds.includes(variant.id))return[];
   const labels=[variant.label,...Object.values(variant.options)].map(label=>label.trim().toLowerCase());
   const facts=target.internal_evidence.filter(source=>source.url===product.url&&(!source.productId||source.productId===product.id)&&(!source.variantId||source.variantId===variant.id)&&source.verified&&source.kind==="internal_record"&&source.variantLabel&&labels.includes(source.variantLabel.trim().toLowerCase())&&Number.isFinite(Date.parse(source.validUntil||""))&&Date.parse(source.validUntil!)>Date.now());
   const measurement=facts.find(source=>finding.internalEvidenceIds.includes(source.id)&&["headCircumference","head_circumference"].includes(source.field||"")&&source.unit==="cm");
   return measurement?[{product,variant,facts,measurement}]:[];
 }));
 if(!fit||matches.length!==1)throw new AuthError("An exact product/variant mapping and current merchant-confirmed head measurement are required for this local edit.",409);
 const {product,variant,facts,measurement}=matches[0],range=measurement.value as {min?:unknown;max?:unknown};
 const price=facts.find(source=>source.field==="priceMinor"),currency=facts.find(source=>source.field==="currency"),stock=facts.find(source=>source.field==="available_to_sell"),reserved=facts.find(source=>source.field==="reserved");
 if(typeof range?.min!=="number"||typeof range.max!=="number"||!Number.isFinite(range.min)||!Number.isFinite(range.max)||range.min<=0||range.max>99||range.min>range.max||!price||!currency||currency.value!=="INR"||!stock||!reserved||![price.value,stock.value,reserved.value].every(number=>typeof number==="number"&&Number.isSafeInteger(number)&&number>=0))throw new AuthError("Verified exact-variant price, currency, available and reserved quantities are still needed. Public display claims are not promoted into internal stock truth.",409);
 if(variant.price&&(variant.price.amountMinor!==price.value||variant.price.currency!==currency.value)||variant.availability==="available"&&Number(stock.value)===0||variant.availability==="sold_out"&&Number(stock.value)>0)throw new AuthError("The displayed price or availability conflicts with the scoped merchant record. Resolve that conflict before generating a factual demonstration.",409);
 const pageId=`v2-local-${id}`,productId=`local-product-${digest(product.url).slice(0,20)}`,variantId=`local-variant-${digest([product.url,variant.id]).slice(0,20)}`;
 const sources=facts.map(source=>({id:source.id,businessId:actor.businessId,entityId:entity,kind:source===measurement?"merchant_measurement" as const:"inventory" as const,label:source.text,productId,variantId,recordedAt:source.recordedAt||source.observedAt,retrievedAt:new Date().toISOString(),validUntil:source.validUntil!,verified:true,reference:`${source.url}#${encodeURIComponent(source.id)}`}));
 const commercial={id:variantId,colourwayId:variantId,label:variant.label,pricePaise:price.value as number,currency:"INR" as const,available:stock.value as number,reserved:reserved.value as number};
 const bundle:ProductEvidenceBundle={businessId:actor.businessId,entityId:entity,storeId:target.id,revision:sourceFingerprint(before.result,target.internal_evidence),capturedAt:new Date().toISOString(),sources,products:[{id:productId,designId:productId,name:product.name,variants:[{...commercial,stockSourceId:stock.id,priceSourceId:price.id,closure:{value:"unknown",state:"missing",sourceIds:[]},measurements:[{kind:"head_circumference",minCm:range.min,maxCm:range.max,productId,variantId,verification:"merchant_confirmed",sourceId:measurement.id}]}]}],original:{schemaVersion:1,storeId:target.id,version:`reconstructed-original:${id}`,landingPageId:pageId,products:[{id:productId,designId:productId,name:product.name,description:product.description,variants:[commercial]}],pages:[{id:pageId,kind:"product",title:product.name,productIds:[productId],informationSections:[],discoveryControls:[]}],untrustedPageText:"RECONSTRUCTED LOCAL DEMONSTRATION. This tests the supported information edit using scoped merchant evidence. It does not reproduce the inspected storefront theme. Original means the local reconstruction."}};
 await db.query("insert into storefront_fixture.catalogues(business_id,entity_id,page_id,scenario_id,label,description,suggested_objective,bundle) values($1,$2,$3,'v2-reconstruction',$4,$5,$6,$7) on conflict do nothing",[actor.businessId,entity,pageId,`Local demonstration · ${product.name}`,"Reconstructed local demonstration, not the original merchant theme.",`Can a shopper determine whether this product fits a ${fit.value} cm head?`,JSON.stringify(bundle)]);
 const preview=await investigateStorefront(actor,entity,{pageId,objective:`Can a shopper determine whether this product fits a ${fit.value} cm head?`,entryPoint:"shopping_task",requestId});
 if(!preview.plan.proposed)throw new AuthError("No supported factual improvement was established. The existing evidence and no-change result remain saved.",409);
 await tx(db,async client=>{const replay=await priorReceipt(client,actor,entity,requestId,hash);if(replay)return;const current=await runRow(client,actor,entity,id,true);if(current.preview_id)return;const latest=await targetRow(client,actor,entity,current.target_id,true);if(current.revision!==before.revision||latest.revision!==before.target_revision||factFingerprint(latest.internal_evidence)!==factFingerprint(target.internal_evidence)||grantFingerprint(latest.target)!==grantFingerprint(target.target))throw new AuthError("The investigation changed while the demonstration was being built. Reopen its current history.",409);const {rows:[updated]}=await client.query<Row>("update storefront_fixture.general_runs set preview_id=$1,revision=revision+1,updated_at=now() where id=$2 returning *",[preview.id,id]);await saveReceipt(client,actor,entity,requestId,hash,id);await event(client,updated,actor.userId,"local_demonstration_created");});
 return {previewId:preview.id};
}

/** Recheck the inspected source before V1 accepts a reconstruction built from a V2 finding. */
export async function validateGeneralPreviewFreshness(actor:OperationalActor,entity:string,previewId:string):Promise<(client:PoolClient)=>Promise<void>>{
 const db=await storefrontDatabase(actor,entity);
 const {rows:[reference]}=await db.query<{id:string}>("select id from storefront_fixture.general_runs where business_id=$1 and entity_id=$2 and preview_id=$3",[actor.businessId,entity,previewId]);
 if(!reference)throw new AuthError("This reconstruction has no current source investigation.",409);
 const before=await runRow(db,actor,entity,reference.id),target=await targetRow(db,actor,entity,before.target_id);
 if(before.status!=="completed"||!before.result||target.revision!==before.target_revision)throw new AuthError("The source investigation changed. Inspect the storefront again before accepting this demonstration.",409);
 const fresh=await runGeneralInvestigation({target:{...target.target,startUrl:before.target_snapshot.startUrl},mode:before.input.mode,objectiveText:before.input.objective,viewport:before.input.viewport,approach:"deterministic",budget:before.input.budget,internalEvidence:target.internal_evidence});
 if(fresh.status!=="completed"||sourceFingerprint(fresh,target.internal_evidence)!==before.source_fingerprint)throw new AuthError("The inspected storefront or merchant facts changed. Generate a current demonstration before acceptance.",409);
 return async client=>{
   const current=await runRow(client,actor,entity,before.id,true);
   const {rows:[grant]}=await client.query<TargetRow>("select id,revision,target,internal_evidence from storefront_fixture.general_targets where business_id=$1 and entity_id=$2 and id=$3 for share",[actor.businessId,entity,current.target_id]);
   if(!grant||current.revision!==before.revision||current.status!=="completed"||grant.revision!==before.target_revision||grantFingerprint(grant.target)!==grantFingerprint(target.target)||factFingerprint(grant.internal_evidence)!==factFingerprint(target.internal_evidence)||Date.parse(grant.target.approval.expiresAt)<=Date.now())throw new AuthError("The source investigation or permission changed during review. Revalidate it.",409);
 };
}

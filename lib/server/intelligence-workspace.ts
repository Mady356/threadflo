import {AuthError} from './auth';
import {requireOperationalActor,type OperationalActor} from './operational/authz';
import {allowedEntities,adminRole,UUID} from './sales-workspace';
import {createSupabaseAdminClient} from '@/lib/supabase/admin';
import {canAccessFunction} from '@/lib/function-access';
import {INTELLIGENCE_RULES,previewDelivery,recordedSales,validateReport,type ReportDefinition} from '@/lib/intelligence/workspace';
import type {VoucherDocument} from '@/lib/threadflo/voucher-config';
import {intelligenceIntent} from './vision-provider';

export const db=()=>createSupabaseAdminClient();
export function checked<T>(result:{data:T;error:unknown}):NonNullable<T>{if(result.error)throw new AuthError('Intelligence storage is unavailable. Check migrations 026–029 and retry.',503);return result.data as NonNullable<T>;}
export function uuid(value:unknown):string{if(typeof value!=='string'||!UUID.test(value))throw new AuthError('Invalid record identifier',400);return value;}
export async function intelligenceActor(){return requireOperationalActor();}
export function domainAllowed(actor:OperationalActor,domain:string){return domain==='purchase'?canAccessFunction(actor.role,'purchase_entry'):domain==='sales'?canAccessFunction(actor.role,'sales_entry'):false;}
export async function scope(actor:OperationalActor,entity:string,domain:string){
 if(!domainAllowed(actor,domain)||!(await allowedEntities(actor)).includes(uuid(entity)))throw new AuthError('This branch or record type is not available for your role.',403);
 // Explicit branch-level denial wins over a role preset.
 const grants=checked(await db().from('entity_access').select('permissions').eq('user_id',actor.userId).eq('company_entity_id',entity));
 if(grants?.some(g=>g.permissions?.view===false||g.permissions?.[domain==='purchase'?'purchase_entry':'sales_entry']===false))throw new AuthError('This record type is restricted in this branch.',403);
}
export async function thread(actor:OperationalActor,id:string){
 const row=checked(await db().from('intelligence_threads').select('*').eq('id',uuid(id)).eq('business_id',actor.businessId).eq('user_id',actor.userId).is('deleted_at',null).maybeSingle());
 if(!row)throw new AuthError('Conversation not found.',404);await scope(actor,row.entity_id,row.domain);if(row.record_id&&row.domain==='purchase')await purchase(actor,row.record_id,row.entity_id);return row;
}
export async function purchase(actor:OperationalActor,id:string,entity:string){
 await scope(actor,entity,'purchase');
 const row=checked(await db().from('purchase_invoice_receipts').select('document,purchase_id,stage').eq('business_id',actor.businessId).eq('purchase_id',uuid(id)).maybeSingle());
 if(!row||row.document.h.company_entity_id!==entity)throw new AuthError('Purchase not found in this branch.',404);return row as {document:VoucherDocument;purchase_id:string;stage:string};
}
export async function salesReport(actor:OperationalActor,entity:string,definition:unknown){
 await scope(actor,entity,'sales');const spec=validateReport(definition);
 const rows=checked(await db().from('sale_entries').select('id,invoice_number,total,sale_date').eq('business_group_id',actor.businessGroupId).eq('company_entity_id',entity).eq('status','confirmed').gte('sale_date',spec.from).lte('sale_date',spec.to).order('sale_date').limit(2001));
 if(rows.length>2000)throw new AuthError('Narrow the date range: this view exceeds 2,000 bills.',400);
 return {...recordedSales(rows,spec),refreshedAt:new Date().toISOString(),entityId:entity};
}
export function defaultReport():ReportDefinition{const to=new Date().toISOString().slice(0,10),from=new Date(Date.now()-30*86400000).toISOString().slice(0,10);return {kind:'sales',from,to,group:'day',view:'list'};}
export async function proposal(actor:OperationalActor,id:string){
 const row=checked(await db().from('intelligence_proposals').select('*').eq('id',uuid(id)).eq('business_id',actor.businessId).maybeSingle());
 if(!row)throw new AuthError('Proposal not found.',404);await scope(actor,row.entity_id,'purchase');
 if(row.requester!==actor.userId&&(!adminRole(actor.role)||!row.shared_at))throw new AuthError('This proposal has not been shared with you.',403);
 if(row.requester===actor.userId)await thread(actor,row.thread_id);
 return row;
}
export async function prepare(actor:OperationalActor,threadId:string,amount:unknown,runId?:string){
 const chat=await thread(actor,threadId);if(chat.domain!=='purchase'||!chat.record_id)throw new AuthError('Attach one specific purchase first.',400);
 if(chat.archived)throw new AuthError('Unarchive the conversation before preparing changes.',409);
 const current=await purchase(actor,chat.record_id,chat.entity_id);let preview;try{preview=previewDelivery(current.document,amount);}catch(e){throw new AuthError((e as Error).message,400);}
 const row=checked(await db().from('intelligence_proposals').insert({business_id:actor.businessId,entity_id:chat.entity_id,thread_id:chat.id,requester:actor.userId,purchase_id:chat.record_id,capability:'purchase.delivery',before_document:current.document,after_document:preview.proposed,before_totals:preview.before,after_totals:preview.after,rules:preview.rules,...(runId?{run_id:runId}:{})}).select('*').single());
 try{await thread(actor,chat.id);}catch(e){await db().from('intelligence_proposals').update({status:'discarded'}).eq('id',row.id).eq('status','ready');throw e;}
 return row;
}
export async function command(actor:OperationalActor,id:string,action:string,expected:unknown){
 const p=await proposal(actor,id);
 if(!['apply','request','discard','decline'].includes(action))throw new AuthError('Unsupported action.',400);
 if(action==='apply'){
  if(!adminRole(actor.role))throw new AuthError('An owner, admin or manager must approve this exact correction.',403);
  if(p.rules!==INTELLIGENCE_RULES)throw new AuthError('Calculation rules changed. Refresh the proposal.',409);
  const recomputed=previewDelivery(p.before_document,Number(p.after_document.h.freight));
  if(JSON.stringify(recomputed.after)!==JSON.stringify(p.after_totals)){
   // JSON object ordering from Postgres is not stable; compare each calculated amount.
   if(Object.entries(recomputed.after).some(([key,value])=>p.after_totals[key]!==value))throw new AuthError('Calculation rules changed. Refresh the proposal.',409);
  }
 }
 const result=await db().rpc('intelligence_proposal_command',{p_business:actor.businessId,p_actor:actor.userId,p_id:p.id,p_command:action,p_rules:INTELLIGENCE_RULES,p_expected:expected||null});
 if(result.error)throw new AuthError('Approval could not be applied: '+result.error.message,409);
 return {result:result.data,proposal:await proposal(actor,p.id)};
}
export async function chatDetails(actor:OperationalActor,id:string,before?:string){
 const chat=await thread(actor,id);
 checked(await db().from('intelligence_runs').update({status:'interrupted',finished_at:new Date().toISOString(),answer:{text:'Response interrupted. No business action was applied. Check proposals before continuing.'}}).eq('thread_id',chat.id).eq('status','running').lt('created_at',new Date(Date.now()-120000).toISOString()));
 let query=db().from('intelligence_runs').select('*').eq('thread_id',chat.id).order('created_at',{ascending:false}).limit(40);
 if(before)query=query.lt('created_at',before);
 const runs=checked(await query).map(r=>r.status==='running'&&Date.now()-Date.parse(r.created_at)>120000?{...r,status:'interrupted',answer:{text:'The response was interrupted. No approval or business action was performed by this run.'}}:r);
 const proposals=checked(await db().from('intelligence_proposals').select('*').eq('thread_id',chat.id).order('created_at'));
 return {chat,runs:runs.reverse(),proposals,next:runs.length===40?runs[0].created_at:null};
}
export async function send(actor:OperationalActor,body:{threadId:string;runId:string;question:string}){
 const chat=await thread(actor,body.threadId);if(chat.archived)throw new AuthError('Unarchive this conversation to continue.',409);
 const question=String(body.question||'').trim();if(!question||question.length>4000)throw new AuthError('Write a question of up to 4,000 characters.',400);
 const runId=uuid(body.runId);
 const existing=checked(await db().from('intelligence_runs').select('*').eq('id',runId).maybeSingle());
 if(existing){if(existing.thread_id!==chat.id||existing.question!==question)throw new AuthError('Request identity changed.',409);return chatDetails(actor,chat.id);}
 const perMinute=Math.min(30,Math.max(1,Number(process.env.INTELLIGENCE_RUNS_PER_MINUTE)||10));
 const recent=checked(await db().from('intelligence_runs').select('id,intelligence_threads!inner(user_id,business_id)').eq('intelligence_threads.user_id',actor.userId).eq('intelligence_threads.business_id',actor.businessId).gte('created_at',new Date(Date.now()-60000).toISOString()).limit(perMinute));
 if(recent.length>=perMinute)throw new AuthError('Please wait a minute before sending more requests.',429);
 const inserted=await db().from('intelligence_runs').insert({id:runId,thread_id:chat.id,question});
 if(inserted.error?.code==='23505')return chatDetails(actor,chat.id);checked(inserted);
 let answer:Record<string,unknown>,status='completed';
 try{
  const current=chat.record_id&&chat.domain==='purchase'?await purchase(actor,chat.record_id,chat.entity_id):null;
  const previous=checked(await db().from('intelligence_runs').select('question').eq('thread_id',chat.id).eq('status','completed').order('created_at',{ascending:false}).limit(4));
  const plan=await intelligenceIntent(question,{domain:chat.domain,recordId:chat.record_id,previousQuestions:previous.map(r=>r.question)});
  if(plan.intent==='delivery_proposal'&&plan.amount!==null&&current){const p=await prepare(actor,chat.id,plan.amount,runId);answer={text:'I prepared the delivery correction for review. Nothing has been applied. The amount comes from your request; verify it against the original invoice.',proposalId:p.id};}
  else if(plan.intent==='purchase_read'&&current)answer={text:'Current purchase record · '+new Date().toISOString(),recordId:current.purchase_id,totals:previewRead(current.document),stage:current.stage};
  else if(plan.intent==='sales_report'&&chat.domain==='sales')answer={text:'Recorded sale totals, not cash collected or profit.',report:await salesReport(actor,chat.entity_id,defaultReport())};
  else answer={text:'This operation is not available here. Attach a received purchase to review or prepare a delivery-charge correction, or open a sales report. Posting, payments, stock moves and messaging must use their existing workflows; chat cannot approve them.'};
 }catch(e){status='failed';answer={text:(e as Error).message||'The provider could not complete this response. Your question is saved; no change was applied.'};}
 await thread(actor,chat.id);
 checked(await db().from('intelligence_runs').update({status,answer,finished_at:new Date().toISOString()}).eq('id',runId).eq('status','running'));
 checked(await db().from('intelligence_threads').update({updated_at:new Date().toISOString()}).eq('id',chat.id).is('deleted_at',null));
 return chatDetails(actor,chat.id);
}
import {purchaseTotals as previewRead} from '@/lib/intelligence/workspace';

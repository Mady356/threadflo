import { AuthError } from './auth';
import { requireOperationalActor, assertOperationRole, type OperationalActor } from './operational/authz';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { cash, paymentAllocation, validateVisit, visitTotals, VISIT_OPTIONS, type SalesVisit } from '@/lib/threadflo/sales-visit';
import { number } from '@/lib/threadflo/voucher-config';

export const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const adminRole=(role:string)=>['owner','admin','manager'].includes(role);
export async function salesActor(write=false){const actor=await requireOperationalActor({write});assertOperationRole(actor.role,'sale');return actor;}
export async function allowedEntities(actor:OperationalActor){
 const db=createSupabaseAdminClient();const {data,error}=await db.from('company_entities').select('id').eq('business_group_id',actor.businessGroupId);if(error)throw new AuthError('Could not verify location access',503);
 if(adminRole(actor.role))return (data||[]).map(e=>e.id as string);
 const {data:grants,error:grantError}=await db.from('entity_access').select('company_entity_id,permissions').eq('user_id',actor.userId);
 if(grantError)throw new AuthError('Could not verify location access',503);
 return (data||[]).filter(e=>grants?.some(g=>g.company_entity_id===e.id&&g.permissions?.view===true)).map(e=>e.id as string);
}
export async function requireVisit(actor:OperationalActor,id:string){
 if(!UUID.test(id))throw new AuthError('Invalid visit identifier',400);
 const db=createSupabaseAdminClient(),entities=await allowedEntities(actor);
 const {data,error}=await db.from('sales_visits').select('*').eq('business_id',actor.businessId).eq('id',id).in('company_entity_id',entities).maybeSingle();
 if(error)throw new AuthError('Sales workspace unavailable. Apply migration 027 in staging first.',503);
 if(!data)throw new AuthError('Visit not found in an authorised location',404);return data;
}
export async function visitDetails(actor:OperationalActor,id:string){
 const row=await requireVisit(actor,id),db=createSupabaseAdminClient();
 const [receipts,lines,events,credits]=await Promise.all([
  db.from('sales_receipts').select('*').eq('visit_id',id).order('created_at'),db.from('sales_visit_lines').select('*').eq('visit_id',id),
  db.from('sales_visit_events').select('id,kind,created_at').eq('visit_id',id).neq('kind','save').order('created_at'),
  db.from('sales_return_resolutions').select('*').eq('visit_id',id),
 ]);if([receipts,lines,events,credits].some(r=>r.error))throw new AuthError('Could not load the full sale record',503);
 return {...row,receipts:receipts.data,lines:lines.data,events:events.data,credits:credits.data};
}
export async function salesCommand(actor:OperationalActor,body:{id:string;revision:number;eventId:string;action:string;document?:SalesVisit;payload?:Record<string,unknown>}){
 const {id,revision,eventId,action}=body;const payload=body.payload||{},db=createSupabaseAdminClient();
 if(!UUID.test(id)||!UUID.test(eventId)||!Number.isInteger(revision)||revision<0)throw new AuthError('Invalid operation identity',400);
 if(!['save','confirm','no_purchase','discard','payment','handover','return'].includes(action))throw new AuthError('Unknown sales action',400);
 const entities=await allowedEntities(actor);let financial:Record<string,unknown>={};
 // Check committed event before mutable stock/pricing checks on an ambiguous retry.
 const {data:committed,error:eventError}=await db.from('sales_visit_events').select('visit_id,business_id').eq('id',eventId).maybeSingle();
 if(eventError)throw new AuthError('Sales workspace unavailable. Apply migration 027 first.',503);
 if(committed){if(committed.business_id!==actor.businessId||committed.visit_id!==id)throw new AuthError('Operation identity belongs to another visit',409);return visitDetails(actor,id);}
 if(['save','confirm','no_purchase','discard'].includes(action)){
  const visit=body.document!;validateVisit(visit,action==='confirm');
  if(visit.id!==id||visit.document.id!==id)throw new AuthError('Visit identity changed',400);
  const entity=String(visit.document.h.company_entity_id),loc=String(visit.document.h.godown);
  if(!entities.includes(entity))throw new AuthError('Selling location is not authorised',403);
  const {data:location}=await db.from('inventory_locations').select('id').eq('id',loc).eq('company_entity_id',entity).maybeSingle();
  if(!location)throw new AuthError('Choose an authorised selling location',400);
  if(action==='no_purchase')for(const key of Object.keys(VISIT_OPTIONS) as (keyof typeof VISIT_OPTIONS)[])if(!(VISIT_OPTIONS[key] as readonly string[]).includes(visit.context[key]))throw new AuthError('Finish About this visit, or explicitly choose Unknown / not shared.',400);
  if(action==='confirm'){
   const lines=visit.document.lines,productIds=Array.from(new Set(lines.map(l=>l.pid).filter(Boolean)));
   if(new Set(lines.map(l=>l.id)).size!==lines.length||lines.some(l=>!UUID.test(l.id)))throw new AuthError('Invalid sale line identity',400);
   const [products,stock,purchaseTaxes,saleTaxes]=await Promise.all([db.from('products').select('*').eq('business_group_id',actor.businessGroupId).in('id',productIds),db.from('inventory_units').select('*').eq('location_id',loc).in('product_id',productIds),db.from('purchase_line_items').select('product_id,gst_rate,purchase_entries!inner(business_group_id)').eq('purchase_entries.business_group_id',actor.businessGroupId).in('product_id',productIds),db.from('sale_line_items').select('product_id,gst_rate,sale_entries!inner(business_group_id)').eq('sale_entries.business_group_id',actor.businessGroupId).in('product_id',productIds)]);
   if(products.error||stock.error||purchaseTaxes.error||saleTaxes.error)throw new AuthError('Could not validate stock and pricing',503);
   for(const line of lines){
    const product=products.data?.find(p=>p.id===line.pid);
    if(!line.pid){if(!adminRole(actor.role)||!line.custom)throw new AuthError('Custom orders require a manager',403);}
    else if(!product)throw new AuthError('Product is outside this business',403);
    const units=stock.data?.filter(u=>u.product_id===line.pid&&u.status==='in_stock')||[];
    if(line.pid&&units.reduce((n,u)=>n+number(u.quantity),0)<lines.filter(l=>l.pid===line.pid).reduce((n,l)=>n+number(l.qty),0))throw new AuthError(`${line.name}: stock changed. Review availability here.`,409);
    if(product&&(product.piece_serial||product.metadata?.piece_serial)&&lines.filter(l=>l.pid===line.pid).reduce((n,l)=>n+number(l.qty),0)>1)throw new AuthError('A unique piece cannot be billed twice',409);
    const configuredTax=purchaseTaxes.data?.find(l=>l.product_id===line.pid&&l.gst_rate!=null)?.gst_rate??saleTaxes.data?.find(l=>l.product_id===line.pid&&l.gst_rate!=null)?.gst_rate??0;
    if(line.pid&&number(line.gst)!==number(configuredTax))throw new AuthError(`${line.name}: configured tax changed. Reload the product before confirming.`,409);
    const standard=units.find(u=>u.selling_price!=null)?.selling_price??product?.metadata?.gst_inclusive_retail_rate??product?.price;
    if(!adminRole(actor.role)&&(standard==null||cash(standard)!==cash(line.rate)||number(line.disc)>0||number(visit.document.h.discount_ch)>0||number(line.serviceCharge)>0))throw new AuthError('A manager must approve this price or discount override.',403);
    if(number(line.serviceCharge)<0||!Number.isFinite(Number(line.serviceCharge||0)))throw new AuthError('Invalid service charge',400);
    if(line.service&&(!String(line.instructions||'').trim()||!line.readyDate||line.handover==='Take now'))throw new AuthError('Alterations need instructions, a ready date and later handover.',400);
    if(line.handover==='Deliver'&&!String(line.deliveryAddress||'').trim())throw new AuthError('Enter delivery instructions for each delivery item',400);
   }
   if(visit.document.h.reverse)throw new AuthError('Reverse charge is not supported by retail sales',400);
   const t=visitTotals(visit);if(!Number.isFinite(t.net)||t.net<0)throw new AuthError('Invalid sale total',400);let creditAmount=0;payload.creditIds=[];
   if(visit.document.h.apply_return_credit&&visit.document.h.return_source_visit_id){
    const source=await requireVisit(actor,String(visit.document.h.return_source_visit_id));
    if(!source.customer_id||source.customer_id!==visit.document.h.party)throw new AuthError('Return credit belongs to a different customer',403);
    const {data:credits,error}=await db.from('sales_return_resolutions').select('id,credit_remaining').eq('visit_id',source.id).gt('credit_remaining',0);
    if(error)throw new AuthError('Could not validate credit',503);creditAmount=Math.min(t.net,(credits||[]).reduce((n,c)=>n+Number(c.credit_remaining),0));payload.creditIds=(credits||[]).map(c=>c.id);
   }
   const allocation=paymentAllocation(visit.payments,cash(t.net-creditAmount));
   if(allocation.remaining>0&&(!visit.document.h.party||!adminRole(actor.role)))throw new AuthError('Partial or credit sales require an identified customer and manager approval.',403);
   payload.payments=allocation.allocations.filter(p=>p.amount>0);payload.allowCredit=adminRole(actor.role);
   let assigned=0;const goods=t.lines.reduce((sum,l)=>sum+l.amount+number(l.serviceCharge),0);
   financial={...t,lines:t.lines.map((l,index)=>{const settledAmount=index===t.lines.length-1?cash(t.net-assigned):cash(t.net*(l.amount+number(l.serviceCharge))/(goods||1));assigned=cash(assigned+settledAmount);return {...l,settledAmount};})};
  }
 }else{
  const record=await requireVisit(actor,id);
  if(!entities.includes(record.company_entity_id))throw new AuthError('Not authorised',403);
  if(['return','handover'].includes(action)&&(!Array.isArray(payload.lines)||!payload.lines.length))throw new AuthError('Select at least one item',400);
  if(action==='return'&&!adminRole(actor.role))throw new AuthError('A manager must authorise returns',403);
  if(action==='payment'){
   const amounts=payload.payments as SalesVisit['payments'];if(!Array.isArray(amounts)||!amounts.length||amounts.some(p=>!Number.isFinite(p.amount)||p.amount<0))throw new AuthError('Enter valid receipts',400);
   payload.payments=paymentAllocation(amounts,cash(record.total-record.returned-record.paid)).allocations.filter(p=>p.amount>0);
   if(!(payload.payments as unknown[]).length)throw new AuthError('Enter an amount received',400);
  }
 }
 const {error}=await db.rpc('sales_visit_command',{p_business:actor.businessId,p_group:actor.businessGroupId,p_actor:actor.userId,p_id:id,p_revision:revision,p_event:eventId,p_action:action,p_document:body.document||{},p_payload:payload,p_financial:financial,p_demo:actor.isDemo});
 if(error){const msg=error.message;throw new AuthError(/revision_conflict/.test(msg)?'Another operator changed this visit. Reload the saved version before continuing.':/PGRST202|schema cache|function.*does not exist/.test(msg)?'Apply migration 027 before using Sales v3.':/insufficient_stock/.test(msg)?'Stock changed before confirmation. Your draft is retained.':msg,409);}
 return visitDetails(actor,id);
}

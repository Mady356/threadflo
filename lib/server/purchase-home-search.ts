import {AuthError} from './auth';
import type {OperationalActor} from './operational/authz';
import type {createSupabaseAdminClient} from '@/lib/supabase/admin';
import {purchasesForItemCode} from './purchase-item-origins';
/** Reuse the worklist response shape, with bounded server-side search. Recorded purchases also match an exact item or piece code. */
export async function searchPurchaseWorklist(db:ReturnType<typeof createSupabaseAdminClient>,actor:OperationalActor,entity:string,stage:string,query:string,offset:number){
 const q=query.replace(/[%,()_*\\"]/g,' ').trim().slice(0,100);
 const empty={drafts:[],receipts:[],discarded:[],resolved:[],cleanup:[],next:null};if(!q)return empty;
 const draft=stage==='draft',origins=new Set(draft?[]:await purchasesForItemCode(db,actor,entity,query));
 const filter=['document->h->>supplier_name','document->h->>bill_no','document->h->>vchr','document->>id'].map(field=>`${field}.ilike.%${q}%`).concat(origins.size?`purchase_id.in.(${[...origins].join(',')})`:[]).join(',');
 let request=draft?db.from('voucher_drafts').select('draft_key,saved_at,document').eq('business_id',actor.businessId).eq('user_id',actor.userId).eq('document->>form','pe').order('updated_at',{ascending:false}).order('draft_key'):
 db.from('purchase_invoice_receipts').select('document,stage,purchase_id,draft_id,received_at').eq('business_id',actor.businessId).eq('stage',stage).order('received_at',{ascending:false}).order('draft_id');
 const result=await request.eq('document->h->>company_entity_id',entity).or(filter).range(offset,offset+25);
 if(result.error)throw new AuthError('Couldn’t load purchases.',503);
 const page=(result.data||[]).slice(0,25) as any[],ids=page.map(row=>String(row.document?.id||''));
 const [discarded,resolved]=draft&&ids.length?await Promise.all([
  db.from('purchase_draft_discards').select('draft_id').eq('business_id',actor.businessId).eq('user_id',actor.userId).in('draft_id',ids),
  db.from('purchase_invoice_receipts').select('draft_id').eq('business_id',actor.businessId).in('draft_id',ids),
 ]):[{data:[],error:null},{data:[],error:null}];
 if(discarded.error||resolved.error)throw new AuthError('Couldn’t load purchases.',503);
 const hidden=new Set([...discarded.data||[],...resolved.data||[]].map(row=>row.draft_id));
 const rows=page.filter(row=>!hidden.has(row.document.id)).map(row=>({...row,item_count:row.document.lines?.length||0,...origins.has(row.purchase_id)?{matched_item:true}:{},document:{id:row.document.id,h:row.document.h,source:row.document.source,sourceUrl:row.document.sourceUrl,sourceTotal:row.document.sourceTotal,reviewHolds:row.document.reviewHolds,lines:[]}}));
 return {...empty,[draft?'drafts':'receipts']:rows,discarded:(discarded.data||[]).map(row=>row.draft_id),resolved:(resolved.data||[]).map(row=>row.draft_id),next:result.data!.length>25?offset+25:null};
}

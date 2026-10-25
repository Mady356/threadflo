import {bridgeRoute} from '@/lib/bridge/routes';
import {BridgeError,createPrintJob,getSettings} from '@/lib/bridge/service';
import {getBridgeStore} from '@/lib/bridge/store';
import type {PrintJobRow,PrinterRow} from '@/lib/bridge/types';
import {requireOperationalActor} from '@/lib/server/operational/authz';
import {assertCaptureAccess} from '@/lib/server/capture-access';
import {createSupabaseAdminClient} from '@/lib/supabase/admin';
import {UUID} from '@/lib/server/sales-workspace';

async function source(id:string){
 if(!UUID.test(id))throw new BridgeError('Choose a recorded purchase.');
 const actor=await requireOperationalActor(),db=createSupabaseAdminClient();
 const r=await db.from('purchase_invoice_receipts').select('document,purchase_id').eq('business_id',actor.businessId).eq('purchase_id',id).maybeSingle();
 if(r.error||!r.data)throw new BridgeError('Recorded purchase unavailable.',404);
 const doc=r.data.document;
 await assertCaptureAccess(db,actor,String(doc.h.company_entity_id),'invoice');
 return {actor,db,doc};
}
async function issued(db:ReturnType<typeof createSupabaseAdminClient>,doc:any,id:string){
 const result=await db.from('inventory_units').select('id,barcode,sku,product_id,metadata').eq('company_entity_id',String(doc.h.company_entity_id)).contains('metadata',{purchaseId:id}).limit(20001);
 if(result.error||(result.data?.length||0)>20000)throw new BridgeError('Could not read the original issued identities. Review this receipt in Bridge.',409);
 // Receipt rows survive ledger splits/returns. Derived rows keep the barcode, but only
 // the original UUID matches its immutable UF identity; this includes consumed rows.
 const rows=(result.data||[]).filter(u=>String(u.metadata?.physicalIdentityVersion)==='1'&&u.barcode===`UF-${u.id}`);
 if(rows.length>2000)throw new BridgeError('This receipt needs a larger label batch workflow. No labels were queued.',409);
 return rows;
}
export const GET=bridgeRoute(async(ctx,_body,_params,request)=>{
 const id=new URL(request.url).searchParams.get('purchase')||'',{actor,db,doc}=await source(id);
 if(actor.businessId!==ctx.businessId)throw new BridgeError('Business mismatch.',403);
 const units=await issued(db,doc,id),prior=(await getBridgeStore().select<PrintJobRow>('print_jobs',{business_id:ctx.businessId,idempotency_key:`retail-label:${id}`},{limit:1}))[0];
 return {job:prior||null,units:units.map(u=>({id:u.id,barcode:u.barcode,name:doc.lines.find((l:{pid:string})=>l.pid===u.product_id)?.name||u.sku}))};
});
export const POST=bridgeRoute(async(ctx,body)=>{
 const id=String(body.purchaseId||''),{actor,db,doc}=await source(id);
 if(actor.businessId!==ctx.businessId)throw new BridgeError('Business mismatch.',403);
 if(body.confirm!==true||!UUID.test(String(body.requestId||''))||!Array.isArray(body.unitIds)||!body.unitIds.length||body.unitIds.length>2000||body.unitIds.some(u=>!UUID.test(String(u)))||new Set(body.unitIds).size!==body.unitIds.length)throw new BridgeError('Choose exact issued pieces and confirm printing.');
 const units=await issued(db,doc,id);
 if(units.length!==body.unitIds.length||units.some(u=>!(body.unitIds as string[]).includes(u.id)))throw new BridgeError('Print the original receipt batch. Use Bridge to review and authorise later reprints.',409);
 const labels=units.sort((a,b)=>a.barcode.localeCompare(b.barcode)).map(u=>{const line=doc.lines.find((l:{pid:string})=>l.pid===u.product_id);return {copies:1,fields:{barcode:u.barcode,item_name:String(line?.name||'Item'),item_code:String(line?.code||'')}};});
 const key=`retail-label:${id}`,prior=(await getBridgeStore().select<PrintJobRow>('print_jobs',{business_id:ctx.businessId,idempotency_key:key},{limit:1}))[0];
 const check=(job:PrintJobRow)=>{if(job.entity_id!==id||JSON.stringify(job.payload)!==JSON.stringify(labels)||body.printerId&&job.printer_id!==body.printerId)throw new BridgeError('Print request changed. Check the original job before printing again.',409);};
 if(prior){check(prior);return {job:prior,duplicate:true};}
 const location=String(doc.h.godown||''),store=getBridgeStore(),printers=await store.select<PrinterRow>('printers',{business_id:ctx.businessId,archived_at:null}),settings=await getSettings(ctx.businessId);
 const eligible=printers.filter(p=>p.location_id===location&&p.purpose==='labels');
 const printer=body.printerId?eligible.find(p=>p.id===body.printerId):eligible.find(p=>p.id===settings.defaultPrinters.productLabels)||eligible[0];
 if(!printer)throw new BridgeError('Choose a label printer assigned to this receipt location in Bridge.',403);
 const result=await createPrintJob(ctx,{kind:'labels',labels,locationId:location,entityType:'purchase',entityId:id,printerId:printer.id,title:`Purchase labels · ${doc.h.bill_no}`,idempotencyKey:key});
 check(result.job);return result;
});

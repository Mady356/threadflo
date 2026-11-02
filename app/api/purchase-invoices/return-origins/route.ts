import {NextResponse} from 'next/server';
import {AuthError,authErrorResponse} from '@/lib/server/auth';
import {requireOperationalActor,assertOperationRole} from '@/lib/server/operational/authz';
import {assertCaptureAccess} from '@/lib/server/capture-access';
import {createSupabaseAdminClient} from '@/lib/supabase/admin';
import {UUID} from '@/lib/server/sales-workspace';

/** Barcode narrows origins; the user still chooses the original purchase. */
export async function GET(request:Request){try{
 const actor=await requireOperationalActor();assertOperationRole(actor.role,'purchase_return');
 const params=new URL(request.url).searchParams,entity=params.get('entity')||'',code=(params.get('code')||'').trim();
 if(!UUID.test(entity)||!code||code.length>160)throw new AuthError('Choose a store and scan an item code.',400);
 const db=createSupabaseAdminClient();await assertCaptureAccess(db,actor,entity,'invoice');
 const results=await Promise.all([
  db.from('inventory_units').select('product_id').eq('company_entity_id',entity).eq('barcode',code).limit(100),
  ...['internal_code','sku','metadata->>business_product_code','metadata->>supplier_item_code'].map(field=>db.from('products').select('id').eq('business_group_id',actor.businessGroupId).eq(field,code).limit(100)),
 ]);
 if(results.some(result=>result.error))throw new AuthError('Item lookup unavailable. Search for the original purchase instead.',503);
 const ids=[...new Set(results.flatMap(result=>(result.data||[]).map((row:any)=>row.product_id||row.id)))];
 if(!ids.length)return NextResponse.json({purchases:[]});
 const lines=await db.from('purchase_line_items').select('purchase_entry_id').in('product_id',ids).limit(250);
 if(lines.error)throw new AuthError('Could not find original purchases.',503);
 const origins=[...new Set((lines.data||[]).map(line=>line.purchase_entry_id))];
 if(!origins.length)return NextResponse.json({purchases:[]});
 const purchases=await db.from('purchase_entries').select('id,invoice_number,invoice_date,total,supplier_id').eq('business_group_id',actor.businessGroupId).eq('company_entity_id',entity).in('id',origins).order('invoice_date',{ascending:false}).limit(50);
 if(purchases.error)throw new AuthError('Could not load original purchases.',503);
 const suppliers=await db.from('external_parties').select('id,name').eq('business_group_id',actor.businessGroupId).in('id',[...new Set((purchases.data||[]).map(p=>p.supplier_id))]);
 if(suppliers.error)throw new AuthError('Could not load suppliers.',503);
 return NextResponse.json({purchases:(purchases.data||[]).map(p=>({...p,supplier:suppliers.data?.find(s=>s.id===p.supplier_id)?.name||'Supplier'}))},{headers:{'Cache-Control':'private, no-store'}});
}catch(error){return authErrorResponse(error);}}

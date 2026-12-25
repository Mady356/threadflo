import {NextResponse} from 'next/server';
import {AuthError,authErrorResponse} from '@/lib/server/auth';
import {requireOperationalActor,assertOperationRole} from '@/lib/server/operational/authz';
import {assertCaptureAccess} from '@/lib/server/capture-access';
import {createSupabaseAdminClient} from '@/lib/supabase/admin';
import {purchasesForItemCode} from '@/lib/server/purchase-item-origins';
import {UUID} from '@/lib/server/sales-workspace';

/** Barcode narrows origins; the user still chooses the original purchase. */
export async function GET(request:Request){try{
 const actor=await requireOperationalActor();assertOperationRole(actor.role,'purchase_return');
 const params=new URL(request.url).searchParams,entity=params.get('entity')||'',code=(params.get('code')||'').trim();
 if(!UUID.test(entity)||!code||code.length>160)throw new AuthError('Choose a store and scan an item code.',400);
 const db=createSupabaseAdminClient();await assertCaptureAccess(db,actor,entity,'invoice');
 const origins=await purchasesForItemCode(db,actor,entity,code);
 if(!origins.length)return NextResponse.json({purchases:[]});
 const purchases=await db.from('purchase_entries').select('id,invoice_number,invoice_date,total,supplier_id').eq('business_group_id',actor.businessGroupId).eq('company_entity_id',entity).in('id',origins).order('invoice_date',{ascending:false}).limit(50);
 if(purchases.error)throw new AuthError('Could not load original purchases.',503);
 const suppliers=await db.from('external_parties').select('id,name').eq('business_group_id',actor.businessGroupId).in('id',[...new Set((purchases.data||[]).map(p=>p.supplier_id))]);
 if(suppliers.error)throw new AuthError('Could not load suppliers.',503);
 return NextResponse.json({purchases:(purchases.data||[]).map(p=>({...p,supplier:suppliers.data?.find(s=>s.id===p.supplier_id)?.name||'Supplier'}))},{headers:{'Cache-Control':'private, no-store'}});
}catch(error){return authErrorResponse(error);}}

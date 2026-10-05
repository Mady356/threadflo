import {NextResponse} from 'next/server';
import {AuthError,authErrorResponse} from '@/lib/server/auth';
import {requireOperationalActor,assertOperationRole} from '@/lib/server/operational/authz';
import {assertCaptureAccess} from '@/lib/server/capture-access';
import {createSupabaseAdminClient} from '@/lib/supabase/admin';
import {UUID} from '@/lib/server/sales-workspace';
import {purchaseReversalLines} from '@/lib/threadflo/purchase-reversal';
export async function GET(request:Request){
  try{
    const actor=await requireOperationalActor();assertOperationRole(actor.role,'purchase_return');
    const id=new URL(request.url).searchParams.get('id')||'';
    if(!UUID.test(id))throw new AuthError('Invalid purchase.',400);
    const db=createSupabaseAdminClient();
    const purchase=await db.from('purchase_entries').select('id,company_entity_id,supplier_id,total,invoice_number').eq('id',id).eq('business_group_id',actor.businessGroupId).maybeSingle();
    if(purchase.error||!purchase.data)throw new AuthError('Purchase unavailable.',404);
    const p=purchase.data;await assertCaptureAccess(db,actor,p.company_entity_id,'invoice');
    const [lines,returns,locations]=await Promise.all([
      db.from('purchase_line_items').select('product_id,quantity,line_total').eq('purchase_entry_id',id),
      db.from('purchase_returns').select('product_id,quantity').eq('purchase_entry_id',id).eq('status','posted'),
      db.from('inventory_locations').select('id,name').eq('company_entity_id',p.company_entity_id),
    ]);
    if(lines.error||returns.error||locations.error)throw new AuthError('Could not load reversal details. Retry without leaving this screen.',503);
    const ids=Array.from(new Set((lines.data||[]).map(l=>l.product_id)));
    const products=ids.length?await db.from('products').select('id,internal_code').in('id',ids).eq('business_group_id',actor.businessGroupId):{data:[],error:null};
    if(products.error)throw new AuthError('Could not load item codes.',503);
    let rows;
    try{rows=purchaseReversalLines(Number(p.total),lines.data||[],returns.data||[],Object.fromEntries((products.data||[]).map(x=>[x.id,x.internal_code])));}
    catch{throw new AuthError('Saved invoice amounts or quantities need review before reversal.',409);}
    return NextResponse.json({purchaseId:id,entity:p.company_entity_id,supplierId:p.supplier_id,invoice:p.invoice_number,lines:rows,locations:locations.data||[]},{headers:{'Cache-Control':'private, no-store'}});
  }catch(error){return authErrorResponse(error);}
}

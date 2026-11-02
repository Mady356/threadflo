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
    const purchase=await db.from('purchase_entries').select('id,company_entity_id,supplier_id,total,invoice_number,invoice_date').eq('id',id).eq('business_group_id',actor.businessGroupId).maybeSingle();
    if(purchase.error||!purchase.data)throw new AuthError('Purchase unavailable.',404);
    const p=purchase.data;await assertCaptureAccess(db,actor,p.company_entity_id,'invoice');
    const [lines,returns,locations]=await Promise.all([
      db.from('purchase_line_items').select('product_id,quantity,line_total').eq('purchase_entry_id',id),
      db.from('purchase_returns').select('product_id,quantity').eq('purchase_entry_id',id).eq('status','posted'),
      db.from('inventory_locations').select('id,name').eq('company_entity_id',p.company_entity_id),
    ]);
    if(lines.error||returns.error||locations.error)throw new AuthError('Could not load reversal details. Retry without leaving this screen.',503);
    const ids=Array.from(new Set((lines.data||[]).map(l=>l.product_id)));
    const [products,stock,supplier]=await Promise.all([
      ids.length?db.from('products').select('id,internal_code,title,image_url,metadata').in('id',ids).eq('business_group_id',actor.businessGroupId):Promise.resolve({data:[],error:null}),
      ids.length?db.from('inventory_units').select('product_id,location_id,quantity,status,metadata').in('product_id',ids).eq('company_entity_id',p.company_entity_id).eq('status','in_stock').eq('metadata->>purchaseId',id).limit(2000):Promise.resolve({data:[],error:null}),
      db.from('external_parties').select('name').eq('id',p.supplier_id).eq('business_group_id',actor.businessGroupId).maybeSingle(),
    ]);
    if(products.error||stock.error||supplier.error)throw new AuthError('Could not load return availability.',503);
    let rows;
    try{rows=purchaseReversalLines(Number(p.total),lines.data||[],returns.data||[],Object.fromEntries((products.data||[]).map(x=>[x.id,x.internal_code])));}
    catch{throw new AuthError('Saved invoice amounts or quantities need review before reversal.',409);}
    return NextResponse.json({purchaseId:id,entity:p.company_entity_id,supplierId:p.supplier_id,supplier:supplier.data?.name||'Supplier',invoice:p.invoice_number,date:p.invoice_date,lines:rows.map(row=>{const product=products.data?.find(product=>product.id===row.productId);const eligible=(stock.data||[]).filter(unit=>unit.product_id===row.productId&&!unit.metadata?.condition);return {...row,name:product?.title||row.code,photo:product?.image_url,supplierCode:product?.metadata?.supplier_item_code||'',unit:eligible[0]?.metadata?.unit||'pcs',availability:(locations.data||[]).map(location=>({locationId:location.id,quantity:eligible.filter(unit=>unit.location_id===location.id).reduce((sum,unit)=>sum+Number(unit.quantity),0)}))};}),locations:locations.data||[]},{headers:{'Cache-Control':'private, no-store'}});
  }catch(error){return authErrorResponse(error);}
}

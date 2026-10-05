import {NextResponse} from 'next/server';
import {AuthError,authErrorResponse} from '@/lib/server/auth';
import {requireOperationalActor} from '@/lib/server/operational/authz';
import {assertCaptureAccess} from '@/lib/server/capture-access';
import {createSupabaseAdminClient} from '@/lib/supabase/admin';
/** A bounded, read-only catalogue lookup; never creates products or drafts. */
export async function GET(request:Request){
 try{
  const actor=await requireOperationalActor(),url=new URL(request.url),entity=url.searchParams.get('entity')||'';
  const query=(url.searchParams.get('q')||'').trim().slice(0,100),exact=url.searchParams.get('exact')==='1';
  const db=createSupabaseAdminClient();await assertCaptureAccess(db,actor,entity,'invoice');
  if(!query)return NextResponse.json({rows:[]});
  const safe=query.replace(/[%,()_*\\"]/g,' ').trim();if(!safe)return NextResponse.json({rows:[]});
  const pattern=exact?safe:`%${safe}%`,op=exact?'eq':'ilike';
  const fields=['internal_code','barcode','metadata->>business_product_code','metadata->>barcode_value',...(exact?[]:['title'])];
  const result=await db.from('products').select('id,title,internal_code,barcode,metadata').eq('business_group_id',actor.businessGroupId).eq('current_entity_id',entity).neq('status','archived').or(fields.map(field=>`${field}.${op}.${pattern}`).join(',')).order('id').limit(20);
  if(result.error)throw new AuthError('Item search unavailable. Try again.',503);
  return NextResponse.json({rows:(result.data||[]).map(p=>({id:p.id,code:p.metadata?.business_product_code||p.internal_code||p.barcode||'',title:p.title}))},{headers:{'Cache-Control':'private, no-store'}});
 }catch(error){return authErrorResponse(error);}
}

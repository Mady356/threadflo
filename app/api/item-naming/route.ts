import { NextResponse } from 'next/server';
import { captureActor } from '@/lib/server/smart-capture';
import { captureBody, captureError } from '@/lib/server/capture-http';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { AuthError } from '@/lib/server/auth';
import { validNamingRule } from '@/lib/threadflo/item-naming';

const headers = {'Cache-Control':'private, no-store'};
export async function GET(request: Request) {
  try {
    const actor=await captureActor(request),db=createSupabaseAdminClient();
    const query=new URL(request.url).searchParams.get('parties');
    if(query!==null){
      const {data,error}=await db.from('external_parties').select('id,name').eq('business_group_id',actor.businessGroupId).in('party_type',['supplier','manufacturer','designer']).ilike('name',`%${query.replace(/[%_]/g,'').slice(0,100)}%`).order('name').limit(40);
      if(error)throw new AuthError('Supplier and designer names unavailable.',503);
      return NextResponse.json({records:data},{headers});
    }
    const {data,error}=await db.rpc('item_naming_rule',{p_business:actor.businessId});
    if(error)throw new AuthError('Naming rules unavailable. Apply migration 061.',503);
    const saved=await db.from('item_naming_rules').select('revision').eq('business_id',actor.businessId).maybeSingle();
    if(saved.error)throw new AuthError('Naming rules unavailable.',503);
    const capability=await db.rpc('business_naming_version');
    return NextResponse.json({configurableFields:!capability.error&&capability.data===1,rule:data,revision:saved.data?.revision||0,editable:['owner','admin'].includes(actor.role)},{headers});
  }catch(e){return captureError(e);}
}
export async function POST(request: Request) {
  try {
    const actor=await captureActor(request);
    if(!['owner','admin'].includes(actor.role))throw new AuthError('Only an owner or admin can change naming rules.',403);
    const body=await captureBody(request);
    if(!validNamingRule(body.rule)||!Number.isInteger(body.revision))throw new AuthError('Check the naming rule.',400);
    const {data,error}=await createSupabaseAdminClient().rpc('save_item_naming_rule',{p_business:actor.businessId,p_actor:actor.userId,p_rule:body.rule,p_revision:body.revision});
    if(error)throw new AuthError('Naming rules changed or could not be saved. Reload and retry.',409);
    return NextResponse.json({revision:data},{headers});
  }catch(e){return captureError(e);}
}

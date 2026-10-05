import {NextResponse} from 'next/server';
import {visualProfile} from '@/lib/server/visual-request';
import {createSupabaseAdminClient} from '@/lib/supabase/admin';
export const runtime='nodejs';
export async function GET(){
 const actor=await visualProfile();
 if(!actor||!['owner','admin'].includes(actor.role))return NextResponse.json({error:'Owner or admin access required.'},{status:403});
 const db=createSupabaseAdminClient();
 const result=await db.from('model_improvement_experiments').select('version,report,created_at').eq('business_id',actor.businessId).order('created_at',{ascending:false}).limit(5);
 return NextResponse.json({baseline:'Qwen2-VL-2B',ready:!result.error,reports:result.error?[]:result.data,note:result.error?'No published model-improvement results are available.':'Candidates are not production models.'},{headers:{'Cache-Control':'private, no-store'}});
}

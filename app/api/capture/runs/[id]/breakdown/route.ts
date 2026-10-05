import {NextResponse} from 'next/server';
import {captureActor} from '@/lib/server/smart-capture';
import {captureError} from '@/lib/server/capture-http';
import {readCaptureRun} from '@/lib/server/capture-runs';
import {garmentForCapture} from '@/lib/server/garment-queue';
import {assertAnalysisAdmin} from '@/lib/server/product-analysis-trace';
import {diagnosticSafe} from '@/lib/passport/analysis-trace';
export const runtime='nodejs';
export async function GET(request:Request,{params}:{params:Promise<{id:string}>}){
 try{const actor=await captureActor(request);assertAnalysisAdmin(actor);const run=await readCaptureRun(actor,(await params).id),job=await garmentForCapture(run.id);if(!job||job.business_id!==actor.businessId)return NextResponse.json({error:'Evidence not available'},{status:404});
  return NextResponse.json(diagnosticSafe({status:job.status,stages:job.stages,analysis:job.output,automaticAcceptance:false}),{headers:{'Cache-Control':'private, no-store'}});
 }catch(e){return captureError(e);}
}

import {NextResponse,after} from 'next/server';
import {captureActor} from '@/lib/server/smart-capture';
import {captureError} from '@/lib/server/capture-http';
import {finalizeIngestion,ingestionStatus} from '@/lib/server/invoice-ingestion';
import {scheduleInvoiceRun} from '@/lib/server/invoice-dispatch';
import {withCaptureRequest} from '@/lib/server/capture-request';
import {instrumentRoute} from '@/lib/server/performance';
export const runtime='nodejs';
export const maxDuration=240;
type Context={params:Promise<{id:string}>};
export async function GET(request:Request,{params}:Context){
 try{const a=await captureActor(request),{id}=await params;return NextResponse.json(await withCaptureRequest(()=>ingestionStatus(a,id)),{headers:{'Cache-Control':'private, no-store'}});}catch(e){return captureError(e);}
}
export const POST=instrumentRoute('invoice-ingestion-finalize',async(request:Request,{params}:Context)=>{
 try{const a=await captureActor(request),{id}=await params;const run=await withCaptureRequest(()=>finalizeIngestion(a,id));scheduleInvoiceRun(run,after);return NextResponse.json({id:run.id,status:run.status,stage:run.stage},{headers:{'Cache-Control':'private, no-store'}});}catch(e){return captureError(e);}
},{always:true});

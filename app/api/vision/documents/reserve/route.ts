import {NextResponse} from 'next/server';
import {captureActor} from '@/lib/server/smart-capture';
import {captureBody,captureError} from '@/lib/server/capture-http';
import {reserveIngestion} from '@/lib/server/invoice-ingestion';
import {withCaptureRequest} from '@/lib/server/capture-request';
import {instrumentRoute} from '@/lib/server/performance';
export const runtime='nodejs';
export const POST=instrumentRoute('invoice-ingestion-reserve',async(request:Request)=>{
 try{const a=await captureActor(request),body=await captureBody(request);return NextResponse.json(await withCaptureRequest(()=>reserveIngestion(a,body)),{headers:{'Cache-Control':'private, no-store'}});}catch(e){return captureError(e);}
},{always:true});

import {NextResponse} from 'next/server';
import {beginCapture,captureActor} from '@/lib/server/smart-capture';
import {captureBody,captureError} from '@/lib/server/capture-http';
import {instrumentRoute,perfSpan} from '@/lib/server/performance';
export const runtime='nodejs';
export const POST=instrumentRoute('capture-reserve',async(request:Request)=>{try{const actor=await perfSpan('authorize',()=>captureActor(request));const body=await captureBody(request);return NextResponse.json(await perfSpan('reserve_upload',()=>beginCapture(actor,body)));}catch(e){return captureError(e);}},{always:true});

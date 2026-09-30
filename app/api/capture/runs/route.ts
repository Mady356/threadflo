import {after,NextResponse} from 'next/server';
import {captureActor} from '@/lib/server/smart-capture';
import {captureBody,captureError} from '@/lib/server/capture-http';
import {processCapture,queueCapture} from '@/lib/server/capture-runs';
export const runtime='nodejs';
export const maxDuration=120;
export async function POST(request:Request){try{const a=await captureActor(request),row=await queueCapture(a,await captureBody(request));if(row.status==='queued')after(()=>processCapture(a,row.id));return NextResponse.json(row);}catch(e){return captureError(e);}}

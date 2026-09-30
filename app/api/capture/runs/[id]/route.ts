import {after,NextResponse} from 'next/server';
import {captureActor} from '@/lib/server/smart-capture';
import {captureError} from '@/lib/server/capture-http';
import {processCapture,readCaptureRun,retryCapture} from '@/lib/server/capture-runs';
export const runtime='nodejs';
export const maxDuration=120;
type Context={params:Promise<{id:string}>};
export async function GET(request:Request,{params}:Context){try{const a=await captureActor(request),row=await readCaptureRun(a,(await params).id);if(row.status==='queued')after(()=>processCapture(a,row.id));return NextResponse.json(row,{headers:{'Cache-Control':'no-store'}});}catch(e){return captureError(e);}}
export async function POST(request:Request,{params}:Context){try{const a=await captureActor(request),row=await retryCapture(a,(await params).id);if(row.status==='queued')after(()=>processCapture(a,row.id));return NextResponse.json(row);}catch(e){return captureError(e);}}

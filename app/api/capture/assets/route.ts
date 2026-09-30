import {NextResponse} from 'next/server';
import {beginCapture,captureActor} from '@/lib/server/smart-capture';
import {captureBody,captureError} from '@/lib/server/capture-http';
export const runtime='nodejs';
export async function POST(request:Request){try{return NextResponse.json(await beginCapture(await captureActor(request),await captureBody(request)));}catch(e){return captureError(e);}}

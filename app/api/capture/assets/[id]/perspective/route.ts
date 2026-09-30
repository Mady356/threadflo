import {NextResponse} from 'next/server';
import {captureActor} from '@/lib/server/smart-capture';
import {captureBody,captureError} from '@/lib/server/capture-http';
import {correctPerspective} from '@/lib/server/capture-perspective';
export const runtime='nodejs';
export async function POST(request:Request,{params}:{params:Promise<{id:string}>}){try{return NextResponse.json(await correctPerspective(await captureActor(request),(await params).id,(await captureBody(request)).corners));}catch(e){return captureError(e);}}

import {NextResponse} from 'next/server';
import {captureActor} from '@/lib/server/smart-capture';
import {captureBody,captureError} from '@/lib/server/capture-http';
import {finalizeProductPhoto} from '@/lib/server/product-photo-finalization';
export const runtime='nodejs';
export async function POST(request:Request,{params}:{params:Promise<{id:string}>}){
 try{return NextResponse.json(await finalizeProductPhoto(await captureActor(request),(await params).id,await captureBody(request)),{headers:{'Cache-Control':'no-store'}});}catch(e){return captureError(e);}
}

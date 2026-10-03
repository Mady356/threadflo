import {NextResponse} from 'next/server';
import {captureActor} from '@/lib/server/smart-capture';
import {captureError} from '@/lib/server/capture-http';
import {legacyPhotoURL} from '@/lib/server/product-media';
export async function GET(request:Request,{params}:{params:Promise<{id:string;media:string}>}){try{const {id,media}=await params;return NextResponse.redirect(new URL(await legacyPhotoURL(await captureActor(request),id,media),request.url),{headers:{'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'}});}catch(e){return captureError(e);}}

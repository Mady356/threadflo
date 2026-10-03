import { NextResponse } from 'next/server';
import { passportActor as captureActor } from '@/lib/server/passport-database';
import { captureBody,captureError } from '@/lib/server/capture-http';
import { sharedPassport,reviewSharedPassport,passportStock } from '@/lib/server/shared-passport';
export const runtime='nodejs';
type Context={params:Promise<{id:string}>};
export async function GET(request:Request,{params}:Context){try{const actor=await captureActor(request),{id}=await params,url=new URL(request.url);return NextResponse.json(url.searchParams.get('view')==='stock'?await passportStock(actor,id):await sharedPassport(actor,id,url.searchParams.get('profile')||undefined,url.searchParams.get('view')==='history'),{headers:{'Cache-Control':'private, no-store'}});}catch(e){return captureError(e);}}
export async function POST(request:Request,{params}:Context){try{const actor=await captureActor(request),{id}=await params,body=await captureBody(request);return NextResponse.json(await reviewSharedPassport(actor,id,body.profileId,body),{headers:{'Cache-Control':'private, no-store'}});}catch(e){return captureError(e);}}

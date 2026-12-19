import {NextResponse} from 'next/server';
import {AuthError} from '@/lib/server/auth';
import {captureActor,captureAsset,captureDB,finishCapture} from '@/lib/server/smart-capture';
import {reviewCaptureAsset} from '@/lib/server/vision-regions';
import {captureError} from '@/lib/server/capture-http';
import {EVIDENCE_BUCKET} from '@/lib/server/vision-storage';
import type {CaptureAsset} from '@/lib/smart-capture/validation';
import sharp from 'sharp';
import {imageTag,revalidatedImage} from '@/lib/server/private-image-cache';
export const runtime='nodejs';
type Context={params:Promise<{id:string}>};
export async function POST(request:Request,{params}:Context){try{const row=await finishCapture(await captureActor(request),(await params).id);return NextResponse.json({id:row.id,pageId:row.page_id,version:row.version,status:row.status,metadata:row.metadata});}catch(e){return captureError(e);}}
export async function GET(request:Request,{params}:Context){try{
 const actor=await captureActor(request),id=(await params).id;
 let row;try{row=await captureAsset(actor,id,true);}catch(error){if(!(error instanceof AuthError)||error.status!==404)throw error;row=await reviewCaptureAsset(actor,id);}
 const purpose=new URL(request.url).searchParams.get('view');
 const meta=row.metadata as CaptureAsset|null;
 if(new URL(request.url).searchParams.get('metadata')==='1')return NextResponse.json({metadata:meta,pageId:row.page_id,version:row.version,orientation:row.orientation||1,status:row.status,removed:Boolean(row.removal_requested_at)},{headers:{'Cache-Control':'private, no-store'}});
 const derivativeId=new URL(request.url).searchParams.get('derivative');
 const derivative=derivativeId?meta?.derivatives.find(d=>d.derivative_id===derivativeId):meta?.derivatives.filter(d=>d.purpose===purpose).at(-1);
 if(derivativeId&&!derivative)throw Error('Source derivative not found');
 const key=derivative?.file.storage_key||row.original_path;
 if(row.status!=='stored'||!meta)throw Error('Original is not verified yet');
 // Private thumbnails follow the same storage policy as their originals.
 if(purpose==='thumbnail'&&meta.original.mime_type.startsWith('image/')){
  const contentType=derivative?.file.mime_type||'image/jpeg';
  const load=async()=>{
   const stored=await captureDB().storage.from(EVIDENCE_BUCKET).download(key);if(stored.error||!stored.data)throw Error('Not stored');
   const bytes=Buffer.from(await stored.data.arrayBuffer());
   return new Uint8Array(derivative?bytes:await sharp(bytes,{limitInputPixels:60_000_000}).rotate().resize({width:480,height:480,fit:'inside',withoutEnlargement:true}).jpeg({quality:85}).toBuffer());
  };
  // Product photo thumbnails may stay in the viewer's browser and are
  // revalidated on every view (owner decision, 18 Dec 2026). Invoices and other
  // captures keep no-store.
  if(row.mode==='product')return revalidatedImage(request,imageTag('capture',row.id,row.version,derivative?.derivative_id||'source'),contentType,load);
  return new Response(await load(),{headers:{'Cache-Control':'private, no-store','Vary':'Cookie, Authorization','Content-Type':contentType,'X-Content-Type-Options':'nosniff'}});
 }
 // Large originals must not be proxied through a serverless response-body cap.
 // Authorization still occurs here; the private object token lasts one minute.
 if((derivative?.file.byte_size||meta.original.byte_size)>4*1024*1024){
  const ext=meta.original.mime_type==='application/pdf'?'pdf':meta.original.mime_type==='image/png'?'png':meta.original.mime_type==='image/webp'?'webp':'jpg';
  const signed=await captureDB().storage.from(EVIDENCE_BUCKET).createSignedUrl(key,60,derivative?{}:{download:`original-${row.id}.${ext}`});if(signed.error||!signed.data)throw Error('Could not authorize original download');
  return NextResponse.redirect(signed.data.signedUrl,{status:307,headers:{'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'}});
 }
 const {data,error}=await captureDB().storage.from(EVIDENCE_BUCKET).download(key);if(error||!data)throw Error('Not stored');
 return new Response(data,{headers:{'Content-Type':derivative?.file.mime_type||meta?.original.mime_type||'application/octet-stream','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; sandbox"}});
 }catch(e){return captureError(e);}}

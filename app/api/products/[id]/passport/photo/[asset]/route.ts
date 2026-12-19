import { NextResponse } from 'next/server';
import { captureCheck, deriveStoredCapture } from '@/lib/server/smart-capture';
import { passportActor as captureActor,passportDatabase as captureDB,passportLocalDB } from '@/lib/server/passport-database';
import { passportProfile } from '@/lib/server/shared-passport';
import { captureError } from '@/lib/server/capture-http';
import { AuthError } from '@/lib/server/auth';
import { EVIDENCE_BUCKET } from '@/lib/server/vision-storage';
import type { CaptureAsset } from '@/lib/smart-capture/validation';
import { imageTag, revalidatedImage } from '@/lib/server/private-image-cache';
export async function GET(request:Request,{params}:{params:Promise<{id:string;asset:string}>}){try{
 const actor=await captureActor(request),{id,asset}=await params,url=new URL(request.url),{profile,row}=await passportProfile(actor,id,url.searchParams.get('profile')||'');
 if(!profile.assets.some(a=>a.asset_id===asset&&a.kind==='image'))throw new AuthError('Photo not part of this profile.',404);
 if(passportLocalDB())return NextResponse.redirect(new URL('/visual-decomposition/kurta_front.png',request.url),{headers:{'Cache-Control':'no-store'}});
 const stored=captureCheck(await captureDB().from('capture_assets').select('*').eq('id',asset).eq('business_id',actor.businessId).eq('mode','product').eq('status','stored').maybeSingle());
 let bound=stored?.target_type==='product'&&stored.target_id===id;
 if(stored?.target_type==='draft'){
  const binding=captureCheck(await captureDB().from('product_profile_bindings').select('profile_id').eq('profile_id',row.id).eq('business_id',actor.businessId).eq('product_id',id).eq('draft_id',stored.target_id).eq('line_id',stored.line_id).maybeSingle());bound=Boolean(binding);
 }
 if(!stored||stored.removal_requested_at||!bound||stored.entity_id!==row.entity_id||stored.line_id!==row.line_id)throw new AuthError('Photo not bound to this product.',403);
 const meta=stored.metadata as CaptureAsset;if(!meta?.original.mime_type.startsWith('image/'))throw new AuthError('Image unavailable.',404);
 const view = url.searchParams.get('view');
 const purpose = view === 'display' ? 'analysis' : view;
 let derivative = ['thumbnail', 'analysis', 'oriented_source'].includes(purpose || '')
   ? meta.derivatives.find(d => d.purpose === purpose) : undefined;
 // A verified original is already the coordinate frame when its EXIF orientation is 1.
 if (view === 'oriented_source' && !derivative && stored.orientation !== 1) {
  const prepared = await deriveStoredCapture(actor, stored);
  derivative = (prepared.metadata as CaptureAsset).derivatives.find(d => d.purpose === 'oriented_source');
  if (!derivative) throw new AuthError('Preparing the upright source. Retry the photo.', 503);
 }
 // Thumbnails are served here with an ETag so a phone reuses unchanged bytes;
 // each view is still authorised above (owner decision, 18 Dec 2026).
 if(view==='thumbnail'&&derivative&&derivative.file.mime_type.startsWith('image/')&&derivative.file.byte_size<=1024*1024){
  const key=derivative.file.storage_key;
  return revalidatedImage(request,imageTag('passport',stored.id,derivative.derivative_id),derivative.file.mime_type,async()=>{
   const file=await captureDB().storage.from(EVIDENCE_BUCKET).download(key);
   if(file.error||!file.data)throw new AuthError('Photo temporarily unavailable.',503);
   return new Uint8Array(await file.data.arrayBuffer());
  });
 }
 const signed=await captureDB().storage.from(EVIDENCE_BUCKET).createSignedUrl(derivative?.file.storage_key||stored.original_path,60);
 if(signed.error||!signed.data)throw new AuthError('Photo temporarily unavailable.',503);
 return NextResponse.redirect(signed.data.signedUrl,{headers:{'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'}});
 }catch(e){return captureError(e);}}

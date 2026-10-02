import {createSupabaseBrowserClient} from '@/lib/supabase/client';
import {readJsonResponse} from '@/lib/threadflo/upload-file';
import type {CaptureTarget} from '@/lib/server/smart-capture';
export type SavedCapture={id:string;pageId:string;version:number;url:string};
const pendingUploads=new WeakMap<File,{target:string;session:Record<string,unknown>;uploaded:boolean}>();
export async function captureJSON(url:string,body?:unknown,timeoutMs?:number){
 const controller=timeoutMs?new AbortController():null;
 const timer=controller?setTimeout(()=>controller.abort(),timeoutMs):null;
 try{const response=await fetch(url,{...(body===undefined?{cache:'no-store' as const}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),...(controller?{signal:controller.signal}:{})});const result=await readJsonResponse(response);if(!response.ok)throw Error(typeof result.error==='string'?result.error:'Capture request failed');return result;}
 catch(e){if(controller?.signal.aborted)throw Error('The reading service did not respond in time. Your saved original is retained; retry or continue manually.');throw e;}
 finally{if(timer)clearTimeout(timer);}
}
/** Direct scoped upload avoids Vercel's request-body cap. Never resize this file. */
export async function saveAcquiredSource(file:File,target:CaptureTarget,page?:{pageId:string;version:number;method?:'upload'|'video_frame'|'camera_still'},options?:{deferVerification?:boolean}):Promise<SavedCapture>{
 const identity=JSON.stringify(target);let pending=pendingUploads.get(file);if(pending?.target!==identity)pending=undefined;
 if(!pending){const session=await captureJSON('/api/capture/assets',{...target,size:file.size,mime:file.type,method:page?.method||'upload',pageId:page?.pageId,version:page?.version});pending={target:identity,session,uploaded:false};pendingUploads.set(file,pending);}
 const session=pending.session;let verified=false;
 if(!pending.uploaded){const {error}=await createSupabaseBrowserClient().storage.from(String(session.bucket)).uploadToSignedUrl(String(session.path),String(session.token),file,{contentType:file.type,upsert:false});if(error){
  // A lost upload response may still mean the original reached private storage.
  try{await captureJSON(`/api/capture/assets/${session.id}`,{},20000);pending.uploaded=true;verified=true;}catch{pending.session=await captureJSON('/api/capture/assets',{...target,resumeId:session.id,size:file.size,mime:file.type,method:page?.method||'upload'});throw Error('Original upload failed. Keep this screen open and retry the retained capture.');}
 }else pending.uploaded=true;}
 if(!verified&&!options?.deferVerification)await captureJSON(`/api/capture/assets/${session.id}`,{},20000);
 pendingUploads.delete(file);
 return {id:String(session.id),pageId:String(session.pageId),version:Number(session.version),url:`/api/capture/assets/${session.id}`};
}

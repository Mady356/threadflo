import {createSupabaseBrowserClient} from '@/lib/supabase/client';
import {readJsonResponse} from '@/lib/threadflo/upload-file';
import type {CaptureTarget} from '@/lib/server/smart-capture';
export type SavedCapture={id:string;pageId:string;version:number;url:string};
export type UploadCheckpoint={target:string;session:Record<string,unknown>;uploaded:boolean;uploadUrl?:string};
const pendingUploads=new WeakMap<File,UploadCheckpoint>();
export async function captureJSON(url:string,body?:unknown,timeoutMs?:number){
 if(/^\/api\/capture\/profiles\/[^/]+$/.test(url)&&body&&typeof body==='object'&&'action'in body&&['review','correct','manual','accept_selected','accept','reject','clear'].includes(String(body.action))&&!('operationId'in body))Object.assign(body,{operationId:crypto.randomUUID()});
 const controller=timeoutMs?new AbortController():null;
 const timer=controller?setTimeout(()=>controller.abort(),timeoutMs):null;
 try{const response=await fetch(url,{...(body===undefined?{cache:'no-store' as const}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),...(controller?{signal:controller.signal}:{})});const result=await readJsonResponse(response);if(!response.ok)throw Error(typeof result.error==='string'?result.error:'Capture request failed');return result;}
 catch(e){if(controller?.signal.aborted)throw Error('The reading service did not respond in time. Your saved original is retained; retry or continue manually.');throw e;}
 finally{if(timer)clearTimeout(timer);}
}
/** Direct scoped upload avoids Vercel's request-body cap. Never resize this file. */
export async function saveAcquiredSource(file:File,target:CaptureTarget,page?:{pageId:string;version:number;method?:'upload'|'video_frame'|'camera_still'},options?:{deferVerification?:boolean;checkpoint?:UploadCheckpoint;onCheckpoint?:(checkpoint:UploadCheckpoint)=>Promise<void>}):Promise<SavedCapture>{
 const identity=JSON.stringify(target);let pending=options?.checkpoint||pendingUploads.get(file);if(pending?.target!==identity)pending=undefined;
 if(!pending){const session=await captureJSON('/api/capture/assets',{...target,size:file.size,mime:file.type,method:page?.method||'upload',pageId:page?.pageId,version:page?.version});pending={target:identity,session,uploaded:false};pendingUploads.set(file,pending);}
 await options?.onCheckpoint?.(pending);
 const session=pending.session;let verified=false;
 if(!pending.uploaded){const {error}=file.size>6*1024*1024?await import('./resumable-upload').then(m=>m.resumableCapture(file,pending!,options?.onCheckpoint)).then(()=>({error:null})).catch(error=>({error})):await createSupabaseBrowserClient().storage.from(String(session.bucket)).uploadToSignedUrl(String(session.path),String(session.token),file,{contentType:file.type,upsert:false});if(error){
  // A lost upload response may still mean the original reached private storage.
  try{await captureJSON(`/api/capture/assets/${session.id}`,{},20000);pending.uploaded=true;verified=true;}catch{pending.session=await captureJSON('/api/capture/assets',{...target,resumeId:session.id,size:file.size,mime:file.type,method:page?.method||'upload'});await options?.onCheckpoint?.(pending);throw Error('Original upload paused. The retained file can resume when this app is open.');}
 }else pending.uploaded=true;}
 await options?.onCheckpoint?.(pending);
 if(!verified&&!options?.deferVerification)await captureJSON(`/api/capture/assets/${session.id}`,{},20000);
 pendingUploads.delete(file);
 return {id:String(session.id),pageId:String(session.pageId),version:Number(session.version),url:`/api/capture/assets/${session.id}`};
}

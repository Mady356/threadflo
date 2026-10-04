import {createSupabaseBrowserClient} from '@/lib/supabase/client';
import {readJsonResponse} from '@/lib/threadflo/upload-file';
import type {CaptureTarget} from '@/lib/server/smart-capture';
import {uploadDiagnostic,type UploadDiagnostic} from './upload-diagnostics';
export type SavedCapture={id:string;pageId:string;version:number;url:string};
export type UploadCheckpoint={target:string;session:Record<string,unknown>;uploaded:boolean;uploadUrl?:string};
const pendingUploads=new WeakMap<File,UploadCheckpoint>();
export async function captureJSON(url:string,body?:unknown,timeoutMs?:number){
 if(/^\/api\/capture\/profiles\/[^/]+$/.test(url)&&body&&typeof body==='object'&&'action'in body&&['review','correct','manual','accept_selected','accept','reject','clear'].includes(String(body.action))&&!('operationId'in body))Object.assign(body,{operationId:crypto.randomUUID()});
 const controller=timeoutMs?new AbortController():null;
 const timer=controller?setTimeout(()=>controller.abort(),timeoutMs):null;
 try{const response=await fetch(url,{...(body===undefined?{cache:'no-store' as const}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),...(controller?{signal:controller.signal}:{})});let result:Record<string,unknown>;try{result=await readJsonResponse(response);}catch(e){throw Object.assign(e instanceof Error?e:Error('Capture response unreadable'),{status:response.status});}if(!response.ok)throw Object.assign(Error(typeof result.error==='string'?result.error:'Capture request failed'),{status:response.status});return result;}
 catch(e){if(controller?.signal.aborted)throw Object.assign(Error('The reading service did not respond in time. Your saved original is retained; retry or continue manually.'),{name:'TimeoutError'});throw e;}
 finally{if(timer)clearTimeout(timer);}
}
/** Direct scoped upload avoids Vercel's request-body cap. Never resize this file. */
export async function saveAcquiredSource(file:File,target:CaptureTarget,page?:{pageId:string;version:number;method?:'upload'|'video_frame'|'camera_still'},options?:{deferVerification?:boolean;checkpoint?:UploadCheckpoint;onCheckpoint?:(checkpoint:UploadCheckpoint)=>Promise<void>;onDiagnostic?:(event:UploadDiagnostic)=>void}):Promise<SavedCapture>{
 const report=(stage:UploadDiagnostic['stage'],error?:unknown,id?:unknown)=>options?.onDiagnostic?.(uploadDiagnostic(stage,error,id));
 const request=async(stage:UploadDiagnostic['stage'],url:string,body:unknown,timeout?:number)=>{try{const result=await captureJSON(url,body,timeout);report(stage,undefined,result.id);return result;}catch(error){report(stage,error);throw error;}};
 const identity=JSON.stringify(target);let pending=options?.checkpoint||pendingUploads.get(file);if(pending?.target!==identity)pending=undefined;
 // Materialize small originals before reserving/uploading. Sending a File makes
 // storage-js construct FormData; the affected phone sent that multipart body
 // with Content-Length: 0. An ArrayBuffer uses the SDK's raw-body path instead.
 // Keep the existing chunked path for large files to bound memory use.
 let body:ArrayBuffer|undefined;
 if(!pending?.uploaded&&file.size<=6*1024*1024){
  try{
   body=await file.arrayBuffer();
   if(!body.byteLength||body.byteLength!==file.size)throw Error('incomplete_bytes');
   report('read-bytes');
  }catch{
   const error=Object.assign(Error('The original photo or document could not be read completely on this device. Keep this draft and try selecting the original again.'),{name:'OriginalReadError'});
   report('read-bytes',error);throw error;
  }
 }
 if(!pending){const session=await request('reserve','/api/capture/assets',{...target,size:file.size,mime:file.type,method:page?.method||'upload',pageId:page?.pageId,version:page?.version});pending={target:identity,session,uploaded:false};pendingUploads.set(file,pending);}
 await options?.onCheckpoint?.(pending);
 let verified=false;
 for(let attempt=0;!pending.uploaded&&attempt<2;attempt++){
  const session=pending.session;
  let error:unknown;
  try{
   if(file.size>6*1024*1024)await import('./resumable-upload').then(m=>m.resumableCapture(file,pending!,options?.onCheckpoint));
   else ({error}=await createSupabaseBrowserClient().storage.from(String(session.bucket)).uploadToSignedUrl(String(session.path),String(session.token),body!,{contentType:file.type,upsert:false}));
  }catch(cause){error=cause;}
  report('upload',error,session.id);
  if(!error){pending.uploaded=true;break;}
  // A lost response is not proof of a failed upload. Verify before retrying;
  // never overwrite an original that may already have reached private storage.
  try{await request('verify',`/api/capture/assets/${session.id}`,{},20000);pending.uploaded=true;verified=true;break;}catch{}
  if(attempt===1)throw Error(uploadFailureMessage(error));
  pending.session=await request('renew','/api/capture/assets',{...target,resumeId:session.id,size:file.size,mime:file.type,method:page?.method||'upload'});
  await options?.onCheckpoint?.(pending);
 }
 const session=pending.session;
 await options?.onCheckpoint?.(pending);
 if(!verified&&!options?.deferVerification)await request('verify',`/api/capture/assets/${session.id}`,{},20000);
 pendingUploads.delete(file);
 return {id:String(session.id),pageId:String(session.pageId),version:Number(session.version),url:`/api/capture/assets/${session.id}`};
}

/** Do not expose SDK messages: they can contain signed storage URLs/tokens. */
export function uploadFailureMessage(error:unknown):string{
 const value=error&&typeof error==='object'?error as Record<string,unknown>:{};
 const status=Number(value.status)||Number(value.statusCode);
 const reason=status===401||status===403?'Storage authorization failed.':status===413?'Storage rejected the file size.':status===415?'Storage rejected the photo format.':status>=500&&status<=599?'The storage service is temporarily unavailable.':status>=400&&status<=499?`Storage rejected the upload (HTTP ${status}).`:'The browser could not complete the connection to photo storage.';
 return `${reason} Your original is retained on this device. Keep this page open and retry; if it continues, try another network. Upload reference: ${Number.isInteger(status)&&status>=400&&status<=599?status:'connection'}.`;
}

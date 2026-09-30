import {createSupabaseBrowserClient} from '@/lib/supabase/client';
import {readJsonResponse} from '@/lib/threadflo/upload-file';
import type {CaptureTarget} from '@/lib/server/smart-capture';
export type SavedCapture={id:string;pageId:string;version:number;url:string};
export async function captureJSON(url:string,body?:unknown){const response=await fetch(url,body===undefined?{cache:'no-store'}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const result=await readJsonResponse(response);if(!response.ok)throw Error(typeof result.error==='string'?result.error:'Capture request failed');return result;}
/** Direct scoped upload avoids Vercel's request-body cap. Never resize this file. */
export async function saveAcquiredSource(file:File,target:CaptureTarget,page?:{pageId:string;version:number;method?:'upload'|'video_frame'}):Promise<SavedCapture>{
 const session=await captureJSON('/api/capture/assets',{...target,size:file.size,mime:file.type,method:page?.method||'upload',pageId:page?.pageId,version:page?.version});
 const {error}=await createSupabaseBrowserClient().storage.from(String(session.bucket)).uploadToSignedUrl(String(session.path),String(session.token),file,{contentType:file.type,upsert:false});if(error)throw Error('Original upload failed. Keep this screen open and retry.');
 await captureJSON(`/api/capture/assets/${session.id}`,{});
 return {id:String(session.id),pageId:String(session.pageId),version:Number(session.version),url:`/api/capture/assets/${session.id}`};
}

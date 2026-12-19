import { isConflictCode } from "@/lib/server/conflict-code";
import {createHash} from 'node:crypto';
import {AuthError} from './auth';
import {captureAsset,captureCheck,captureDB,captureTarget,type CaptureTarget} from './smart-capture';
import type {OperationalActor} from './operational/authz';
import type {CaptureAsset} from '@/lib/smart-capture/validation';
export const selectionKey=(t:CaptureTarget)=>createHash('sha256').update(JSON.stringify([t.entity,t.targetType,t.targetId,t.lineId||null])).digest('hex');
export function sourceManifest(assets:any[]){return assets.map(x=>({id:x.id,pageId:x.page_id,version:x.version,sha256:(x.metadata as CaptureAsset).original.sha256,scan:(x.metadata as CaptureAsset).derivatives.filter(d=>d.purpose==='document_scan').at(-1)?.derivative_id||null}));}
export async function readSelection(a:OperationalActor,target:CaptureTarget){await captureTarget(a,target);return captureCheck(await captureDB().from('capture_selections').select('revision,manifest').eq('business_id',a.businessId).eq('user_id',a.userId).eq('target_key',selectionKey(target)).maybeSingle())||{revision:0,manifest:[]};}
export async function setSelection(a:OperationalActor,target:CaptureTarget,ids:string[],revision:number){
 await captureTarget(a,target);if(target.mode!=='invoice'||!Array.isArray(ids)||ids.length>8||new Set(ids).size!==ids.length||!Number.isInteger(revision)||revision<0)throw new AuthError('Invalid page selection.',400);
 const assets=await Promise.all(ids.map(id=>captureAsset(a,id)));
 if(assets.some(x=>x.status!=='stored'||x.mode!=='invoice'||x.entity_id!==target.entity||x.target_type!==target.targetType||x.target_id!==target.targetId||(x.line_id||null)!==(target.lineId||null))||new Set(assets.map(x=>x.page_id)).size!==assets.length)throw new AuthError('Use saved pages of this purchase only.',400);
 const manifest=sourceManifest(assets),result=await captureDB().rpc('set_capture_selection',{p_business:a.businessId,p_user:a.userId,p_target:selectionKey(target),p_revision:revision,p_manifest:manifest});
 if(isConflictCode(result.error?.code))throw new AuthError('This invoice was changed in another session. Reopen its saved pages before continuing.',409);
 return {revision:captureCheck(result),manifest};
}

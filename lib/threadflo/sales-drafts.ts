import {visitLabel,type SalesVisit} from "./sales-visit";
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type LocalParkedDraft={id:string;revision:number;status:"active";document:SalesVisit;updated_at:string;localOnly:true};
export type RetainedDraftState={id:string;revision:number;status:string;updated_at:string;draft_state?:string};
/** An uncertain save stays locally recoverable. Never import a foreign scope,
 * erase a malformed record, or let stale local data reopen a committed sale. */
export function localParkedDrafts(scope:string,entity:string,exclude="",query=""):LocalParkedDraft[]{
 if(typeof localStorage==="undefined")return [];
 const prefix=`threadflo:sales:v3:${scope}:`,result:LocalParkedDraft[]=[];
 try{for(let n=0;n<localStorage.length;n++){
  const key=localStorage.key(n);if(!key?.startsWith(prefix))continue;
  const keyId=key.slice(prefix.length);if(!uuid.test(keyId)||keyId===exclude)continue;
  try{
   const v=JSON.parse(localStorage.getItem(key)||"null") as SalesVisit;
   if(!v||v.id!==keyId||v.status!=="active"||v.document?.id!==keyId||v.document?.h?.company_entity_id!==entity||v.document?.h?.draft_state!=="parked"||!Array.isArray(v.document.lines)||!Number.isSafeInteger(v.revision)||v.revision<0||!Number.isFinite(Date.parse(v.updatedAt)))continue;
   const text=[visitLabel(v),v.document.h.customer_name,v.document.h.mobile].filter(Boolean).join(" ").toLocaleLowerCase();
   if(query&&!text.includes(query.toLocaleLowerCase()))continue;
   result.push({id:keyId,revision:v.revision,status:"active",document:v,updated_at:v.updatedAt,localOnly:true});
  }catch{/* Preserve the damaged entry, but never replace a verified source. */}
 }}catch{/* Storage access can fail without blocking the server worklist. */}
 return result.sort((a,b)=>Date.parse(b.updated_at)-Date.parse(a.updated_at)).slice(0,50);
}
export function unconfirmedParkedDrafts(local:LocalParkedDraft[],retained:RetainedDraftState[]){
 const byId=new Map(retained.map(row=>[row.id,row]));
 return local.filter(row=>{
  const remote=byId.get(row.id);if(!remote)return true;
  if(remote.status!=="active"||remote.revision>row.revision)return false;
  return remote.draft_state==="active" && Date.parse(row.updated_at)>Date.parse(remote.updated_at);
 });
}

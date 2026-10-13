'use client';
import {useEffect,useId,useRef,useState} from 'react';
import {captureJSON} from '@/lib/smart-capture/client';

type Preview={nextCode:string;canonicalProductId:string;linksExisting:boolean;revision:number};
export function ResolveItemColour({id,entity,onResolved}:{id:string;entity:string;onResolved:()=>void}){
 const [open,setOpen]=useState(false),[choices,setChoices]=useState<Record<string,string>>(),[colour,setColour]=useState('');
 const [preview,setPreview]=useState<Preview>(),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const pending=useRef<Record<string,unknown>|null>(null);
 const selectId=useId();
 const endpoint=`/api/colour-inventory/${id}/colour`;
 useEffect(()=>{
  if(!open)return;let live=true;setPreview(undefined);setError('');
  void captureJSON(`${endpoint}?${new URLSearchParams({entity,colour})}`).then(r=>{
   if(!live)return;if(colour)setPreview(r as unknown as Preview);else setChoices(r.choices as Record<string,string>);
  }).catch(e=>{if(live)setError(e.message);});
  return()=>{live=false;};
 },[open,endpoint,entity,colour]);
 async function save(){
  if(!preview&&!pending.current)return;
  pending.current||={entity,colour,expectedTarget:preview!.canonicalProductId,expectedCode:preview!.nextCode,revision:preview!.revision,operationId:crypto.randomUUID()};
  setBusy(true);setError('');
  try{
   const result=await captureJSON(endpoint,pending.current);pending.current=null;
   for(const productId of Array.from(new Set([id,String(result.canonicalProductId||id)])))window.dispatchEvent(new CustomEvent('passport-reviewed',{detail:{productId}}));
   onResolved();
  }catch(e){
   setError(e instanceof Error?e.message:'Could not save the colour. Retry the same save.');
   if([400,403,404,409].includes((e as {status?:number}).status||0)){pending.current=null;setPreview(undefined);}
  }finally{setBusy(false);}
 }
 if(!open)return <button className="pe-secondary" onClick={()=>setOpen(true)}>Resolve colour</button>;
 return <section className="pe-editor ci-resolve" aria-label="Resolve item colour" aria-busy={busy}>
  <h2>Resolve colour</h2><p>Check the saved photo above and choose its colour.</p>
  <label htmlFor={selectId}>Item colour</label><select id={selectId} value={colour} disabled={busy||Boolean(pending.current)||!choices} onChange={e=>{setPreview(undefined);setColour(e.target.value);}}>
   <option value="">Choose colour</option>{Object.entries(choices||{}).map(([key,label])=><option key={key} value={key}>{label}</option>)}
  </select>
  {!choices&&!error?<p>Loading colours…</p>:null}
  {colour&&!preview&&!error?<p>Checking item code…</p>:null}
  {preview?<><p>Updated item code<br/><code>{preview.nextCode}</code></p>{preview.linksExisting?<p>This colour already exists for this design. Their stock will appear together under this code. Both items’ photos and purchase history will stay available.</p>:null}</>:null}
  {error?<p role="alert">{error} {!pending.current?<button onClick={onResolved}>Reload item</button>:null}</p>:null}
  <button className="pe-primary" disabled={busy||(!preview&&!pending.current)} onClick={()=>void save()}>{busy?'Saving colour…':pending.current?'Retry colour save':'Confirm colour'}</button>
  <button className="pe-link" disabled={busy} onClick={()=>{if(pending.current)onResolved();else setOpen(false);}}>{pending.current?'Reload item':'Cancel'}</button>
 </section>;
}

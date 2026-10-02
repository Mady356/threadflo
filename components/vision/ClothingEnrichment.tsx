"use client";
import {useCallback,useEffect,useRef,useState} from 'react';
import {captureJSON,saveAcquiredSource} from '@/lib/smart-capture/client';
import type {CaptureTarget} from '@/lib/server/smart-capture';
import type {ClothingProfile} from '@/lib/smart-capture/generated/clothing-profile';
import {ClothingStructure} from './ClothingStructure';
import {ManualClothingDetail} from './ManualClothingDetail';
import {ClothingSuggestions} from './ClothingSuggestions';
import {currentViews} from '@/lib/smart-capture/views';
import vocabulary from '@/lib/smart-capture/contracts/clothing-vocabulary.v1.json';
import {visionButton,visionInput} from './DocumentCapture';

export function ClothingEnrichment({target,name,profileId,onProfile,onPhoto,initialRole='overview'}:{target:CaptureTarget;name:string;profileId?:string;onProfile:(id:string)=>void;onPhoto:(url:string)=>void;initialRole?:string}){
 const [profile,setProfile]=useState<ClothingProfile|null>(null),[category,setCategory]=useState(/kurta/i.test(name)?'kurta':/saree|sari/i.test(name)?'saree':'unknown');
 const [role,setRole]=useState(initialRole),[componentId,setComponentId]=useState('main'),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [run,setRun]=useState(''),[lastRun,setLastRun]=useState(''),[stage,setStage]=useState(''),[failed,setFailed]=useState(false),[stages,setStages]=useState<Array<{id:string;status:string;error?:string}>>([]);
 const [pollKey,setPollKey]=useState(0);
 const latest=useRef(profile);latest.current=profile;const busyRef=useRef(busy);busyRef.current=busy;
 function received(p:ClothingProfile){setProfile(old=>old?.profile_id===p.profile_id&&old.revision>p.revision?old:p);}
 const reload=useCallback(async(id:string,resume=false)=>{const r=await captureJSON(`/api/capture/profiles/${id}`);received(r.profile as ClothingProfile);if(resume&&r.run){const job=r.run as {id:string;status:string};setLastRun(job.id);if(['queued','processing','failed'].includes(job.status)){setRun(job.id);setFailed(job.status==='failed');}}},[]);
 useEffect(()=>{if(profileId)void reload(profileId,true).catch(e=>setError(e.message));},[profileId,reload]);
 async function begin(){const r=await captureJSON('/api/capture/profiles',{...target,category});const p=r.profile as ClothingProfile;received(p);onProfile(p.profile_id);return p;}
 async function suggest(p:ClothingProfile,retry=false){const r=await captureJSON(retry?`/api/capture/runs/${run}`:'/api/capture/runs',retry?{}:{assetIds:currentViews(p).map(a=>a.asset_id),profileId:p.profile_id});setRun(String(r.id));setLastRun(String(r.id));setStage(String(r.stage));setFailed(false);setPollKey(n=>n+1);}
 async function upload(file:File){setBusy(true);setError('');try{
  const p=profile||await begin(),asset=await saveAcquiredSource(file,target);
  const r=await captureJSON(`/api/capture/profiles/${p.profile_id}`,{action:'attach',revision:p.revision,assetId:asset.id,role,componentId:p.components.some(c=>c.component_id===componentId)?componentId:p.components[0].component_id});
  const saved=r.profile as ClothingProfile;received(saved);onPhoto(asset.url);setRun('');setFailed(false);setStages([]);setLastRun('');setStage('photo_saved');
  try{await suggest(saved);}catch{setError('Photo saved. Analysis could not start; retry saved views or enter details manually.');setFailed(true);}
 }catch(e){setError(e instanceof Error?e.message:'Photo failed to save');if(profile)await reload(profile.profile_id).catch(()=>undefined);}finally{setBusy(false);}}
 useEffect(()=>{
  if(!run)return;let cancelled=false,timer:ReturnType<typeof setTimeout>;
  const poll=async()=>{try{
   const r=await captureJSON(`/api/capture/runs/${run}`);if(cancelled)return;
   setStage(String(r.stage));const result=r.result as {stages?:Array<{id:string;status:string;error?:string}>}|undefined;setStages(result?.stages||[]);
   if(latest.current&&!busyRef.current&&r.current_profile_revision!==latest.current.revision)await reload(latest.current.profile_id);
   if(cancelled)return;
   if(r.status==='completed'){setRun('');setFailed(false);return;}
   if(r.status==='stale'){setRun('');setFailed(false);setError('The photos changed. Previous suggestions remain in history; analyse the current views.');return;}
   if(r.status==='failed'){setFailed(true);setError('Photo saved. Some analysis failed; available details can still be reviewed. Retry saved views or continue manually.');return;}
  }catch{if(!cancelled){setFailed(true);setError('Photo saved. Cannot check progress right now; reopen or retry status.');}return;}
  if(!cancelled)timer=setTimeout(()=>void poll(),1800);
  };void poll();return()=>{cancelled=true;clearTimeout(timer);};
 },[run,pollKey,reload]);
 async function review(body:Record<string,unknown>){if(!latest.current)return false;setBusy(true);setError('');try{const p=latest.current;const r=await captureJSON(`/api/capture/profiles/${p.profile_id}`,{revision:p.revision,...body});received(r.profile as ClothingProfile);return true;}catch(e){setError(e instanceof Error?e.message:'Review not saved');await reload(latest.current.profile_id).catch(()=>undefined);return false;}finally{setBusy(false);}}
 const component=profile?.components.find(c=>c.component_id===componentId)||profile?.components[0];
 const roles=component?.category==='saree'?['overview','body_detail','border_detail','pallu','blouse_piece','label']:['overview','front','back','material_detail','label'];
 const caption=failed?'Photo saved · analysis needs attention':stage==='photo_saved'?'Photo saved':stage==='waiting_for_worker'||stage==='asset_saved'?'Photo saved · waiting for analysis':stage==='review_required'?'Analysis finished · review suggested details':stage?'Photo saved · analysing details…':'';
 return <details open className="min-w-0 max-w-full rounded-xl border p-3"><summary className="min-h-11 font-semibold">Item photos & suggested details</summary><div className="grid min-w-0 grid-cols-1 gap-3 pt-3">
  <p className="text-sm">{name||'This item'} · {target.targetType==='draft'?'This purchase line only':'Exact item only'}. You can return to the purchase and save at any time.</p>
  {error?<p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm">{error}</p>:null}
  {!profile?<label>Item category<select className={visionInput} value={category} onChange={e=>setCategory(e.target.value)}>{Object.keys(vocabulary.category_regions).map(c=><option key={c} value={c}>{c.replaceAll('_',' ')}</option>)}</select></label>:null}
  <label className={visionButton}>{busy?'Saving…':profile?.assets.length?'Add or replace photo':'Add item photo'}<input aria-label="Add garment view" type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} className="sr-only" onChange={e=>{const f=e.target.files?.[0];if(f)void upload(f);e.target.value='';}}/></label>
  {caption?<p role="status" className="text-sm">{caption}</p>:null}
  {run&&!failed?<button type="button" className={visionButton} disabled={busy} onClick={()=>{setBusy(true);void captureJSON(`/api/capture/runs/${run}`,{action:'cancel'}).then(()=>{setRun('');setStage('photo_saved');}).catch(e=>setError(e.message)).finally(()=>setBusy(false));}}>Stop analysis · keep photo</button>:null}
  {profile?<>
   <div className="flex flex-wrap gap-2">{currentViews(profile).map(a=><a className="w-20 text-xs" key={a.asset_id} href={`/api/capture/assets/${a.asset_id}`} target="_blank" rel="noreferrer"><img className="aspect-square w-20 rounded object-contain bg-gray-50" src={`/api/capture/assets/${a.asset_id}?view=thumbnail`} alt={a.roles.join(', ')}/>{a.roles.join(', ')}</a>)}</div>
   {!run||failed?<button type="button" className={visionButton} disabled={busy||!profile.assets.length} onClick={()=>{setBusy(true);void suggest(profile,failed&&Boolean(run)).catch(e=>setError(e.message)).finally(()=>setBusy(false));}}>{failed?'Retry saved views':'Suggest visible details'}</button>:null}
   {profile.observations.length?<ClothingSuggestions profile={profile} busy={busy} review={review}/>:<p className="text-sm">{run?'Suggestions will appear here as they become available.':'Add a photo to prefill reviewable details, or enter them manually.'} Missing details are not treated as absent.</p>}
   <ManualClothingDetail profile={profile} onSaved={received}/>
   <details className="min-w-0 rounded-xl border p-3"><summary className="min-h-11 text-sm font-semibold">Inspect breakdown & photo options</summary>
    <p className="text-xs">Raw masks and model scores are evidence, not accepted catalogue facts. Keep photos of different colourways separate.</p>
    <label>Component<select className={visionInput} value={component?.component_id} onChange={e=>{setComponentId(e.target.value);setRole('overview');}}>{profile.components.map(c=><option key={c.component_id} value={c.component_id}>{c.label}</option>)}</select></label>
    <label>Photo role<select className={visionInput} value={role} onChange={e=>setRole(e.target.value)}>{roles.map(r=><option key={r}>{r}</option>)}</select></label>
    {stages.map((s,i)=><p className="text-xs" key={`${s.id}-${i}`}>{s.id.replaceAll('_',' ')}: {s.status.replaceAll('_',' ')}{s.error?' · needs attention':''}</p>)}
    {lastRun?<a className="text-sm underline" href={`/api/capture/runs/${lastRun}/breakdown`} target="_blank" rel="noreferrer">Open raw evidence and provenance</a>:null}
    <ClothingStructure profile={profile} onSaved={p=>{received(p);setRun('');setFailed(false);setStage('');}}/>
   </details>
  </>:<button type="button" className={visionButton} disabled={busy} onClick={()=>{setBusy(true);void begin().catch(e=>setError(e.message)).finally(()=>setBusy(false));}}>Enter details without a photo</button>}
 </div></details>;
}

"use client";
import {useCallback,useEffect,useRef,useState} from 'react';
import {captureJSON} from '@/lib/smart-capture/client';
import {retainProductPhoto,uploadProductPhoto,noteProductResultObserved} from '@/lib/passport/photo-upload';
import {useAuth} from '@/lib/auth';
import {purchasePhotos} from '@/lib/threadflo/purchase-photo-outbox';
import {useAnalysisStatus} from '@/lib/passport/use-analysis-status';
import type {AnalysisStatus} from '@/lib/passport/use-analysis-status';
import {photoProgress} from '@/lib/passport/photo-progress';
import type {CaptureTarget} from '@/lib/server/smart-capture';
import type {ClothingProfile} from '@/lib/smart-capture/generated/clothing-profile';
import {ClothingStructure} from './ClothingStructure';
import {ManualClothingDetail} from './ManualClothingDetail';
import {ClothingSuggestions} from './ClothingSuggestions';
import {CapDesignReview} from './CapDesignReview';
import {currentViews,analysisViews,mainPhoto} from '@/lib/smart-capture/views';
import vocabulary from '@/lib/smart-capture/contracts/clothing-vocabulary.v1.json';
import {visionButton,visionInput} from './DocumentCapture';
import {CategorySuggestion} from '@/components/passport/CategorySuggestion';
import {VisualEvidenceReview} from './VisualEvidenceReview';
import {GuidedProductCamera} from './GuidedProductCamera';
import {captureRole,isDesignDetail} from '@/lib/smart-capture/photo-purpose';
import type {CapturePurpose,PhotoQuality} from '@/lib/smart-capture/photo-quality';

export function ClothingEnrichment({target,name,profileId,onProfile,onPhoto,beforeUpload,initialRole='overview'}:{target:CaptureTarget;name:string;profileId?:string;onProfile:(id:string)=>void;onPhoto:(url:string)=>void;beforeUpload?:()=>Promise<void>;initialRole?:string}){
 const auth=useAuth(),photoScope=`clothing-photo:${auth.user?.id}:${auth.user?.businessId}:${target.entity}:${target.targetId}:${target.lineId}`;
 const [profile,setProfile]=useState<ClothingProfile|null>(null),[category,setCategory]=useState('unknown');
 const [role,setRole]=useState(initialRole),[componentId,setComponentId]=useState('main'),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [run,setRun]=useState(''),[lastRun,setLastRun]=useState(''),[stage,setStage]=useState(''),[failed,setFailed]=useState(false),[stages,setStages]=useState<Array<{id:string;status:string;error?:string}>>([]);
 const [pollKey,setPollKey]=useState(0);
 const [retained,setRetained]=useState(false);
 const [cameraOpen,setCameraOpen]=useState(false),[hasDetail,setHasDetail]=useState(false);
 const [analysisState,setAnalysisState]=useState<AnalysisStatus|null>(null);
 const latest=useRef(profile);latest.current=profile;const busyRef=useRef(busy);busyRef.current=busy;
 function received(p:ClothingProfile){setProfile(old=>old?.profile_id===p.profile_id&&old.revision>p.revision?old:p);}
 const reload=useCallback(async(id:string,resume=false)=>{const r=await captureJSON(`/api/capture/profiles/${id}`);received(r.profile as ClothingProfile);if(resume&&r.run){const job=r.run as AnalysisStatus;setAnalysisState(job);setLastRun(job.id);setStage(job.stage||'');if(['queued','processing','failed'].includes(job.status)){setRun(job.id);setFailed(job.status==='failed');}}},[]);
 useEffect(()=>{if(profileId)void reload(profileId,true).catch(e=>setError(e.message));},[profileId,reload]);
 async function begin(){const r=await captureJSON('/api/capture/profiles',{...target,category});const p=r.profile as ClothingProfile;received(p);onProfile(p.profile_id);return p;}
 async function suggest(p:ClothingProfile,retry=false){const r=await captureJSON(retry?`/api/capture/runs/${run}`:'/api/capture/runs',retry?{}:{assetIds:analysisViews(p).map(a=>a.asset_id),profileId:p.profile_id});setAnalysisState(r as AnalysisStatus);setRun(String(r.id));setLastRun(String(r.id));setStage(String(r.stage));setFailed(false);setPollKey(n=>n+1);}
 async function upload(file:File,purpose:CapturePurpose,quality:PhotoQuality){setError('');
  const component=profile?.components.find(c=>c.component_id===componentId)||profile?.components.find(c=>c.role==='primary');
  const row=await retainProductPhoto(file,target,{category,role:purpose==='design_detail'&&role.endsWith('_detail')?role:captureRole(purpose,role),componentId:component?.component_id,makeMain:false,capturePurpose:purpose,captureQuality:quality},photoScope);
  if(purpose==='design_detail')setHasDetail(true);setRetained(true);
  void (async()=>{try{
  await beforeUpload?.();
  const saved=await uploadProductPhoto(row);
  if(!isDesignDetail(row)&&!profile?.assets.length)onPhoto(saved.asset!.url);onProfile(saved.productPhoto!.profileId!);
  await reload(saved.productPhoto!.profileId!,true);
  setRetained(false);setRun(saved.productPhoto!.runId!);setFailed(false);setStages([]);setLastRun(saved.productPhoto!.runId!);setStage('waiting_for_worker');
 }catch(e){setRetained(true);setError(e instanceof Error?e.message:'Saved on device. Upload needs retry.');}})();}
 async function retryPhotos(){setBusy(true);setError('');try{
  await beforeUpload?.();
  for(const row of (await purchasePhotos(photoScope)).filter(r=>r.status!=='stored')){
   const saved=await uploadProductPhoto(row);if(!isDesignDetail(row)&&!latest.current?.assets.length)onPhoto(saved.asset!.url);onProfile(saved.productPhoto!.profileId!);await reload(saved.productPhoto!.profileId!,true);
  }
  setRetained(false);
 }catch(e){setError(e instanceof Error?e.message:'Photo attachment needs attention.');}finally{setBusy(false);}}
 useEffect(()=>{
  let active=true;
  void purchasePhotos(photoScope).then(async rows=>{
   if(active)setHasDetail(rows.some(isDesignDetail));
   for(const row of rows.filter(r=>r.status==='pending')){
    try{const saved=await uploadProductPhoto(row);if(active){if(!isDesignDetail(row)&&!latest.current?.assets.length)onPhoto(saved.asset!.url);onProfile(saved.productPhoto!.profileId!);await reload(saved.productPhoto!.profileId!,true);}}
    catch(e){if(active){setRetained(true);setError(e instanceof Error?e.message:'Photo attachment needs attention.');}}
   }
   if(active&&rows.some(r=>r.status==='failed')){setRetained(true);setError('A retained photo needs another try. Retry without selecting it again.');}
  }).catch(e=>{if(active)setError(e.message);});
  return()=>{active=false;};
  // Resume only on exact identity changes, not on parent editor rerenders.
  // eslint-disable-next-line react-hooks/exhaustive-deps
 },[photoScope,reload]);
 useAnalysisStatus(run,r=>{
  setAnalysisState(r);
  if(r.status==='completed')void noteProductResultObserved(photoScope,run).catch(()=>undefined);
  setStage(r.stage);setStages(r.result?.stages||[]);
  if(latest.current&&!busyRef.current&&r.current_profile_revision!==latest.current.revision)void reload(latest.current.profile_id).catch(e=>setError(e.message));
  const partial=r.result?.stages?.some(s=>s.status==='failed');
  if(r.status==='failed'||(r.status==='completed'&&partial)){setFailed(true);setError('Photo saved. Some analysis failed; available details can still be reviewed. Retry saved views or continue manually.');}
  else if(['completed','cancelled','stale'].includes(r.status)){setRun('');setFailed(false);if(r.status==='stale')setError('The photos changed. Previous suggestions remain in history; analyse the current views.');}
 },e=>setError(e.message),pollKey);
 async function review(body:Record<string,unknown>){if(!latest.current)return false;setBusy(true);setError('');try{const p=latest.current;const r=await captureJSON(`/api/capture/profiles/${p.profile_id}`,{revision:p.revision,...body});received(r.profile as ClothingProfile);return true;}catch(e){setError(e instanceof Error?e.message:'Review not saved');await reload(latest.current.profile_id).catch(()=>undefined);return false;}finally{setBusy(false);}}
 const component=profile?.components.find(c=>c.component_id===componentId)||profile?.components[0];
 const roles=component?.category==='saree'?['overview','body_detail','border_detail','pallu','blouse_piece','label']:['overview','front','back','material_detail','label'];
 const capPhoto=profile && mainPhoto(profile);
 const caption=failed?'Photo saved · analysis needs attention':stage==='photo_saved'?'Photo saved':stage==='waiting_for_worker'||stage==='asset_saved'?'Photo saved · waiting for analysis':stage==='review_required'?'Analysis finished · review suggested details':stage?'Photo saved · analysing details…':'';
 return <details open className="min-w-0 max-w-full rounded-xl border p-3"><summary className="min-h-11 font-semibold">Item photos & suggested details</summary><div className="grid min-w-0 grid-cols-1 gap-3 pt-3">
  <p className="text-sm">{name||'This item'} · {target.targetType==='draft'?'This purchase line only':'Exact item only'}. You can return to the purchase and save at any time.</p>
  {error?<p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm">{error}</p>:null}
  {retained?<button type="button" className={visionButton} disabled={busy} onClick={()=>void retryPhotos()}>Retry retained photos</button>:null}
  {!profile?<label>Item category<select className={visionInput} value={category} onChange={e=>setCategory(e.target.value)}>{Object.keys(vocabulary.category_regions).map(c=><option key={c} value={c}>{c.replaceAll('_',' ')}</option>)}</select></label>:null}
  <button type="button" className={visionButton} disabled={busy} onClick={()=>setCameraOpen(true)}>{profile?.assets.length?'Add photo':'Add item photo'}</button>
  {cameraOpen?<GuidedProductCamera key={photoScope} context={name||'Item photo'} purpose={role.endsWith('_detail')?'design_detail':'overview'} offerDetail={role==='overview'&&!hasDetail&&!profile?.assets.some(a=>a.roles.some(r=>r.endsWith('_detail')))} onClose={()=>setCameraOpen(false)} onDone={()=>setCameraOpen(false)} onRetain={upload}/>:null}
  {analysisState?<div role="status" className="rounded-xl border bg-slate-50 p-3 text-sm"><strong>{photoProgress(analysisState).title}</strong><p>{photoProgress(analysisState).detail}</p>{stages.length&&['owner','admin'].includes(auth.user?.role||'')?<ol className="mt-2 space-y-1">{stages.map((s,i)=><li key={`${s.id}-${i}`}>{s.status==='completed'?'✓ ':s.status==='processing'?'◌ ':''}{s.id.replaceAll('_',' ')} · {s.status.replaceAll('_',' ')}</li>)}</ol>:null}</div>:caption?<p role="status" className="text-sm">{caption}</p>:null}
  {run&&!failed?<button type="button" className={visionButton} disabled={busy} onClick={()=>{setBusy(true);void captureJSON(`/api/capture/runs/${run}`,{action:'cancel'}).then(()=>{setRun('');setAnalysisState({id:run,status:'cancelled',stage:'photo_saved'});setStage('photo_saved');}).catch(e=>setError(e.message)).finally(()=>setBusy(false));}}>Stop analysis · keep photo</button>:null}
  {profile?<>
   {capPhoto && <CapDesignReview key={profile.profile_id+capPhoto.asset_id} profile={profile} assetId={capPhoto.asset_id} editable refresh={()=>reload(profile.profile_id)}/>}
   <CategorySuggestion profile={profile} onChanged={()=>void reload(profile.profile_id)}/>
   <div className="flex flex-wrap gap-2">{currentViews(profile).map(a=><a className="w-20 text-xs" key={a.asset_id} href={`/api/capture/assets/${a.asset_id}`} target="_blank" rel="noreferrer"><img className="aspect-square w-20 rounded object-contain bg-gray-50" src={`/api/capture/assets/${a.asset_id}?view=thumbnail`} alt={a.roles.join(', ')}/>{a.roles.join(', ')}</a>)}</div>
   {!run||failed?<button type="button" className={visionButton} disabled={busy||!profile.assets.length} onClick={()=>{setBusy(true);void suggest(profile,failed&&Boolean(run)).catch(e=>setError(e.message)).finally(()=>setBusy(false));}}>{failed?'Retry saved views':'Suggest visible details'}</button>:null}
   {profile.observations.length?<ClothingSuggestions profile={profile} busy={busy} review={review}/>:<p className="text-sm">{run?'Suggestions will appear here as they become available.':'Add a photo to prefill reviewable details, or enter them manually.'} Missing details are not treated as absent.</p>}
   <ManualClothingDetail profile={profile} onSaved={received}/>
   {['owner','admin'].includes(auth.user?.role||'')&&profile.visual_evidence?.length?<VisualEvidenceReview profile={profile} onSaved={received}/>:null}
   <details className="min-w-0 rounded-xl border p-3"><summary className="min-h-11 text-sm font-semibold">Photo options</summary>
    <p className="text-xs">Choose the photo role and keep different colourways separate.</p>
    <label>Component<select className={visionInput} value={component?.component_id} onChange={e=>{setComponentId(e.target.value);setRole('overview');}}>{profile.components.map(c=><option key={c.component_id} value={c.component_id}>{c.label}</option>)}</select></label>
    <label>Photo role<select className={visionInput} value={role} onChange={e=>setRole(e.target.value)}>{roles.map(r=><option key={r}>{r}</option>)}</select></label>
    {['owner','admin'].includes(auth.user?.role||'')?stages.map((s,i)=><p className="text-xs" key={`${s.id}-${i}`}>{s.id.replaceAll('_',' ')}: {s.status.replaceAll('_',' ')}{s.error?' · needs attention':''}</p>):null}
    {lastRun&&['owner','admin'].includes(auth.user?.role||'')?<a className="text-sm underline" href={`/api/capture/runs/${lastRun}/breakdown`} target="_blank" rel="noreferrer">Open raw evidence and provenance</a>:null}
    <ClothingStructure profile={profile} onSaved={p=>{received(p);setRun('');setFailed(false);setStage('');}}/>
   </details>
  </>:<button type="button" className={visionButton} disabled={busy} onClick={()=>{setBusy(true);void begin().catch(e=>setError(e.message)).finally(()=>setBusy(false));}}>Enter details without a photo</button>}
 </div></details>;
}

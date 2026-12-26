"use client";
import {useState} from 'react';
import type {ClothingProfile,Observation} from '@/lib/smart-capture/generated/clothing-profile';
import vocabulary from '@/lib/smart-capture/contracts/clothing-vocabulary.v1.json';
import {visionButton,visionInput} from './DocumentCapture';
import {currentViews,stableJSON} from '@/lib/smart-capture/views';
import {noteInWords} from '@/lib/threadflo/photo-details';

export function currentSuggestions(profile:ClothingProfile){
 const selected=new Map<string,string>(),rejected=new Set<string>(),key=(o:Observation)=>JSON.stringify([o.target,o.attribute_key]);
 for(const e of profile.review_events){const k=JSON.stringify([e.target,e.attribute_key]);if(e.action==='accept')selected.set(k,e.observation_id!);if(e.action==='clear')selected.delete(k);if(e.action==='reject')rejected.add(e.observation_id!);}
 const live=new Set(currentViews(profile).map(a=>a.asset_id)),latest=new Map<string,Observation>();
 for(const o of profile.observations){
  const evidence=o.evidence_ids.map(id=>profile.evidence.find(e=>e.evidence_id===id));
  const oldPhoto=evidence.some(e=>e&&'asset_id'in e&&e.asset_id&&!live.has(e.asset_id));
  const previouslyCleared=profile.review_events.some(e=>e.action==='clear'&&JSON.stringify([e.target,e.attribute_key])===key(o)&&e.at>=o.created_at);
  if(!rejected.has(o.observation_id)&&!oldPhoto&&!previouslyCleared)latest.set(key(o)+stableJSON(o.value),o);
 }
 for(const o of profile.observations)if(selected.get(key(o))===o.observation_id)latest.set(key(o)+stableJSON(o.value),o);
 return {rows:Array.from(latest.values()).sort((a,b)=>Number(selected.get(key(b))===b.observation_id)-Number(selected.get(key(a))===a.observation_id)),selected:new Set(selected.values())};
}
type Review=(body:Record<string,unknown>)=>Promise<boolean>;
function Candidate({profile,observation:o,accepted,busy,checked,onCheck,review}:{profile:ClothingProfile;observation:Observation;accepted:boolean;busy:boolean;checked:boolean;onCheck:(checked:boolean)=>void;review:Review}){
 const [edit,setEdit]=useState(false),[evidence,setEvidence]=useState(false),[value,setValue]=useState<unknown>(o.value);
 const definition=vocabulary.attributes.find(a=>a.key===o.attribute_key),options=definition&&'values'in definition?definition.values:[];
 const label=definition?.label||o.attribute_key,component=profile.components.find(c=>c.component_id===o.target.component_id),region=component?.region_slots.find(r=>r.region_id===o.target.region_id);
 const display=(v:unknown):string=>Array.isArray(v)?v.map(display).join(', '):typeof v==='string'?v.replaceAll('_',' '):JSON.stringify(v);
 return <article className="grid min-w-0 gap-2 rounded-xl border bg-white p-3" data-testid="clothing-suggestion">
  <div className="flex items-start justify-between gap-2"><div><p className="text-sm font-semibold">{label}</p><p className="text-xs">{region?.label||component?.label} · {accepted?'Reviewed':'Suggested — please check'}</p></div>{!accepted?<input aria-label={`Select ${label}`} type="checkbox" checked={checked} disabled={busy} onChange={e=>onCheck(e.target.checked)}/>:null}</div>
  {edit&&options?.length?definition?.value_type==='enum_list'?<div className="grid grid-cols-2 gap-2">{options.map(v=><label className="flex min-h-11 items-center gap-2 text-sm" key={v}><input type="checkbox" checked={Array.isArray(value)&&value.includes(v)} onChange={e=>setValue(e.target.checked?[...(Array.isArray(value)?value:[]),v]:(Array.isArray(value)?value:[]).filter(x=>x!==v))}/>{display(v)}</label>)}</div>:<select aria-label={`Edit ${label}`} className={visionInput} value={String(value)} onChange={e=>setValue(e.target.value)}>{options.map(v=><option key={v} value={v}>{display(v)}</option>)}</select>:<p className="break-words text-base">{o.availability==='value'?display(o.value):o.availability.replaceAll('_',' ')}</p>}
  {o.raw_text?<p className="text-xs text-slate-600">{noteInWords(o.raw_text)}</p>:null}
  <p className="text-xs">{o.basis.replaceAll('_',' ')}{o.producer.kind==='model'?' · Not independently verified':''}</p>
  <div className="flex flex-wrap gap-2">{edit?<><button type="button" className={visionButton} disabled={busy} onClick={()=>void review({action:'correct',observationId:o.observation_id,value}).then(ok=>{if(ok)setEdit(false)})}>Save correction</button><button type="button" className={visionButton} onClick={()=>setEdit(false)}>Cancel edit</button></>:<>{!accepted?<button type="button" className={visionButton} disabled={busy} onClick={()=>void review({action:'accept',observationId:o.observation_id})}>Accept</button>:null}{options?.length&&o.availability==='value'?<button type="button" className={visionButton} disabled={busy} onClick={()=>setEdit(true)}>Edit</button>:null}<button type="button" className={visionButton} disabled={busy} onClick={()=>void review({action:accepted?'clear':'reject',observationId:o.observation_id})}>{accepted?'Clear selection':'Reject'}</button></>}<button type="button" className={visionButton} onClick={()=>setEvidence(!evidence)}>View evidence</button></div>
  {evidence?o.evidence_ids.map(id=>{const e=profile.evidence.find(x=>x.evidence_id===id);if(!e||!('asset_id'in e)||!e.asset_id)return null;const box='bbox'in e?e.bbox:null;return <div key={id}><div className="relative"><img className="h-auto w-full rounded-lg" src={`/api/capture/assets/${e.asset_id}`} alt={`Source for ${label}`}/>{box?<span className="pointer-events-none absolute border-2 border-blue-600 bg-blue-400/10" style={{left:`${box.x*100}%`,top:`${box.y*100}%`,width:`${box.width*100}%`,height:`${box.height*100}%`}}/>:null}</div><p className="break-words text-xs">{box?'Candidate evidence region—not a verified garment part.':'Whole-photo evidence; precise localisation unavailable.'}</p></div>}):null}
 </article>;
}
export function ClothingSuggestions({profile,busy,review}:{profile:ClothingProfile;busy:boolean;review:Review}){
 const {rows,selected}=currentSuggestions(profile),[checked,setChecked]=useState<string[]>([]),[all,setAll]=useState(false);
 const pending=rows.filter(o=>!selected.has(o.observation_id));const valid=checked.filter(id=>pending.some(o=>o.observation_id===id));
 return <section className="grid min-w-0 gap-3"><h3 className="font-semibold">{pending.length?`${pending.length} suggested details`:'Reviewed item details'}</h3><p className="text-xs">Photo analysis prefills candidates only. Nothing is accepted automatically; saving the purchase does not accept these details.</p>
 {rows.slice(0,all?rows.length:6).map(o=><Candidate key={o.observation_id} profile={profile} observation={o} accepted={selected.has(o.observation_id)} busy={busy} checked={valid.includes(o.observation_id)} onCheck={v=>setChecked(ids=>v?[...ids,o.observation_id]:ids.filter(id=>id!==o.observation_id))} review={review}/>)}
 {rows.length>6?<button type="button" className={visionButton} onClick={()=>setAll(!all)}>{all?'Show fewer details':`Show all ${rows.length} details`}</button>:null}
 {valid.length?<button type="button" className={visionButton} disabled={busy} onClick={()=>void review({action:'accept_selected',observationIds:valid}).then(ok=>{if(ok)setChecked([])})}>Accept {valid.length} selected details</button>:null}
 <details><summary className="min-h-11 text-sm">Previous proposals & review history</summary><p className="text-xs">{profile.observations.length} observations · {profile.review_events.length} review decisions. Historical evidence is retained.</p>{profile.observations.map(o=><p className="break-words text-xs" key={o.observation_id}>{o.attribute_key}: {JSON.stringify(o.value)} · {profile.review_events.filter(e=>e.observation_id===o.observation_id).at(-1)?.action||'unreviewed'}</p>)}</details>
 </section>;
}

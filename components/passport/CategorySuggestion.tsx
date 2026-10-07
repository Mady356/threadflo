"use client";
import {useEffect,useState} from 'react';
import {captureJSON} from '@/lib/smart-capture/client';
import type {ClothingProfile} from '@/lib/smart-capture/generated/clothing-profile';
import vocabulary from '@/lib/smart-capture/contracts/clothing-vocabulary.v1.json';
export function CategorySuggestion({profile,onChanged}:{profile:ClothingProfile;onChanged:()=>void}){
 const [suggestions,setSuggestions]=useState<string[]>([]),[error,setError]=useState(''),[busy,setBusy]=useState(false),[choice,setChoice]=useState(''),[kept,setKept]=useState(false);
 useEffect(()=>{let active=true;if(profile.catalogue_kind!=='unknown'){setSuggestions([]);return;}
 void captureJSON(`/api/capture/profiles/${profile.profile_id}/category`).then(r=>{if(active)setSuggestions(Array.from(new Set((r.suggestions as {category:string}[]).map(s=>s.category))));}).catch(()=>{});
 return()=>{active=false;};},[profile.profile_id,profile.revision,profile.catalogue_kind]);
 if(profile.catalogue_kind!=='unknown')return null;
 async function confirm(category:string,manual=false){setBusy(true);setError('');try{await captureJSON(`/api/capture/profiles/${profile.profile_id}/category`,{category,manual,revision:profile.revision,operationId:crypto.randomUUID()});onChanged();}catch(e){setError(e instanceof Error?e.message:'Category review failed');}finally{setBusy(false);}}
 return <section className="rounded-xl border p-3 text-sm"><strong>Category · Not confirmed</strong><p>Colours and visible patterns remain available while category is unknown.</p>
 {suggestions.map(category=><div key={category}><span>Possible {category} · Suggested</span><button className="pp-link min-h-11" disabled={busy} onClick={()=>void confirm(category)}>Use {category}</button></div>)}
 <label>Choose category<select className="min-h-11 rounded border p-2" value={choice} onChange={e=>setChoice(e.target.value)}><option value="">Choose…</option>{Object.keys(vocabulary.category_regions).filter(c=>c!=='unknown').map(c=><option key={c}>{c}</option>)}</select></label>
 <button className="pp-link min-h-11" disabled={busy||!choice} onClick={()=>void confirm(choice,true)}>Use chosen category</button>
 <button className="pp-link min-h-11" onClick={()=>setKept(true)}>Keep unknown</button>{kept?<p>Category remains unknown. Photo analysis is still available.</p>:null}{error?<p role="alert">{error}</p>:null}</section>;
}

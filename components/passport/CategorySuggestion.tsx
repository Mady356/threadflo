"use client";
import {useEffect,useState} from 'react';
import {captureJSON} from '@/lib/smart-capture/client';
import type {ClothingProfile} from '@/lib/smart-capture/generated/clothing-profile';
export function CategorySuggestion({profile,onChanged}:{profile:ClothingProfile;onChanged:()=>void}){
 const [suggestions,setSuggestions]=useState<string[]>([]),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 useEffect(()=>{let active=true;if(profile.catalogue_kind!=='unknown'){setSuggestions([]);return;}
 void captureJSON(`/api/capture/profiles/${profile.profile_id}/category`).then(r=>{if(active)setSuggestions(Array.from(new Set((r.suggestions as {category:string}[]).map(s=>s.category))));}).catch(()=>{});
 return()=>{active=false;};},[profile.profile_id,profile.revision,profile.catalogue_kind]);
 if(!suggestions.length)return null;
 return <section className="rounded-xl border p-3 text-sm"><strong>Suggested product category</strong><p>Confirm the category to review compatible details. This does not change the product code or claim that every part is visible.</p>{suggestions.map(category=><button className="pp-link min-h-11" disabled={busy} key={category} onClick={()=>{setBusy(true);setError('');void captureJSON(`/api/capture/profiles/${profile.profile_id}/category`,{category,revision:profile.revision,operationId:crypto.randomUUID()}).then(onChanged).catch(e=>setError(e.message)).finally(()=>setBusy(false));}}>Confirm {category}</button>)}{error?<p role="alert">{error}</p>:null}</section>;
}

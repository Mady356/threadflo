"use client";
import {useEffect,useState} from 'react';
import {useAuth} from '@/lib/auth';
import {captureJSON} from '@/lib/smart-capture/client';

function Data({title,value}:{title:string;value:unknown}){return <details className="rounded-xl border p-3"><summary className="min-h-11 font-semibold">{title}</summary><pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words text-xs">{JSON.stringify(value,null,2)}</pre></details>;}
export default function ProductAnalysisPage(){
 const auth=useAuth(),allowed=['owner','admin'].includes(auth.user?.role||'');
 const [product,setProduct]=useState(''),[profile,setProfile]=useState(''),[asset,setAsset]=useState(''),[run,setRun]=useState('');
 const [trace,setTrace]=useState<any>(null),[readiness,setReadiness]=useState<unknown>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 async function inspect(values:{product:string;profile:string;asset:string;run:string}){
  setBusy(true);setError('');setTrace(null);
  try{const q=new URLSearchParams(Object.entries(values).filter(([,v])=>v));const result=await captureJSON(`/api/internal/product-analysis?${q}`,undefined,60000);setTrace(result);}
  catch(e){setError(e instanceof Error?e.message:'Trace unavailable');}finally{setBusy(false);}
 }
 useEffect(()=>{if(!allowed)return;const q=new URLSearchParams(window.location.search);const v={product:q.get('product')||'',profile:q.get('profile')||'',asset:q.get('asset')||'',run:q.get('run')||''};setProduct(v.product);setProfile(v.profile);setAsset(v.asset);setRun(v.run);if(v.product)void inspect(v);
 void captureJSON('/api/internal/product-capture-readiness').then(setReadiness).catch(()=>setReadiness({status:'Unavailable; environment readiness is not verified'}));
 },[allowed]);
 if(!allowed)return <main className="p-6"><h1>Product analysis</h1><p>Owner or administrator access required.</p></main>;
 const query=trace?new URLSearchParams({product:trace.product.id,...(trace.profile?{profile:trace.profile.id}:{}),...(trace.run?{run:trace.run.id}:{}),...(trace.selectedAsset?{asset:trace.selectedAsset}:{})}):null;
 return <main className="mx-auto grid max-w-5xl gap-4 p-4"><a href="/more">← More</a><h1 className="text-2xl font-semibold">Product analysis · Internal diagnostics</h1><p>Read-only trace. Opening this page never runs a model or changes product data.</p>
  <form className="grid gap-3 rounded-xl border p-4 sm:grid-cols-2" onSubmit={e=>{e.preventDefault();void inspect({product,profile,asset,run});}}>{[['Product ID or exact code',product,setProduct],['Profile ID (optional)',profile,setProfile],['Asset ID (optional)',asset,setAsset],['Capture run ID (optional)',run,setRun]].map(([label,value,set])=><label className="grid gap-1" key={label as string}>{label as string}<input className="min-h-11 rounded border p-2" value={value as string} onChange={e=>(set as (v:string)=>void)(e.target.value)}/></label>)}<button className="min-h-11 rounded bg-slate-700 px-4 text-white" disabled={busy||!product}>{busy?'Loading trace…':'Inspect saved analysis'}</button></form>
  {error?<p role="alert">{error}</p>:null}
  <Data title="Worker readiness · schema 040/041, heartbeat and queue" value={readiness}/>
  {trace?<><section className="rounded-xl border p-4"><h2 className="text-xl">{trace.product.code} · {trace.product.title}</h2><ul>{trace.failureCategories.map((reason:string)=><li key={reason}>{reason}</li>)}</ul>{!trace.failureCategories.length?<p>No failure identified in the stored trace. This is not an accuracy assessment.</p>:null}<p>Selected source: {trace.selectedAsset||'none'} · Run: {trace.run?.id||'none'} · Worker: {trace.worker?.status||'no job'}</p>{trace.run?<a className="underline" href={`/more/vision-lab?${query}`}>Open exact saved analysis in Vision Lab</a>:null}</section>
   <Data title="Product, branch and profile scope" value={{product:trace.product,business:trace.business,profile:trace.profile,profiles:trace.profiles}}/>
   <Data title="Media · attachment, main photo, availability and exact analysis inputs" value={trace.media}/>
   <Data title="Capture run and worker claim" value={{run:trace.run,worker:trace.worker,readiness:trace.readiness}}/>
   <Data title="Model stages · classical, SAM, DINO and Qwen" value={trace.modelStages}/>
   <section className="grid gap-2"><h2 className="text-xl">Where did the value go?</h2><p>{trace.mappingEvaluation}</p>{trace.mappings?.map((m:any,i:number)=><p className="rounded border p-3 text-sm break-words" key={i}>{m.explanation}</p>)}</section>
   <Data title="Mapping snapshot as persisted by worker" value={trace.storedMapping}/>
   <Data title="Canonical observations, evidence and human review history" value={trace.canonical}/>
   <Data title="Resolver · exact ProductKnowledge" value={trace.knowledge}/>
   <Data title="Product Detail · reviewed / suggested / unknown projection" value={trace.projection}/>
  </>:null}
 </main>;
}

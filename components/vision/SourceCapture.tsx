"use client";
import {useEffect,useRef,useState} from 'react';
import dynamic from 'next/dynamic';
import {captureJSON,saveAcquiredSource,type SavedCapture} from '@/lib/smart-capture/client';
import type {CaptureTarget} from '@/lib/server/smart-capture';
import {visionButton} from './DocumentCapture';
import type {Quad} from '@/lib/smart-capture/scanner';
import type {CameraMethod} from './LivePageScanner';
import {PageCorners} from './PageCorners';
const LivePageScanner=dynamic(()=>import('./LivePageScanner').then(m=>m.LivePageScanner),{ssr:false});
export type CapturePage=SavedCapture&{mime:string;name:string;scan?:string;warning?:string};
type Pending={files:File[];method:'upload'|CameraMethod;corners:Quad|null};
const pageKey=(pages:CapturePage[])=>JSON.stringify(pages.map(p=>[p.id,p.scan||null]));
export function SourceCapture({target,initial=[],onPages,onResult,onRun,runId:restoredRun,onBusy,onReadStart}:{target:CaptureTarget;initial?:CapturePage[];onPages:(pages:CapturePage[])=>void;onResult:(result:Record<string,unknown>)=>void;onRun?:(id:string)=>void;runId?:string;onBusy?:(busy:boolean)=>void;onReadStart?:()=>void}){
 const [editing,setEditing]=useState<string|null>(null),[pages,setPages]=useState(initial),[busy,setBusy]=useState(false),[camera,setCamera]=useState(false),[retake,setRetake]=useState<string|null>(null),[error,setError]=useState(''),[run,setRun]=useState(restoredRun||''),[stage,setStage]=useState(''),[failed,setFailed]=useState(false),[pollKey,setPollKey]=useState(0),[pending,setPending]=useState<Pending|null>(null);
 const latest=useRef({pages,onPages,onResult,onRun,onBusy,target});latest.current={pages,onPages,onResult,onRun,onBusy,target};const alive=useRef(true),lock=useRef(false),revision=useRef<number|null>(null),runSources=useRef(pageKey(initial));
 const targetKey=JSON.stringify(target);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[targetKey]);
 useEffect(()=>{const unsafe=busy||Boolean(pending);latest.current.onBusy?.(unsafe);const guard=(e:BeforeUnloadEvent)=>{if(unsafe){e.preventDefault();e.returnValue='';}};window.addEventListener('beforeunload',guard);return()=>window.removeEventListener('beforeunload',guard);},[busy,pending]);
 async function selection(next:CapturePage[]){if(revision.current===null){const current=await captureJSON('/api/capture/selection',{action:'read',target});const remote=current.manifest as {id:string;scan?:string}[];if(Number(current.revision)>0&&JSON.stringify(remote.map(p=>[p.id,p.scan||null]))!==pageKey(initial))throw Error('Saved pages changed in another session. Reopen the purchase before changing its pages.');revision.current=Number(current.revision);}
  const saved=await captureJSON('/api/capture/selection',{target,revision:revision.current,assetIds:next.map(p=>p.id)});revision.current=Number(saved.revision);
 }
 function localPages(next:CapturePage[]){if(!alive.current)return;setPages(next);latest.current.pages=next;latest.current.onPages(next);setRun('');setFailed(false);setStage('sources_uploaded');latest.current.onRun?.('');}
 async function commit(next:CapturePage[]){await selection(next);localPages(next);}
 async function add(files:File[],method:Pending['method']='upload',corners:Quad|null=null){
  if(lock.current)return;lock.current=true;setBusy(true);setError('');setPending({files,method,corners});const owner=targetKey;
  try{if(files.length+latest.current.pages.length-(retake?1:0)>8)throw Error('Choose up to eight page photos.');let next=[...latest.current.pages];
   if([...next.filter(p=>p.pageId!==retake),...files].some(p=>('type'in p?p.type:p.mime)==='application/pdf')&&next.length+files.length-(retake?1:0)>1)throw Error('Use one complete PDF or separate page photos.');
   for(let i=0;i<files.length;i++){const file=files[i],old=next.find(p=>p.pageId===retake);const saved=await saveAcquiredSource(file,target,old?{pageId:old.pageId,version:old.version+1,method}:{pageId:crypto.randomUUID(),version:1,method});
    if(!alive.current||JSON.stringify(latest.current.target)!==owner)return;
    const page:CapturePage={...saved,mime:file.type,name:file.name};
    if(corners){try{const processed=await captureJSON(`/api/capture/assets/${saved.id}/perspective`,{corners});page.scan=String((processed.metadata as {derivatives:{derivative_id:string}[]}).derivatives.at(-1)!.derivative_id);}catch{page.warning='Original uploaded; automatic crop unavailable. Adjust corners or keep for manual review.';}}
    else if(method!=='upload')page.warning='Page edges could not be confirmed. Retake or keep the full original for manual review.';
    next=old?next.map(p=>p.pageId===old.pageId?page:p):[...next,page];
    // Keep the uploaded source linked to the draft even if manifest persistence fails.
    localPages(next);setPending(i+1<files.length?{files:files.slice(i+1),method,corners}:null);await selection(next);
   }setRetake(null);
  }catch(e){if(alive.current)setError(e instanceof Error?e.message:'Upload failed. The local capture has not been safely saved.');}finally{lock.current=false;if(alive.current)setBusy(false);}
 }
 async function analyse(retry=false,scope='all'){if(lock.current)return;lock.current=true;setBusy(true);setError('');onReadStart?.();try{await selection(latest.current.pages);const result=await captureJSON(retry?`/api/capture/runs/${run}`:'/api/capture/runs',retry?{}:{assetIds:latest.current.pages.map(p=>p.id),selectionRevision:revision.current,scope,requestId:scope==='transport'?crypto.randomUUID():undefined});if(!alive.current)return;runSources.current=pageKey(latest.current.pages);setFailed(false);setRun(String(result.id));latest.current.onRun?.(String(result.id));setStage(String(result.stage));setPollKey(n=>n+1);}catch(e){if(alive.current)setError(e instanceof Error?e.message:'Could not start reading');}finally{lock.current=false;if(alive.current)setBusy(false);}}
 useEffect(()=>{if(!run)return;let stopped=false,timer:ReturnType<typeof setTimeout>|undefined;const poll=async()=>{try{const row=await captureJSON(`/api/capture/runs/${run}`);if(stopped)return;setStage(String(row.stage));
   if(row.status==='completed'){setRun('');if(runSources.current===pageKey(latest.current.pages))latest.current.onResult(row.result as Record<string,unknown>);else setError('Pages changed. Read the current selection again.');return;}
   if(row.status==='stale'){setRun('');setFailed(false);latest.current.onRun?.('');setError('Sources changed. Read the current selection again.');return;}
   if(row.status==='failed'){setError(String(row.error||'Reading failed.'));setFailed(true);return;}
  }catch(e){if(!stopped){setError(e instanceof Error?e.message:'Could not check progress');setFailed(true);}return;}if(!stopped)timer=setTimeout(()=>void poll(),1800);};void poll();return()=>{stopped=true;if(timer)clearTimeout(timer);};},[run,pollKey]);
 const mutate=(next:CapturePage[])=>{setBusy(true);void commit(next).catch(e=>setError(e.message)).finally(()=>setBusy(false));};
 return <section className="grid min-w-0 gap-3" aria-label="Source-preserving invoice capture">
  {error?<p role="alert" className="rounded-lg bg-amber-50 p-3">{error} {pages.length?'Previously uploaded originals are retained.':'No source has been saved yet.'}</p>:null}
  {pending&&!busy?<div className="grid gap-2"><p>Captured locally only. Keep this screen open to retry; this capture cannot survive closing the page.</p><button className={visionButton} onClick={()=>void add(pending.files,pending.method,pending.corners)}>Retry upload</button><button className={visionButton} onClick={()=>setPending(null)}>Discard unsaved capture</button></div>:null}
  {camera?<LivePageScanner busy={busy||Boolean(pending)} onCapture={(file,corners,method)=>add([file],method,corners)} onClose={()=>{setCamera(false);setRetake(null);if(latest.current.pages.length)void analyse();}}/>:<><div className="flex flex-wrap gap-2"><button className={visionButton} disabled={busy||Boolean(pending)} onClick={()=>setCamera(true)}>Scan page</button><label className={visionButton}>Upload photo / PDF<input aria-label="Upload original invoice" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" multiple disabled={busy||Boolean(pending)} className="sr-only" onChange={e=>{void add(Array.from(e.target.files||[]));e.target.value='';}}/></label></div><p className="text-xs">Private originals · up to 25 MB each, 50 MB per analysis · one PDF (up to 30 pages) or up to 8 photos</p></>}
  {editing?<PageCorners id={editing} onClose={()=>setEditing(null)} onSaved={()=>{void captureJSON(`/api/capture/assets/${editing}?metadata=1`).then(r=>{const scan=(r.metadata as {derivatives:{purpose:string;derivative_id:string}[]}).derivatives.filter(d=>d.purpose==='document_scan').at(-1)?.derivative_id;mutate(latest.current.pages.map(p=>p.id===editing?{...p,scan}:p));}).catch(e=>setError(e.message));}}/>:null}
  <div className="flex min-w-0 gap-2 overflow-x-auto py-2" aria-label="Scanned pages">{pages.map((p,i)=><details key={p.pageId} className="w-40 shrink-0 rounded-xl border p-2"><summary className="text-sm">{p.mime!=='application/pdf'?<img className="h-24 w-full object-contain" src={`${p.url}?view=${p.scan?'document_scan':'thumbnail'}`} alt={`Scanned page ${i+1}`}/>:null}Page {i+1} · version {p.version} · Original saved</summary><div className="grid gap-2 pt-2"><a href={p.url} target="_blank" rel="noreferrer">Open original</a>{p.warning?<p className="text-xs">{p.warning}</p>:null}{p.mime!=='application/pdf'?<button className={visionButton} disabled={busy} onClick={()=>setEditing(p.id)}>Adjust corners / compare</button>:null}<button className={visionButton} disabled={busy||i===0} onClick={()=>{const next=[...pages];[next[i-1],next[i]]=[next[i],next[i-1]];mutate(next);}}>Move up</button><button className={visionButton} disabled={busy||p.mime==='application/pdf'} onClick={()=>{setRetake(p.pageId);setCamera(true);}}>Retake</button><button className={visionButton} disabled={busy} onClick={()=>mutate(pages.filter(x=>x.id!==p.id))}>Remove</button></div></details>)}</div>
  {stage?<p role="status">{stage==='waiting_for_worker'?'Uploaded and queued — processing can continue after closing.':stage.replaceAll('_',' ')} · No stock or accounts posted</p>:null}
  {!camera?<div className="flex flex-wrap gap-2"><button className={visionButton} disabled={busy||Boolean(pending)||!pages.length||Boolean(run&&!failed)} onClick={()=>void analyse(failed)}>{busy?'Saving…':failed?'Retry saved sources':'Read selected pages'}</button><button className={visionButton} disabled={busy||Boolean(pending)||!pages.length||Boolean(run&&!failed)} onClick={()=>void analyse(false,'transport')}>Read transport details again</button></div>:null}
 </section>;
}

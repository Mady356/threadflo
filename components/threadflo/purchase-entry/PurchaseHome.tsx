"use client";
import {useCallback,useEffect,useRef,useState} from 'react';
import dynamic from 'next/dynamic';
import {useRouter} from 'next/navigation';
import {Camera,FileText,MoreVertical,Pencil,Search,ChevronRight,LoaderCircle,X,ListChecks} from 'lucide-react';
import {useWorkspaceBootstrap} from '@/lib/workspace-bootstrap';
import {getFunctionsForUser} from '@/lib/function-access';
import {useAuth} from '@/lib/auth';
import {newPurchaseHref,savedPurchases} from '@/lib/threadflo/purchase-drafts';
import {mergePurchaseRecords,type PurchaseRecord} from '@/lib/threadflo/purchase-worklist';
import {invoiceProgressLabel,purchaseMatches,type InvoiceProgress} from '@/lib/threadflo/purchase-home';
import {DiscardDraft} from './DiscardDraft';
import {PurchaseItemSearch} from './PurchaseItemSearch';
import {captureJSON} from '@/lib/smart-capture/client';
import {readCache,writeCache} from '@/lib/client-cache';
import {money} from '../ui';
import './purchase-entry.css';
import './purchase-home.css';
import './purchase-journey.css';
const BulkDiscardDrafts=dynamic(()=>import('./PurchaseListActions').then(m=>m.BulkDiscardDrafts));
const ReversePurchaseDialog=dynamic(()=>import('./PurchaseListActions').then(m=>m.ReversePurchaseDialog));
type Stage='draft'|'received'|'posted';
export function PurchaseHome(){
 const auth=useAuth(),bootstrap=useWorkspaceBootstrap();
 if(bootstrap.error)return <p role="alert">{bootstrap.error}<button onClick={bootstrap.retry}>Retry</button></p>;
 if(auth.status!=='authenticated'||!bootstrap.data?.activeEntityId)return <section className="tf-nav-pending" role="status"><h1>Purchase</h1><p>Opening purchases…</p><div/><div/><div/></section>;
 return <PurchaseHomeContent key={`${bootstrap.data.business.id}:${bootstrap.data.user.id}:${bootstrap.data.activeEntityId}`}/>;
}
function PurchaseHomeContent(){
 const auth=useAuth(),bootstrap=useWorkspaceBootstrap(),router=useRouter(),workspace=bootstrap.data!;
 const entity=workspace.activeEntityId,scope=`${workspace.business.id}:${workspace.user.id}:${entity}`,base=`threadflo:draft:v1:${scope}:pe`,uiKey=`threadflo:purchase-home:${scope}`;
 const [filter,setFilter]=useState<Stage>('draft'),[offset,setOffset]=useState(0),[next,setNext]=useState<number|null>(null),[records,setRecords]=useState<PurchaseRecord[]>([]),[counts,setCounts]=useState<Partial<Record<Stage,number>>>({});
 const [loading,setLoading]=useState(true),[error,setError]=useState(''),[refresh,setRefresh]=useState(0),[menu,setMenu]=useState<string|null>(null),[discard,setDiscard]=useState<PurchaseRecord|null>(null);
 const [searchOpen,setSearchOpen]=useState(false),[query,setQuery]=useState(''),[search,setSearch]=useState(''),[ready,setReady]=useState(false);
 const [cleanup,setCleanup]=useState<{draft_id:string;key:string;status:string}[]>([]),[cleanupBusy,setCleanupBusy]=useState(false),[deletePending,setDeletePending]=useState(false);
 const [selecting,setSelecting]=useState(false),[selected,setSelected]=useState<string[]>([]),[bulk,setBulk]=useState<PurchaseRecord[]|null>(null),[reversing,setReversing]=useState<string|null>(null),[notice,setNotice]=useState(''),[runs,setRuns]=useState<Record<string,InvoiceProgress>>({});
 const removed=useRef(new Set<string>()),navigating=useRef(false),scroll=useRef(0),restoreScroll=useRef(false),container=useRef<HTMLElement>(null);
 const canWrite=getFunctionsForUser(auth.user?.role).includes('purchase_entry');
 const [opening,setOpening]=useState('');
 useEffect(()=>{try{const state=JSON.parse(sessionStorage.getItem(uiKey)||'null');if(state){if(['draft','received','posted'].includes(state.filter))setFilter(state.filter);setQuery(state.query||'');setSearch(state.query||'');setSearchOpen(Boolean(state.query));scroll.current=Number(state.scroll)||0;restoreScroll.current=true;}}catch{/* An invalid view preference must not block purchases. */}setReady(true);},[uiKey]);
 useEffect(()=>{const timer=setTimeout(()=>{setOffset(0);setSearch(query.trim());},250);return()=>clearTimeout(timer);},[query]);
 useEffect(()=>{if(!ready)return;try{sessionStorage.setItem(uiKey,JSON.stringify({filter,query,scroll:scroll.current}));}catch{/* Preferences are optional. */}},[uiKey,filter,query,ready]);
 function navigate(href:string){if(navigating.current)return;navigating.current=true;setOpening(href.includes('source=photo')?'Opening camera…':href.includes('source=document')?'Opening upload…':'Opening purchase…');const pane=container.current?.closest('.tf-main') as HTMLElement|null;try{sessionStorage.setItem(uiKey,JSON.stringify({filter,query,scroll:pane?.scrollTop||window.scrollY}));}catch{}router.push(href);}
 useEffect(()=>{if(!opening)return;const timer=setTimeout(()=>{navigating.current=false;setOpening('');setNotice('Still on Purchase. Tap again to retry opening.');},12000);return()=>clearTimeout(timer);},[opening]);
 useEffect(()=>{const resume=()=>{navigating.current=false;if(document.visibilityState==='visible')setRefresh(n=>n+1);};window.addEventListener('focus',resume);window.addEventListener('pageshow',resume);return()=>{window.removeEventListener('focus',resume);window.removeEventListener('pageshow',resume);};},[]);
 const removeRecord=useCallback((id:string)=>{removed.current.add(id);setRecords(rows=>rows.filter(r=>r.id!==id));setSelected(ids=>ids.filter(value=>value!==id));setCounts(values=>({...values,draft:undefined}));},[]);
 useEffect(()=>{if(!ready)return;let active=true;const controller=new AbortController();setLoading(true);setError('');let local:PurchaseRecord[]=[];
  try{local=savedPurchases(localStorage,base).map(d=>({id:d.doc.id,key:d.key,doc:d.doc,stage:'draft' as const,savedAt:d.savedAt,href:d.href,local:true})).filter(r=>!removed.current.has(r.id));if(!offset)setRecords(local.filter(r=>!search||purchaseMatches(r.doc.h,r.id,search)));}catch{setError('Device drafts unavailable.');}
  // First page without a search: show the last result for this branch at once, then refresh.
  const cacheKey=!offset&&!search?`purchase-home:${scope}:${filter}`:'';
  const applyBody=(b:any)=>{
   const remote:PurchaseRecord[]=[...b.drafts.map((d:any)=>({id:d.document.id,key:d.draft_key,doc:d.document,stage:'draft',savedAt:Number(d.saved_at),itemCount:d.item_count,href:`/purchase/purchase-entry?draft=${encodeURIComponent(d.document.id)}`})),...b.receipts.map((r:any)=>({id:r.draft_id,doc:r.document,stage:r.stage,savedAt:Date.parse(r.received_at),itemCount:r.item_count,href:`/r/${r.purchase_id}`}))];
   const hidden=[...Array.from(removed.current),...b.discarded,...(b.resolved||[]).filter((id:string)=>!remote.some(r=>r.id===id))];
   const locals=local.filter(r=>!search||purchaseMatches(r.doc.h,r.id,search));
   setRecords(previous=>mergePurchaseRecords(offset?previous:locals,remote,hidden));setNext(b.next??null);setCleanup(b.cleanup||[]);
   if(!search&&!offset)setCounts(values=>({...values,[filter]:b.next==null?mergePurchaseRecords(locals,remote,hidden).filter(r=>r.stage===filter).length:undefined}));
  };
  const cached=readCache<any>(cacheKey);
  if(cached){applyBody(cached);setLoading(false);}
  void fetch('/api/purchase-invoices/worklist',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({entity,stage:filter,offset,localIds:local.map(r=>r.id),search}),cache:'no-store',signal:controller.signal}).then(async response=>{const b=await response.json();if(!response.ok){if(active&&(response.status===401||response.status===403))setRecords([]);throw Error(b.error||'Couldn’t load purchases.');}if(!active)return;
   writeCache(cacheKey,b);applyBody(b);
   for(const row of local)if(b.discarded.includes(row.id)&&row.key)localStorage.removeItem(row.key);
  }).catch(e=>{if(active){setError(e.message);setCounts(values=>({...values,[filter]:undefined}));}}).finally(()=>{if(active)setLoading(false);});
  return()=>{active=false;controller.abort();};
 },[base,entity,refresh,offset,filter,ready,search,scope]);
 useEffect(()=>{if(loading||!restoreScroll.current)return;restoreScroll.current=false;const pane=container.current?.closest('.tf-main') as HTMLElement|null;if(pane)pane.scrollTop=scroll.current;else window.scrollTo(0,scroll.current);},[loading]);
 const runIds=records.filter(r=>r.stage===filter&&r.doc.h.capture_run&&r.doc.h.capture_run!==r.doc.h.capture_applied_run).map(r=>String(r.doc.h.capture_run)).sort().join(',');
 useEffect(()=>{if(!runIds)return;let active=true;const controller=new AbortController(),states:Record<string,InvoiceProgress>={};let timer:ReturnType<typeof setTimeout>;
  async function poll(){if(document.visibilityState==='visible'){
   const ids=runIds.split(',').filter(id=>!states[id]||invoiceProgressLabel(states[id]).busy);let cursor=0;
   await Promise.all(Array.from({length:Math.min(3,ids.length)},async()=>{while(active&&cursor<ids.length){const id=ids[cursor++];try{const response=await fetch(`/api/capture/runs/${encodeURIComponent(id)}`,{signal:controller.signal,cache:'no-store'});if(!response.ok)throw Error('Unavailable');const row=await response.json();states[id]={status:row.status,stage:row.stage,started_at:row.started_at,created_at:row.created_at,asset_ids:row.asset_ids};}catch{if(active)states[id]={status:'unavailable'};}if(active)setRuns(current=>({...current,[id]:states[id]}));}}));
  }if(active)timer=setTimeout(()=>void poll(),15000);}
  void poll();return()=>{active=false;controller.abort();clearTimeout(timer);};
 },[runIds,refresh]);
 const done=useCallback(()=>{if(discard)removeRecord(discard.id);setDiscard(null);setMenu(null);},[discard,removeRecord]);
 const rows=records.filter(r=>r.stage===filter),toggle=(id:string)=>setSelected(ids=>ids.includes(id)?ids.filter(value=>value!==id):[...ids,id]);
 return <section ref={container} className="pe-home pe-design ph-home">
  <header className="ph-brand"><div className="pe-wordmark">thread<span>flo</span></div><select aria-label="Current business location" value={entity} onChange={e=>bootstrap.setActiveEntityId(e.target.value)}>{workspace.entities.map(e=><option key={e.id} value={e.id}>{e.name}</option>)}</select></header>
  <h1>Purchase</h1>
  <PurchaseItemSearch entity={entity}/>
  {opening?<div className="ph-opening" role="status"><LoaderCircle className="pe-spin"/>{opening}</div>:null}
  <div className="ph-list-heading"><h2>Purchases</h2><button aria-label="Search purchases" aria-expanded={searchOpen} onClick={()=>setSearchOpen(value=>!value)}><Search size={19}/></button>{canWrite&&filter==='draft'?<button aria-label="Select drafts" aria-pressed={selecting} onClick={()=>{setSelecting(value=>!value);setSelected([]);setMenu(null);}}><ListChecks size={19}/></button>:null}</div>
  {searchOpen?<div className="ph-search-bar ph-purchase-search"><Search size={17}/><input aria-label="Search purchases" placeholder="Supplier or invoice reference" maxLength={100} autoFocus value={query} onChange={e=>setQuery(e.target.value)}/><button aria-label="Close purchase search" onClick={()=>{setSearchOpen(false);setQuery('');}}><X size={16}/></button></div>:null}
  <div className="pe-tabs" role="tablist" aria-label="Purchase state">{(['draft','received','posted'] as const).map(f=><button key={f} role="tab" aria-selected={filter===f} onClick={()=>{setFilter(f);setOffset(0);setMenu(null);setSelected([]);setSelecting(false);}}>{f==='draft'?'Drafts':f==='received'?'Received':'Posted'}{counts[f]!==undefined?` ${counts[f]}`:''}</button>)}</div>
  {selecting?<div className="pe-bulk-toolbar"><button className="pe-link" onClick={()=>{setSelecting(false);setSelected([]);}}>Cancel selection</button><button className="pe-link" onClick={()=>setSelected(rows.filter(r=>r.key).map(r=>r.id))}>Select all shown</button><button className="pe-danger" disabled={!selected.length} onClick={()=>setBulk(rows.filter(r=>selected.includes(r.id)&&r.key))}>Delete selected ({selected.length})</button></div>:null}
  {error?<div className="ph-empty" role="alert">Couldn’t load purchases.<button className="pe-link" onClick={()=>setRefresh(n=>n+1)}>Retry</button></div>:null}
  {notice?<p role="status" className="pe-notice">{notice}</p>:null}
  {cleanup.length?<p className="pe-notice" role="status">Photo cleanup pending for {cleanup.length} deleted draft(s).<button disabled={cleanupBusy} onClick={()=>{setCleanupBusy(true);void Promise.all(cleanup.filter(r=>r.key).map(async r=>{const result=await captureJSON('/api/purchase-invoices/discard',{id:r.draft_id,key:r.key,deletePhotos:true});if((result.cleanup as {status?:string})?.status==='completed')setCleanup(rows=>rows.filter(x=>x.draft_id!==r.draft_id));})).catch(e=>setError(e.message)).finally(()=>setCleanupBusy(false));}}>Check / retry cleanup</button></p>:null}
  {loading?<p className="ph-loading" role="status">Loading purchases…</p>:null}
  {deletePending?<p className="pe-notice" role="status">Deleting draft…</p>:null}
  {!loading&&!error&&!rows.length?<div className="ph-empty">{search?'No matching purchases.':filter==='draft'?<>No purchases yet.<small>Scan an invoice, upload one, or enter manually to get started.</small></>:filter==='received'?'No received purchases yet.':'No posted purchases yet.'}</div>:null}
  <div className="pe-records">{rows.map(r=>{const h=r.doc.h,processing=r.stage==='draft'&&h.capture_run&&h.capture_run!==h.capture_applied_run,run=runs[String(h.capture_run)],progress=invoiceProgressLabel(run),checks=r.doc.reviewHolds?.length||0;return <article className={`pe-record ${processing?'ph-processing':''}`} key={r.id}>
   {selecting&&r.stage==='draft'?<input className="pe-select-draft" type="checkbox" aria-label={`Select ${h.bill_no||'unnumbered invoice'}`} disabled={!r.key} checked={selected.includes(r.id)} onChange={()=>toggle(r.id)}/>:null}
   {processing&&progress.busy?<LoaderCircle aria-label="Invoice processing" className="ph-spinner" size={24}/>:null}
   <button disabled={deletePending&&discard?.id===r.id} className="pe-record-main" onClick={()=>selecting&&r.key?toggle(r.id):navigate(r.href)}><strong>{processing?progress.label:String(h.supplier_name||'Supplier not identified')}</strong><small>{processing?<>{run?.asset_ids?.length?`${run.asset_ids.length} source${run.asset_ids.length===1?'':'s'} · `:''}{run?.started_at?`Started ${new Date(run.started_at).toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit'})}`:'Open saved draft'}</>:<>{String(h.bill_no||'Invoice number not read')} · {new Date(r.savedAt).toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric'})}{typeof r.doc.sourceTotal==='number'?` · ${money(r.doc.sourceTotal)}`:''}</>}</small></button>
   {checks&&!processing?<span className="ph-checks">{checks} to check</span>:null}
   {!selecting?<><button className="ph-open" aria-label={`Open ${h.bill_no||'purchase'}`} onClick={()=>navigate(r.href)}><ChevronRight size={18}/></button>{canWrite?<button disabled={deletePending} className="ph-row-actions" aria-label="Purchase actions" onClick={()=>setMenu(menu===r.id?null:r.id)}><MoreVertical size={16}/></button>:null}</>:null}
   {menu===r.id&&!deletePending?<div className="pe-record-menu"><button onClick={()=>navigate(r.href)}>Open purchase</button>{r.doc.sourceUrl?<a href={r.doc.sourceUrl} target="_blank" rel="noreferrer">View invoice</a>:null}{r.stage==='draft'&&r.key&&canWrite?<button className="pe-destructive" onClick={()=>setDiscard(r)}>Delete draft</button>:r.stage!=='draft'&&canWrite?<button className="pe-destructive" onClick={()=>{setReversing(String(r.doc.recordId||h.purchase_id||r.href.split('/').pop()||r.id));setMenu(null);}}>Cancel / reverse invoice</button>:null}</div>:null}
  </article>;})}</div>
  {next!==null?<button className="pe-link" disabled={loading} onClick={()=>setOffset(next)}>Load more purchases</button>:null}
  <div className="ph-start-actions"><button className="ph-start-primary" disabled={!canWrite||Boolean(opening)} onClick={()=>navigate(newPurchaseHref('photo'))}><Camera/><span>Scan invoice</span></button><button disabled={!canWrite||Boolean(opening)} onClick={()=>navigate(newPurchaseHref('document'))}><FileText/><span>Upload</span></button><button disabled={!canWrite||Boolean(opening)} onClick={()=>navigate(newPurchaseHref('manual'))}><Pencil/><span>Enter manually</span></button></div>
  {discard?.key?<DiscardDraft draftKey={discard.key} id={discard.id} label={String(discard.doc.h.bill_no||'Unnumbered invoice')} onClose={()=>setDiscard(null)} onDone={done} onPendingChange={setDeletePending}/>:null}
  {bulk?<BulkDiscardDrafts records={bulk} onRemoved={removeRecord} onClose={()=>{setBulk(null);setRefresh(n=>n+1);}}/>:null}
  {reversing?<ReversePurchaseDialog purchaseId={reversing} onClose={()=>setReversing(null)} onDone={()=>setNotice('Invoice reversed. Original invoice and payments remain in purchase history.')}/>:null}
 </section>;
}

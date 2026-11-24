"use client";
import { useStoreRecordRefresh } from "@/lib/use-store-record-refresh";
import {useCallback,useEffect,useRef,useState} from 'react';
import dynamic from 'next/dynamic';
import {useRouter} from 'next/navigation';
import {Camera,Search,MoreVertical,ChevronRight,LoaderCircle} from 'lucide-react';
import {PrototypeIcon} from '../PrototypeIcon';
import {useWorkspaceBootstrap} from '@/lib/workspace-bootstrap';
import {getFunctionsForUser} from '@/lib/function-access';
import {useAuth} from '@/lib/auth';
import {newPurchaseHref,savedPurchases} from '@/lib/threadflo/purchase-drafts';
import {mergePurchaseRecords,type PurchaseRecord} from '@/lib/threadflo/purchase-worklist';
import {invoiceProgressLabel,type InvoiceProgress} from '@/lib/threadflo/purchase-home';
import {DiscardDraft} from './DiscardDraft';
import {captureJSON} from '@/lib/smart-capture/client';
import {readCache,writeCache} from '@/lib/client-cache';
import {money,Sheet} from '../ui';
import {HomeHeader,RecordList,PrimaryActionBar} from '../foundation';
import {ApprovedIcon} from '../ApprovedIcon';
import './purchase-entry.css';
import './purchase-home.css';
import './purchase-journey.css';
import '../more.css';
const ReversePurchaseDialog=dynamic(()=>import('./PurchaseListActions').then(m=>m.ReversePurchaseDialog));
const ProductCodeScannerDialog=dynamic(()=>import('@/components/os/ProductCodeScannerDialog').then(m=>m.ProductCodeScannerDialog));
type Stage='draft'|'received'|'posted';
export function PurchaseHome({recordsOnly=false}:{recordsOnly?:boolean}){
 const auth=useAuth(),bootstrap=useWorkspaceBootstrap();
 if(bootstrap.error)return <p role="alert">{bootstrap.error}<button onClick={bootstrap.retry}>Retry</button></p>;
 if(auth.status!=='authenticated'||!bootstrap.data?.activeEntityId)return <section className="tf-nav-pending" role="status"><h1>Purchase</h1><p>Opening purchases…</p><div/><div/><div/></section>;
 return <PurchaseHomeContent recordsOnly={recordsOnly} key={`${bootstrap.data.business.id}:${bootstrap.data.user.id}:${bootstrap.data.activeEntityId}:${recordsOnly}`}/>;
}
function PurchaseHomeContent({recordsOnly}:{recordsOnly:boolean}){
 const auth=useAuth(),bootstrap=useWorkspaceBootstrap(),router=useRouter(),workspace=bootstrap.data!;
 const entity=workspace.activeEntityId,scope=`${workspace.business.id}:${workspace.user.id}:${entity}`,base=`threadflo:draft:v1:${scope}:pe`,uiKey=`threadflo:${recordsOnly?"purchase-records":"purchase-home"}:${scope}`;
 const [filter,setFilter]=useState<Stage>('draft'),[offset,setOffset]=useState(0),[next,setNext]=useState<number|null>(null),[records,setRecords]=useState<PurchaseRecord[]>([]),[counts,setCounts]=useState<Partial<Record<Stage,number>>>({});
 const [loading,setLoading]=useState(true),[error,setError]=useState(''),[refresh,setRefresh]=useState(0),[menu,setMenu]=useState<string|null>(null),[discard,setDiscard]=useState<PurchaseRecord|null>(null);
 const [ready,setReady]=useState(false);
 const [search,setSearch]=useState(''),[query,setQuery]=useState(''),[returnPicker,setReturnPicker]=useState(false);
 const [scan,setScan]=useState(false);
 useEffect(()=>{if(!recordsOnly&&new URLSearchParams(window.location.search).get('view')==='recorded')router.replace('/more/purchases');},[recordsOnly,router]);
 useEffect(()=>{const timer=setTimeout(()=>{setQuery(search.trim());setOffset(0);},250);return()=>clearTimeout(timer);},[search]);
 const [cleanup,setCleanup]=useState<{draft_id:string;key:string;status:string}[]>([]),[cleanupBusy,setCleanupBusy]=useState(false),[deletePending,setDeletePending]=useState(false);
 const [reversing,setReversing]=useState<string|null>(null),[notice,setNotice]=useState(''),[runs,setRuns]=useState<Record<string,InvoiceProgress>>({});
 const removed=useRef(new Set<string>()),navigating=useRef(false),scroll=useRef(0),restoreScroll=useRef(false),container=useRef<HTMLElement>(null);
 const canWrite=getFunctionsForUser(auth.user?.role).includes('purchase_entry');
 const [opening,setOpening]=useState('');
 useEffect(()=>{try{const state=JSON.parse(sessionStorage.getItem(uiKey)||'null');if(state){if(['draft','received','posted'].includes(state.filter))setFilter(state.filter);if(recordsOnly)setSearch(new URLSearchParams(window.location.search).get('q')||state.search||'');scroll.current=Number(state.scroll)||0;restoreScroll.current=true;}}catch{/* An invalid view preference must not block purchases. */}if(recordsOnly&&new URLSearchParams(window.location.search).has('q'))setSearch(new URLSearchParams(window.location.search).get('q')||'');setReady(true);},[uiKey,recordsOnly]);
 useEffect(()=>{if(!ready)return;try{sessionStorage.setItem(uiKey,JSON.stringify({filter,search,scroll:scroll.current}));}catch{/* Preferences are optional. */}},[uiKey,filter,search,ready]);
 function navigate(href:string){if(navigating.current)return;navigating.current=true;setOpening(href.includes('source=photo')?'Opening camera…':href.includes('source=document')?'Opening upload…':'Opening purchase…');const pane=container.current?.closest('.tf-main') as HTMLElement|null;try{sessionStorage.setItem(uiKey,JSON.stringify({filter,search,scroll:pane?.scrollTop||window.scrollY}));}catch{}router.push(recordsOnly?`${href}${href.includes("?")?"&":"?"}return=${encodeURIComponent(`/more/purchases${search?`?${new URLSearchParams({q:search})}`:""}`)}`:href);}
 useEffect(()=>{if(!opening)return;const timer=setTimeout(()=>{navigating.current=false;setOpening('');setNotice('Still on Purchase. Tap again to retry opening.');},12000);return()=>clearTimeout(timer);},[opening]);
 useStoreRecordRefresh(ready&&!offset&&!returnPicker,()=>{if(!loading&&!navigating.current&&!deletePending&&!reversing)setRefresh(n=>n+1);});
 const removeRecord=useCallback((id:string)=>{removed.current.add(id);setRecords(rows=>rows.filter(r=>r.id!==id));setCounts(values=>({...values,draft:undefined}));},[]);
 useEffect(()=>{if(!ready)return;let active=true;const controller=new AbortController();setLoading(true);setError('');let local:PurchaseRecord[]=[];
  try{local=(recordsOnly?[]:savedPurchases(localStorage,base)).map(d=>({id:d.doc.id,key:d.key,doc:d.doc,stage:'draft' as const,savedAt:d.savedAt,href:d.href,local:true})).filter(r=>!removed.current.has(r.id));if(!offset)setRecords(local);}catch{setError('Device drafts unavailable.');}
  // First page: show the last result for this branch at once, then refresh.
  const cacheKey=!offset?`purchase-home:v9:${scope}:${recordsOnly?'records':'unfinished'}:${query}`:'';
  const applyBody=(b:any)=>{
   const remote:PurchaseRecord[]=[...b.drafts.map((d:any)=>({id:d.document.id,key:d.draft_key,doc:d.document,stage:'draft',savedAt:Number(d.saved_at),itemCount:d.item_count,href:`/purchase/purchase-entry?draft=${encodeURIComponent(d.document.id)}`})),...b.receipts.map((r:any)=>({id:r.draft_id,doc:r.document,stage:r.stage,savedAt:Date.parse(r.received_at),itemCount:r.item_count,href:`/r/${r.purchase_id}`}))];
   const hidden=[...Array.from(removed.current),...b.discarded,...(b.resolved||[]).filter((id:string)=>!remote.some(r=>r.id===id))];
   const locals=local;
   setRecords(previous=>mergePurchaseRecords(offset?previous:locals,remote,hidden));setNext(b.next??null);setCleanup(b.cleanup||[]);
   if(!offset)setCounts(values=>({...values,[filter]:b.next==null?mergePurchaseRecords(locals,remote,hidden).filter(r=>r.stage===filter).length:undefined}));
  };
  const cached=readCache<any>(cacheKey);
  if(cached){applyBody(cached);setLoading(false);}
  void Promise.all((returnPicker?[filter]:recordsOnly?['received','posted']:['draft']).map(async stage=>{const response=await fetch('/api/purchase-invoices/worklist',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({entity,stage,offset,localIds:local.map(r=>r.id),search:query}),cache:'no-store',signal:controller.signal});const b=await response.json();if(!response.ok){if(active&&(response.status===401||response.status===403))setRecords([]);throw Error(b.error||'Couldn’t load purchases.');}return b;})).then(pages=>{const b={drafts:pages.flatMap(p=>p.drafts||[]),receipts:pages.flatMap(p=>p.receipts||[]),discarded:pages.flatMap(p=>p.discarded||[]),resolved:pages.flatMap(p=>p.resolved||[]),cleanup:pages.flatMap(p=>p.cleanup||[]),next:pages.some(p=>p.next!=null)?offset+25:null};if(!active)return;
   writeCache(cacheKey,b);applyBody(b);
   for(const row of local)if(b.discarded.includes(row.id)&&row.key)localStorage.removeItem(row.key);
  }).catch(e=>{if(active){setError(e.message);setCounts(values=>({...values,[filter]:undefined}));}}).finally(()=>{if(active)setLoading(false);});
  return()=>{active=false;controller.abort();};
 },[base,entity,refresh,offset,filter,ready,scope,query,returnPicker,recordsOnly]);
 useEffect(()=>{if(loading||!restoreScroll.current)return;restoreScroll.current=false;const pane=container.current?.closest('.tf-main') as HTMLElement|null;if(pane)pane.scrollTop=scroll.current;else window.scrollTo(0,scroll.current);},[loading]);
 const runIds=records.filter(r=>r.doc.h.capture_run&&r.doc.h.capture_run!==r.doc.h.capture_applied_run).map(r=>String(r.doc.h.capture_run)).sort().join(',');
 useEffect(()=>{if(!runIds)return;let active=true;const controller=new AbortController(),states:Record<string,InvoiceProgress>={};let timer:ReturnType<typeof setTimeout>;
  async function poll(){if(document.visibilityState==='visible'){
   const ids=runIds.split(',').filter(id=>!states[id]||invoiceProgressLabel(states[id]).busy);let cursor=0;
   await Promise.all(Array.from({length:Math.min(3,ids.length)},async()=>{while(active&&cursor<ids.length){const id=ids[cursor++];try{const response=await fetch(`/api/capture/runs/${encodeURIComponent(id)}`,{signal:controller.signal,cache:'no-store'});if(!response.ok)throw Error('Unavailable');const row=await response.json();states[id]={status:row.status,stage:row.stage,started_at:row.started_at,created_at:row.created_at,asset_ids:row.asset_ids};}catch{if(active)states[id]={status:'unavailable'};}if(active)setRuns(current=>({...current,[id]:states[id]}));}}));
  }if(active)timer=setTimeout(()=>void poll(),15000);}
  void poll();return()=>{active=false;controller.abort();clearTimeout(timer);};
 },[runIds,refresh]);
 const done=useCallback(()=>{if(discard)removeRecord(discard.id);setDiscard(null);setMenu(null);},[discard,removeRecord]);
 const rows=records.filter(r=>(recordsOnly?r.stage!=='draft':r.stage==='draft')&&(!query||[r.doc.h.supplier_name,r.doc.h.bill_no,r.doc.h.vchr,r.id,...r.doc.lines.flatMap(l=>[l.name,l.code,l.supplierCode])].join(' ').toLowerCase().includes(query.toLowerCase()))).sort((a,b)=>b.savedAt-a.savedAt);
 return <section ref={container} className={`pe-home pe-design ph-home final-purchase ${recordsOnly?"more-screen more-purchase-records":""}`}>
  <header className="final-task-header"><button aria-label="Back" onClick={()=>router.push('/more')}><img src="/approved/icons/people-back.svg" width="20" height="20" alt=""/></button><h1>{recordsOnly?'Purchase records':'Purchases'}</h1></header>
  <label className="final-purchase-search">{recordsOnly?<Search size={18} aria-hidden="true"/>:<span>Search purchases</span>}<input aria-label="Search purchase records" placeholder={recordsOnly?"Search purchases":"Supplier, invoice or code"} value={search} maxLength={100} onChange={e=>{setSearch(e.target.value);if(recordsOnly){const url=new URL(window.location.href);if(e.target.value)url.searchParams.set("q",e.target.value);else url.searchParams.delete("q");window.history.replaceState(window.history.state,"",url.pathname+url.search);}}}/></label>
  {recordsOnly?<p className="more-caption">Recorded purchases</p>:null}
  {opening?<div className="ph-opening" role="status"><LoaderCircle className="pe-spin"/>{opening}</div>:null}
  {error?<div className="ph-empty" role="alert">Couldn’t load purchases.<button className="pe-link" onClick={()=>setRefresh(n=>n+1)}>Retry</button></div>:null}
  {notice?<p role="status" className="pe-notice">{notice}</p>:null}
  {cleanup.length?<p className="pe-notice" role="status">Photo cleanup pending for {cleanup.length} deleted draft(s).<button disabled={cleanupBusy} onClick={()=>{setCleanupBusy(true);void Promise.all(cleanup.filter(r=>r.key).map(async r=>{const result=await captureJSON('/api/purchase-invoices/discard',{id:r.draft_id,key:r.key,deletePhotos:true});if((result.cleanup as {status?:string})?.status==='completed')setCleanup(rows=>rows.filter(x=>x.draft_id!==r.draft_id));})).catch(e=>setError(e.message)).finally(()=>setCleanupBusy(false));}}>Check / retry cleanup</button></p>:null}
  {loading?<p className="ph-loading" role="status">Loading purchases…</p>:null}
  {deletePending?<p className="pe-notice" role="status">Deleting draft…</p>:null}
  {!loading&&!error&&!rows.length?<div className="ph-empty">{query?'No matching purchases.':returnPicker?'No purchases available for return.':'No purchases yet.'}</div>:null}
  <RecordList label="Purchases" className="pe-records">{rows.map(r=>{const h=r.doc.h,processing=r.stage==='draft'&&h.capture_run&&h.capture_run!==h.capture_applied_run,run=runs[String(h.capture_run)],progress=invoiceProgressLabel(run),checks=r.doc.reviewHolds?.length||0;return <article role="listitem" className={`pe-record ${processing?'ph-processing':''}`} key={r.id}>
   {processing&&progress.busy?<LoaderCircle aria-label="Invoice processing" className="ph-spinner" size={24}/>:null}
   <button disabled={deletePending&&discard?.id===r.id} className="pe-record-main" onClick={()=>navigate(r.href)}><strong>{processing?progress.label:recordsOnly?`${String(h.bill_no||'Unnumbered invoice')} · ${String(h.supplier_name||'Supplier not selected')}`:String(h.supplier_name||'Supplier not selected')}</strong><small>{processing?<>{run?.asset_ids?.length?`${run.asset_ids.length} source${run.asset_ids.length===1?'':'s'} · `:''}{run?.started_at?`Started ${new Date(run.started_at).toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit'})}`:'Invoice photo added'}</>:<>{recordsOnly?'Received':String(h.bill_no||(r.doc.sourceUrl?'Invoice photo added':'Invoice not added'))}{r.doc.lines.length?` · ${r.itemCount??r.doc.lines.length} items`:''} · {recordsOnly?'':'edited '}{new Date(r.savedAt).toLocaleDateString('en-IN',{day:'numeric',month:'short'})}</>}</small></button>
   <button className="ph-open" aria-label={`Open ${h.bill_no||'purchase'}`} onClick={()=>navigate(r.href)}><ChevronRight size={18}/></button>{canWrite&&!recordsOnly?<button disabled={deletePending} className="ph-row-actions" aria-label="Purchase actions" onClick={()=>setMenu(menu===r.id?null:r.id)}><MoreVertical size={16}/></button>:null}
   {menu===r.id&&!deletePending?<div className="pe-record-menu"><button onClick={()=>navigate(r.href)}>Open purchase</button>{r.doc.sourceUrl?<a href={r.doc.sourceUrl} target="_blank" rel="noreferrer">View invoice</a>:null}{r.stage==='draft'&&r.key&&canWrite?<button className="pe-destructive" onClick={()=>setDiscard(r)}>Delete draft</button>:r.stage!=='draft'&&canWrite?<button className="pe-destructive" onClick={()=>{setReversing(String(r.doc.recordId||h.purchase_id||r.href.split('/').pop()||r.id));setMenu(null);}}>Cancel / reverse invoice</button>:null}</div>:null}
  </article>;})}</RecordList>
  {next!==null?<button className="pe-link" disabled={loading} onClick={()=>setOffset(next)}>Load more purchases</button>:null}
  {!recordsOnly?<PrimaryActionBar className="ph-new-purchase"><button className="pe-primary" disabled={!canWrite||Boolean(opening)} onClick={()=>navigate(newPurchaseHref('photo'))}>New purchase</button></PrimaryActionBar>:null}
  {scan?<ProductCodeScannerDialog open title="Scan purchase item" onClose={()=>setScan(false)} onScanValue={async value=>{setSearch(value);setScan(false);return true;}}/>:null}
  {returnPicker?<Sheet title="Choose original purchase" onClose={()=>setReturnPicker(false)}><p>Select the original receipt. A shared item barcode alone cannot identify its invoice.</p><input aria-label="Find original supplier or invoice" placeholder="Supplier or invoice" value={search} onChange={e=>setSearch(e.target.value)}/><div className="pe-tabs">{(['received','posted'] as const).map(stage=><button key={stage} aria-pressed={filter===stage} onClick={()=>{setFilter(stage);setOffset(0);}}>{stage==='received'?'Received':'Accounting posted'}</button>)}</div>{loading?<p role="status">Loading purchases…</p>:null}{error?<p role="alert">{error}</p>:null}{rows.filter(r=>r.stage!=='draft').map(r=><button className="retail-row" key={r.id} onClick={()=>navigate(r.href)}><span><strong>{String(r.doc.h.supplier_name||'Supplier')}</strong><small>{String(r.doc.h.bill_no||'Unnumbered invoice')}</small></span><ChevronRight/></button>)}{next!==null?<button disabled={loading} onClick={()=>setOffset(next)}>Load more purchases</button>:null}</Sheet>:null}
  {discard?.key?<DiscardDraft draftKey={discard.key} id={discard.id} label={String(discard.doc.h.bill_no||'Unnumbered invoice')} onClose={()=>setDiscard(null)} onDone={done} onPendingChange={setDeletePending}/>:null}
  {reversing?<ReversePurchaseDialog purchaseId={reversing} onClose={()=>setReversing(null)} onDone={()=>setNotice('Invoice reversed. Original invoice and payments remain in purchase history.')}/>:null}
 </section>;
}

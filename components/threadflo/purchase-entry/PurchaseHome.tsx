"use client";
import { useStoreRecordRefresh } from "@/lib/use-store-record-refresh";
import {useEffect,useRef,useState} from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import {useRouter} from 'next/navigation';
import {VoiceEntry} from '../voice/VoiceEntry';
import {voiceHandoffKey} from '@/lib/voice/listen';
import {LoaderCircle} from 'lucide-react';
import {useWorkspaceBootstrap} from '@/lib/workspace-bootstrap';
import {getFunctionsForUser} from '@/lib/function-access';
import {useAuth} from '@/lib/auth';
import {newPurchaseHref,savedPurchases} from '@/lib/threadflo/purchase-drafts';
import {purchaseQuantityText,mergePurchaseRecords,openReceiptText,editedText,draftTotal,type OpenPurchaseReceipt,type PurchaseRecord} from '@/lib/threadflo/purchase-worklist';
import {invoiceProgressLabel,type InvoiceProgress} from '@/lib/threadflo/purchase-home';
import {mayCheckPurchases,toCheckHref,type PurchaseToCheck} from '@/lib/threadflo/purchase-to-check';
import {captureJSON} from '@/lib/smart-capture/client';
import {readCache,writeCache} from '@/lib/client-cache';
import {Button,IconButton,SearchInput,money,TaskHeader,RecordIdentity} from '../ui';
import {HomeHeader,RecordList,PrimaryActionBar} from '../foundation';
import './purchase-entry.css';
import './purchase-home.css';
import './purchase-journey.css';
const ReferenceScanner = dynamic(() =>
  import("@/components/os/ProductCodeScannerDialog").then(module => module.ProductCodeScannerDialog)
);
type Stage='draft'|'received'|'posted';
export function PurchaseHome({recordsOnly=false,voice=false}:{recordsOnly?:boolean;voice?:boolean}){
 const auth=useAuth(),bootstrap=useWorkspaceBootstrap();
 if(bootstrap.error)return <p role="alert">{bootstrap.error}<button onClick={bootstrap.retry}>Retry</button></p>;
 if(auth.status!=='authenticated'||!bootstrap.data?.activeEntityId)return <section className="tf-nav-pending" role="status"><h1>Purchase</h1><p>Opening purchases…</p><div/><div/><div/></section>;
 return <PurchaseHomeContent recordsOnly={recordsOnly} voice={voice} key={`${bootstrap.data.business.id}:${bootstrap.data.user.id}:${bootstrap.data.activeEntityId}:${recordsOnly}`}/>;
}
function PurchaseHomeContent({recordsOnly,voice}:{recordsOnly:boolean;voice:boolean}){
 const [speaking,setSpeaking]=useState('');
 const auth=useAuth(),bootstrap=useWorkspaceBootstrap(),router=useRouter(),workspace=bootstrap.data!;
 const entity=workspace.activeEntityId,scope=`${workspace.business.id}:${workspace.user.id}:${entity}`,base=`threadflo:draft:v1:${scope}:pe`,uiKey=`threadflo:purchase-home:${scope}${recordsOnly?':records':''}`;
 const [offset,setOffset]=useState(0),[next,setNext]=useState<number|null>(null),[records,setRecords]=useState<PurchaseRecord[]>([]);
 const [loading,setLoading]=useState(true),[error,setError]=useState(''),[refresh,setRefresh]=useState(0);
 const [ready,setReady]=useState(false);
 const [scanning,setScanning]=useState(false);
 const [search,setSearch]=useState(''),[query,setQuery]=useState(''),[returnPicker,setReturnPicker]=useState(false),[returnId,setReturnId]=useState('');
 useEffect(()=>{if(!recordsOnly&&new URLSearchParams(window.location.search).get('return')==='1')setReturnPicker(true);},[recordsOnly]);
 useEffect(()=>{if(recordsOnly||new URLSearchParams(window.location.search).get('sent')!=='1')return;setNotice('Sent to check. The owner or a manager will save it.');window.history.replaceState(window.history.state,'',window.location.pathname);},[recordsOnly]);
 useEffect(()=>{if(!recordsOnly&&new URLSearchParams(window.location.search).get('view')==='recorded')router.replace('/more/purchases');},[recordsOnly,router]);
 useEffect(()=>{const timer=setTimeout(()=>{setQuery(search.trim());setOffset(0);},250);return()=>clearTimeout(timer);},[search]);
 const [cleanup,setCleanup]=useState<{draft_id:string;key:string;status:string}[]>([]),[cleanupBusy,setCleanupBusy]=useState(false);
 const [notice,setNotice]=useState(''),[runs,setRuns]=useState<Record<string,InvoiceProgress>>({});
 const navigating=useRef(false),scroll=useRef(0),restoreScroll=useRef(false),container=useRef<HTMLElement>(null);
 const canWrite=getFunctionsForUser(auth.user?.role).includes('purchase_entry');
 const [opening,setOpening]=useState('');
 useEffect(()=>{if(recordsOnly)setSearch(new URLSearchParams(window.location.search).get('q')||'');try{const state=JSON.parse(sessionStorage.getItem(uiKey)||'null');if(state){if(!recordsOnly)setSearch(String(state.search||''));scroll.current=Number(state.scroll)||0;restoreScroll.current=true;}}catch{/* An invalid view preference must not block purchases. */}setReady(true);},[uiKey,recordsOnly]);
 useEffect(()=>{if(!ready)return;try{sessionStorage.setItem(uiKey,JSON.stringify({search,scroll:scroll.current}));}catch{/* Preferences are optional. */}},[uiKey,search,ready]);
 function navigate(href:string){if(navigating.current)return;navigating.current=true;setOpening(href.includes('source=photo')?'Opening camera…':href.includes('source=document')?'Opening upload…':'Opening purchase…');const pane=container.current?.querySelector('.purchase-home-content');try{sessionStorage.setItem(uiKey,JSON.stringify({search,scroll:pane?.scrollTop||0}));}catch{}router.push(href);}
 useEffect(()=>{if(!opening)return;const timer=setTimeout(()=>{navigating.current=false;setOpening('');setNotice('Still on Purchase. Tap again to retry opening.');},12000);return()=>clearTimeout(timer);},[opening]);
 useStoreRecordRefresh(ready&&!offset&&!returnPicker,()=>{if(!loading&&!navigating.current)setRefresh(n=>n+1);});
 useEffect(()=>{if(!ready)return;let active=true;const controller=new AbortController();setLoading(true);setError('');let local:PurchaseRecord[]=[];
  try{local=recordsOnly?[]:savedPurchases(localStorage,base).map(d=>({id:d.doc.id,key:d.key,doc:d.doc,stage:'draft' as const,savedAt:d.savedAt,href:d.href,local:true}));if(!offset)setRecords(local);}catch{setError('Device drafts unavailable.');}
  // First page: show the last result for this branch at once, then refresh.
  const cacheKey=!offset?`purchase-home:${recordsOnly?'v11':'v10'}:${scope}:${recordsOnly?'records':returnPicker?'returns':'unfinished'}:${query}`:'';
  const applyBody=(b:any)=>{
   const remote:PurchaseRecord[]=[...b.drafts.map((d:any)=>({id:d.document.id,key:d.draft_key,doc:d.document,stage:'draft',savedAt:Number(d.saved_at),itemCount:d.item_count,draftTotal:d.draft_total,href:`/purchase/purchase-entry?draft=${encodeURIComponent(d.document.id)}`})),...b.receipts.map((r:any)=>({id:r.draft_id,doc:r.document,stage:r.stage,savedAt:Date.parse(r.received_at),itemCount:r.item_count,summary:r.summary,matchedItem:r.matched_item?query:undefined,href:`/r/${r.purchase_id}`}))];
   const hidden=[...b.discarded,...(b.resolved||[]).filter((id:string)=>!remote.some(r=>r.id===id))];
   const locals=local;
   setRecords(previous=>mergePurchaseRecords(offset?previous:locals,remote,hidden));setNext(b.next??null);setCleanup(b.cleanup||[]);
  };
  const cached=readCache<any>(cacheKey);
  if(cached){applyBody(cached);setLoading(false);}
  void Promise.all((returnPicker||recordsOnly?['received','posted']:['draft']).map(async stage=>{const response=await fetch('/api/purchase-invoices/worklist',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({entity,stage,offset,localIds:local.map(r=>r.id),search:query,returnsOnly:returnPicker,...recordsOnly?{recordsOnly:true}:{}}),cache:'no-store',signal:controller.signal});const b=await response.json();if(!response.ok){if(active&&(response.status===401||response.status===403))setRecords([]);throw Error(b.error||'Couldn’t load purchases.');}return b;})).then(pages=>{const b={drafts:pages.flatMap(p=>p.drafts||[]),receipts:pages.flatMap(p=>p.receipts||[]),discarded:pages.flatMap(p=>p.discarded||[]),resolved:pages.flatMap(p=>p.resolved||[]),cleanup:pages.flatMap(p=>p.cleanup||[]),next:pages.some(p=>p.next!=null)?offset+25:null};if(!active)return;
   writeCache(cacheKey,b);applyBody(b);
   for(const row of local)if(b.discarded.includes(row.id)&&row.key)localStorage.removeItem(row.key);
  }).catch(e=>{if(active)setError(e.message);}).finally(()=>{if(active)setLoading(false);});
  return()=>{active=false;controller.abort();};
 },[base,entity,refresh,offset,ready,scope,query,returnPicker,recordsOnly]);
 useEffect(()=>{if(loading||!restoreScroll.current)return;restoreScroll.current=false;const pane=container.current?.querySelector('.purchase-home-content');if(pane)pane.scrollTop=scroll.current;},[loading]);
 const [open,setOpen]=useState<OpenPurchaseReceipt[]>([]),[openError,setOpenError]=useState(false);
 const showOpen=ready&&!recordsOnly&&!returnPicker&&!query;
 useEffect(()=>{if(!showOpen)return;const controller=new AbortController();
  // Kept apart from the drafts list: a failure here must never hide a draft.
  void fetch('/api/purchase-invoices/worklist',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({entity,stage:'posted',toReceive:true}),cache:'no-store',signal:controller.signal}).then(async response=>{if(!response.ok)throw Error('Unavailable');const body=await response.json();setOpen(Array.isArray(body.toReceive)?body.toReceive:[]);setOpenError(false);}).catch(()=>{if(!controller.signal.aborted){setOpen([]);setOpenError(true);}});
  return()=>controller.abort();
 },[showOpen,entity,refresh]);
 // Finished by Purchase staff and waiting for the owner or a manager. Its author sees it here too, instead of among their drafts.
 const [waiting,setWaiting]=useState<PurchaseToCheck[]>([]),[waitingError,setWaitingError]=useState(false),checks=mayCheckPurchases(workspace.user.role);
 useEffect(()=>{if(!ready||recordsOnly||returnPicker)return;const controller=new AbortController();
  void fetch('/api/purchase-invoices/worklist',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({entity,stage:'draft',toCheck:true}),cache:'no-store',signal:controller.signal}).then(async response=>{if(!response.ok)throw Error('Unavailable');const body=await response.json();setWaiting(Array.isArray(body.toCheck)?body.toCheck:[]);setWaitingError(false);}).catch(()=>{if(!controller.signal.aborted){setWaiting([]);setWaitingError(true);}});
  return()=>controller.abort();
 },[ready,recordsOnly,returnPicker,entity,refresh]);
 const toCheck=recordsOnly||returnPicker?[]:waiting.filter(row=>`${row.supplier} ${row.invoice} ${row.by} ${row.id}`.toLowerCase().includes(query.toLowerCase()));
 const amount=(r:PurchaseRecord)=>{const total=r.draftTotal??draftTotal(r.doc);return total==null?'':money(total);};
 const runIds=records.filter(r=>r.doc.h.capture_run&&r.doc.h.capture_run!==r.doc.h.capture_applied_run).map(r=>String(r.doc.h.capture_run)).sort().join(',');
 useEffect(()=>{if(!runIds)return;let active=true;const controller=new AbortController(),states:Record<string,InvoiceProgress>={};let timer:ReturnType<typeof setTimeout>;
  async function poll(){if(document.visibilityState==='visible'){
   const ids=runIds.split(',').filter(id=>!states[id]||invoiceProgressLabel(states[id]).busy);let cursor=0;
   await Promise.all(Array.from({length:Math.min(3,ids.length)},async()=>{while(active&&cursor<ids.length){const id=ids[cursor++];try{const response=await fetch(`/api/capture/runs/${encodeURIComponent(id)}`,{signal:controller.signal,cache:'no-store'});if(!response.ok)throw Error('Unavailable');const row=await response.json();states[id]={status:row.status,stage:row.stage,started_at:row.started_at,created_at:row.created_at,asset_ids:row.asset_ids};}catch{if(active)states[id]={status:'unavailable'};}if(active)setRuns(current=>({...current,[id]:states[id]}));}}));
  }if(active)timer=setTimeout(()=>void poll(),15000);}
  void poll();return()=>{active=false;controller.abort();clearTimeout(timer);};
 },[runIds,refresh]);
 const rows=records.filter(r=>(recordsOnly||returnPicker?r.stage!=='draft':r.stage==='draft'&&!waiting.some(row=>row.mine&&row.id===r.id))&&(!query||r.matchedItem===query||[r.doc.h.supplier_name,r.doc.h.bill_no,r.doc.h.vchr,r.id,...r.doc.lines.flatMap(l=>[l.name,l.code,l.supplierCode])].join(' ').toLowerCase().includes(query.toLowerCase()))).sort((a,b)=>b.savedAt-a.savedAt);
 function returnMode(value:boolean){setReturnPicker(value);setReturnId('');setSearch('');setQuery('');setOffset(0);setRecords([]);}
 return <section ref={container} className={`purchase-workspace${recordsOnly?' purchase-records-workspace':''}`} data-figma-node={recordsOnly ? "2965:33476" : !returnPicker && !query ? "2931:22227" : undefined}>
  {recordsOnly?<TaskHeader title="Purchase records" back="/more"/>:<HomeHeader title="Purchase"/>}
  <div className="purchase-home-content">
  <SearchInput value={search} onChange={value=>{setSearch(value);if(recordsOnly){const url=new URL(window.location.href);if(value)url.searchParams.set("q",value);else url.searchParams.delete("q");window.history.replaceState(window.history.state,"",url.pathname+url.search);}}} placeholder={recordsOnly||returnPicker?"Search supplier, invoice or item code":"Search supplier or invoice"} onScan={recordsOnly?undefined:()=>setScanning(true)} scanLabel={returnPicker?"Scan item or invoice":"Scan purchase reference"} onSpeak={voice&&!recordsOnly&&!returnPicker&&canWrite?()=>setSpeaking(crypto.randomUUID()):undefined} speakLabel="Speak a purchase"/>
  {speaking?<VoiceEntry form="pe" draftId={speaking} onClose={()=>setSpeaking('')} onSearch={words=>{setSearch(words);setSpeaking('');}} onDraft={draft=>{if(!draft.reading){setSpeaking('');return;}try{sessionStorage.setItem(voiceHandoffKey(speaking),JSON.stringify(draft.reading));}catch{/* Without the hand-off the purchase opens blank, which is safe. */}navigate(`/purchase/purchase-entry?source=manual&draft=${speaking}`);}}/>:null}
  {scanning?<ReferenceScanner open title={returnPicker?"Scan item or invoice":"Scan purchase reference"} manualPlaceholder={returnPicker?"Item code or invoice":"Supplier or invoice reference"} onClose={()=>setScanning(false)} onScanValue={async value=>{setSearch(value);setScanning(false);return true;}}/>:null}
  {!recordsOnly&&canWrite?<div className="purchase-return-mode" data-selecting={returnPicker}>{returnPicker?<><span>Purchase return</span><IconButton icon="return-close" label="Exit purchase return" onClick={()=>returnMode(false)}/></>:<Button variant="secondary" onClick={()=>returnMode(true)}>Purchase return</Button>}</div>:null}
  {opening?<div className="ph-opening" role="status"><LoaderCircle className="pe-spin"/>{opening}</div>:null}
  {error?<div className="ph-empty" role="alert">Couldn’t load purchases.<button className="pe-link" onClick={()=>setRefresh(n=>n+1)}>Retry</button></div>:null}
  {notice?<p role="status" className="pe-notice">{notice}</p>:null}
  {!recordsOnly&&cleanup.length?<p className="pe-notice" role="status">Photo cleanup pending for {cleanup.length} deleted draft(s).<button disabled={cleanupBusy} onClick={()=>{setCleanupBusy(true);void Promise.all(cleanup.filter(r=>r.key).map(async r=>{const result=await captureJSON('/api/purchase-invoices/discard',{id:r.draft_id,key:r.key,deletePhotos:true});if((result.cleanup as {status?:string})?.status==='completed')setCleanup(rows=>rows.filter(x=>x.draft_id!==r.draft_id));})).catch(e=>setError(e.message)).finally(()=>setCleanupBusy(false));}}>Check / retry cleanup</button></p>:null}
  {loading?<p className="ph-loading" role="status">Loading purchases…</p>:null}
  {recordsOnly&&!loading&&!error?<h2 className="purchase-register-heading">{query?(rows.length===0?'No matching purchases':'Matching purchases'):'Recent purchases'}</h2>:null}
  {toCheck.length?<><h2 className="purchase-draft-heading">{checks?'To check':'Sent to check'}</h2><RecordList label={checks?'Purchases to check':'Purchases sent to check'} className="purchase-home-records purchase-home-to-check">{toCheck.map(row=><article role="listitem" key={row.id}><button className="tf-directory-row" onClick={()=>navigate(toCheckHref(row))}><span className="tf-directory-identity"><strong>{row.supplier}</strong><small>{[row.invoice,`${row.items} ${row.items===1?'item':'items'}`,row.total==null?'':money(row.total),row.mine?editedText(Date.parse(row.sentAt)).replace('edited','sent'):`from ${row.by}`].filter(Boolean).join(' · ')}</small></span><img src="/approved/icons/filter-chevron.svg" width="16" height="16" alt=""/></button></article>)}</RecordList></>:null}
  {waitingError&&!error?<p className="ph-empty" role="status">Couldn’t check purchases waiting to be saved.<button className="pe-link" onClick={()=>setRefresh(n=>n+1)}>Retry</button></p>:null}
  {showOpen&&open.length?<><h2 className="purchase-draft-heading">To receive</h2><RecordList label="Purchases to receive" className="purchase-home-records purchase-home-open">{open.map(row=><article role="listitem" key={row.purchaseId}><button className="tf-directory-row" onClick={()=>navigate(`/r/${row.purchaseId}?receive=1`)}><span className="tf-directory-identity"><strong>{row.supplier}</strong><small>{row.reference} · {openReceiptText(row)}</small></span><img src="/approved/icons/filter-chevron.svg" width="16" height="16" alt=""/></button></article>)}</RecordList></>:null}
  {showOpen&&openError&&!error?<p className="ph-empty" role="status">Couldn’t check purchases still to arrive.<button className="pe-link" onClick={()=>setRefresh(n=>n+1)}>Retry</button></p>:null}
  {!recordsOnly&&!returnPicker&&!loading&&!error&&(rows.length||!toCheck.length)?<h2 className="purchase-draft-heading">Draft purchases</h2>:null}
  {!loading&&!error&&!rows.length&&!toCheck.length?<div className="ph-empty-state" role="status"><strong>{recordsOnly?'No recorded purchases yet':returnPicker?'No recorded purchases found':query?'No purchases found':'No purchases yet'}</strong><p>{recordsOnly?'Recorded purchases will appear here.':query?(returnPicker?'Try another supplier, invoice or item code. Only purchases with stock left to return appear here.':'Try another supplier or invoice reference.'):returnPicker?'Only eligible received purchases appear here.':'Add a purchase to get started.'}</p></div>:null}
  {recordsOnly?<RecordList label="Purchase records" className="purchase-records-list">{rows.map(record=>{
   const header = record.doc.h;
   const summary = record.summary;
   const reference = summary?.reference || (header.vchr !== 'Auto on confirmation' && header.vchr);
   const supplier = String(header.supplier_name || 'Supplier not recorded');
   const count = record.itemCount ?? record.doc.lines.length;
   const quantity = summary?.quantities.length
     ? purchaseQuantityText(summary.quantities)
     : `${count} ${count === 1 ? 'item' : 'items'}`;
   const total = summary ? summary.total : record.doc.sourceTotal;
   const date = summary?.invoiceDate ?? header.date;
   const invoiceDate = typeof date === 'string' ? new Date(date + 'T12:00:00Z') : null;
   const details = [summary?.invoice || header.bill_no || 'Invoice not added', quantity];
   if (invoiceDate && Number.isFinite(invoiceDate.getTime())) {
     details.push(invoiceDate.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' }));
   }
   const target = `/more/purchases/${encodeURIComponent(record.href.split('/').pop() || record.id)}`;
   const href = search ? `${target}?q=${encodeURIComponent(search)}` : target;
   return <article role="listitem" key={record.id}>
     <Link className="tf-directory-row purchase-register-row" href={href}>
       <RecordIdentity name={reference ? `${reference} · ${supplier}` : supplier} detail={details.join(' · ')} />
       <span className="purchase-register-value">{typeof total === 'number' && Number.isFinite(total) ? money(total) : 'Amount unavailable'}</span>
       <img src="/approved/icons/people-chevron.svg" width="16" height="16" alt="" />
     </Link>
   </article>;
  })}</RecordList>:<RecordList label={returnPicker?'Choose original purchase':'Purchases'} className={`purchase-home-records${returnPicker?' purchase-home-return-records':''}`}>{rows.map(r=>{const h=r.doc.h,processing=r.stage==='draft'&&h.capture_run&&h.capture_run!==h.capture_applied_run,run=runs[String(h.capture_run)],progress=invoiceProgressLabel(run);return <article role="listitem" key={r.id}>
   <button className="tf-directory-row" aria-pressed={returnPicker?returnId===r.id:undefined} onClick={()=>returnPicker?setReturnId(returnId===r.id?'':r.id):navigate(r.href)}>
   {returnPicker?<span className="tf-selection-circle" data-selected={returnId===r.id} aria-hidden="true"/>:null}
   {processing&&progress.busy?<LoaderCircle aria-label="Invoice processing" className="ph-spinner" size={24}/>:null}
   <span className="tf-directory-identity"><strong>{processing?progress.label:String(h.supplier_name||'Supplier not selected')}</strong><small>{returnPicker?<>{String(h.bill_no||'Invoice not added')} · {h.date&&/^\d{4}-\d{2}-\d{2}$/.test(String(h.date))?new Date(`${h.date}T12:00:00`).toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'numeric'}):'Invoice date not added'} · {typeof r.doc.sourceTotal==='number'&&Number.isFinite(r.doc.sourceTotal)?money(r.doc.sourceTotal):'Amount unavailable'}</>:processing?<>{run?.asset_ids?.length?`${run.asset_ids.length} source${run.asset_ids.length===1?'':'s'} · `:''}{run?.started_at?`Started ${new Date(run.started_at).toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit'})}`:'Invoice photo added'}</>:<>{[String(h.bill_no||(r.doc.sourceUrl?'Invoice photo':'Invoice not added')),(r.itemCount??r.doc.lines.length)?`${r.itemCount??r.doc.lines.length} ${(r.itemCount??r.doc.lines.length)===1?'item':'items'}`:r.doc.sourceUrl?'not read yet':'',amount(r),editedText(r.savedAt)].filter(Boolean).join(' · ')}</>}</small></span>
   {!returnPicker?<img src="/approved/icons/filter-chevron.svg" width="16" height="16" alt=""/>:null}
   </button>
  </article>;})}</RecordList>}
  {next!==null?<button className="pe-link" disabled={loading} onClick={()=>setOffset(next)}>Load more purchases</button>:null}
  </div>
  {!recordsOnly?<PrimaryActionBar flow>{returnPicker?<Button className="ph-continue-return" variant="primary" disabled={!rows.some(row=>row.id===returnId)||loading||Boolean(opening)} onClick={()=>{const record=rows.find(r=>r.id===returnId);if(record)navigate(`/purchase/purchase-returns?mode=return&purchase=${encodeURIComponent(record.doc.recordId||String(record.doc.h.purchase_id||record.href.split('/').pop()||''))}`);}}>Continue return</Button>:<Button variant="primary" disabled={!canWrite||Boolean(opening)} onClick={()=>navigate(newPurchaseHref('photo'))}>New purchase</Button>}</PrimaryActionBar>:null}
 </section>;
}

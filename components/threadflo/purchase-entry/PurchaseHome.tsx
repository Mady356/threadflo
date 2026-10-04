"use client";
import {useCallback,useEffect,useState} from 'react';
import {useRouter} from 'next/navigation';
import {Camera,FileText,MoreVertical} from 'lucide-react';
import {useOSAccess} from '@/components/os/useOSAccess';
import {useAuth} from '@/lib/auth';
import {useOSStore} from '@/lib/os-store';
import {newPurchaseHref,savedPurchases} from '@/lib/threadflo/purchase-drafts';
import {mergePurchaseRecords,type PurchaseRecord} from '@/lib/threadflo/purchase-worklist';
import {DiscardDraft} from './DiscardDraft';
import {captureJSON} from '@/lib/smart-capture/client';
import {money} from '../ui';
import './purchase-entry.css';
export function PurchaseHome(){
 const auth=useAuth(),store=useOSStore(),router=useRouter(),access=useOSAccess();
 const [records,setRecords]=useState<PurchaseRecord[]>([]),[loading,setLoading]=useState(true),[error,setError]=useState(''),[filter,setFilter]=useState<'draft'|'received'|'posted'>('draft'),[menu,setMenu]=useState<string|null>(null),[discard,setDiscard]=useState<PurchaseRecord|null>(null),[refresh,setRefresh]=useState(0);
 const base=`threadflo:draft:v1:${store.businessGroup.id}:${auth.user?.id||store.activeUser.id}:${store.activeEntityId}:pe`;
 const [cleanup,setCleanup]=useState<{draft_id:string;key:string;status:string}[]>([]),[cleanupBusy,setCleanupBusy]=useState(false);
 const [deletePending,setDeletePending]=useState(false);
 useEffect(()=>{let active=true;setLoading(true);setError('');let local:PurchaseRecord[]=[];
 try{local=savedPurchases(localStorage,base).map(d=>({id:d.doc.id,key:d.key,doc:d.doc,stage:'draft',savedAt:d.savedAt,href:d.href,local:true}));setRecords(local);}catch{setError('Device drafts unavailable.');}
 void fetch(`/api/purchase-invoices/worklist?entity=${encodeURIComponent(store.activeEntityId)}`,{cache:'no-store'}).then(async r=>{const b=await r.json();if(!r.ok)throw Error(b.error||'Purchase records unavailable.');if(!active)return;
 const remote:PurchaseRecord[]=[...b.drafts.map((d:any)=>({id:d.document.id,key:d.draft_key,doc:d.document,stage:'draft',savedAt:Number(d.saved_at),href:`/purchase/purchase-entry?draft=${encodeURIComponent(d.document.id)}`})),...b.receipts.map((r:any)=>({id:r.draft_id,doc:r.document,stage:r.stage,savedAt:Date.parse(r.received_at),href:`/r/${r.purchase_id}`}))];
 setRecords(mergePurchaseRecords(local,remote,b.discarded));
 setCleanup(b.cleanup||[]);
 for(const d of local)if(b.discarded.includes(d.id)&&d.key)localStorage.removeItem(d.key);
 }).catch(e=>{if(active)setError(e.message);}).finally(()=>{if(active)setLoading(false);});return()=>{active=false;};},[base,store.activeEntityId,refresh]);
 const done=useCallback(()=>{if(discard)setRecords(rows=>rows.filter(r=>r.id!==discard.id));setDiscard(null);setMenu(null);},[discard]);
 const rows=records.filter(r=>r.stage===filter),canWrite=access.functionAccess.includes('purchase_entry');
 return <section className="pe-home pe-design"><div className="pe-wordmark">thread<span>flo</span></div><h1>Purchase</h1><p>Create a new purchase or continue a draft.</p><div className="pe-entry-options"><button className="pe-link" disabled={!canWrite} onClick={()=>router.push(newPurchaseHref('document'))}>Upload document</button><button className="pe-link" disabled={!canWrite} onClick={()=>router.push(newPurchaseHref('manual'))}>Enter manually</button></div><div className="pe-start-card"><span className="pe-camera-icon"><Camera size={24}/></span><div><h2>Photograph the invoice</h2><p>We read the supplier and items. Existing product photos are reused; add photos when needed.</p></div><button className="pe-primary" disabled={!canWrite} onClick={()=>router.push(newPurchaseHref('photo'))}>Add photo</button></div>
 <h2 className="pe-list-title">Purchases</h2><div className="pe-tabs" role="tablist" aria-label="Purchase state">{(['draft','received','posted'] as const).map(f=><button key={f} role="tab" aria-selected={filter===f} onClick={()=>setFilter(f)}>{f==='draft'?'Drafts':f==='received'?'Received':'Posted'}</button>)}</div>
 {error?<p className="pe-notice" role="alert">{error}<button className="pe-link" onClick={()=>setRefresh(n=>n+1)}>Retry</button></p>:null}
 {cleanup.length?<p className="pe-notice" role="status">Photo cleanup pending for {cleanup.length} deleted draft(s). Shared photos and invoices are retained.<button disabled={cleanupBusy} onClick={()=>{setCleanupBusy(true);void Promise.all(cleanup.filter(r=>r.key).map(async r=>{const result=await captureJSON('/api/purchase-invoices/discard',{id:r.draft_id,key:r.key,deletePhotos:true});if((result.cleanup as {status?:string})?.status==='completed')setCleanup(rows=>rows.filter(x=>x.draft_id!==r.draft_id));})).catch(e=>setError(e.message)).finally(()=>setCleanupBusy(false));}}>{cleanupBusy?'Checking…':'Check / retry cleanup'}</button></p>:null}
 {loading?<p role="status">Loading purchases…</p>:null}
 {deletePending?<p className="pe-notice" role="status">Deleting draft in the background. It stays listed until the server confirms.</p>:null}
 {!loading&&!error&&!rows.length?<p>{records.length?'No purchases in this filter.':'No purchases yet. Photograph an invoice or enter one manually.'}</p>:null}
 <div className="pe-records">{rows.map(r=>{const h=r.doc.h,source=r.doc.sourceUrl;return <article className="pe-record" key={r.id}><button disabled={deletePending&&discard?.id===r.id} className="pe-document-thumb" aria-label="View invoice" onClick={()=>source?window.open(source,'_blank','noopener,noreferrer'):router.push(r.href)}>{source&&r.doc.source!=='pdf'?<img src={source} alt="Source invoice" loading="lazy"/>:<FileText size={25}/>}</button><button disabled={deletePending&&discard?.id===r.id} className="pe-record-main" onClick={()=>router.push(r.href)}><strong>{String(h.supplier_name||store.parties.find(p=>p.id===h.party)?.name||'Supplier not identified')}</strong><span>{String(h.bill_no||'Invoice number not read')}</span><small>{new Date(r.savedAt).toLocaleDateString('en-IN')} · {r.doc.lines.length} items{r.doc.sourceTotal!==undefined?` · ${money(r.doc.sourceTotal)}`:''}</small><small>{r.stage==='draft'?'Draft':r.stage==='received'?'Received · accounts pending':'Posted'}{r.local?' · On device':''}{h.capture_run&&!h.capture_applied_run?' · OCR pending':''}</small></button><button disabled={deletePending} className="pe-link" aria-label="Purchase actions" onClick={()=>setMenu(menu===r.id?null:r.id)}><MoreVertical size={20}/></button>{menu===r.id&&!deletePending?<div className="pe-record-menu"><button onClick={()=>router.push(r.href)}>Open purchase</button>{source?<a href={source} target="_blank" rel="noreferrer">View invoice</a>:null}{r.stage==='draft'&&r.key?<button className="pe-destructive" onClick={()=>setDiscard(r)}>Delete draft</button>:canWrite?<><a className="pe-destructive" href={`/purchase/reverse?against=${encodeURIComponent(String(r.doc.recordId||h.purchase_id||r.href.split('/').pop()||r.id))}`}>Cancel / reverse invoice</a><p>Review a stock return and supplier credit. Original invoice and payment history are retained.</p></>:null}</div>:null}</article>;})}</div>
 {discard?.key?<DiscardDraft draftKey={discard.key} id={discard.id} label={String(discard.doc.h.bill_no||'Unnumbered invoice')} onClose={()=>setDiscard(null)} onDone={done} onPendingChange={setDeletePending}/>:null}</section>;
}

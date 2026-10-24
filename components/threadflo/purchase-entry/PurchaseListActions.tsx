"use client";
import {accountingToday} from "@/lib/threadflo/accounting-date";
import {useEffect,useRef,useState} from 'react';
import {captureJSON} from '@/lib/smart-capture/client';
import type {PurchaseRecord} from '@/lib/threadflo/purchase-worklist';
import type {ReversalLine} from '@/lib/threadflo/purchase-reversal';
import {money} from '../ui';
import {useConfirmationFocus} from './useConfirmationFocus';

export function BulkDiscardDrafts({records,onClose,onRemoved}:{records:PurchaseRecord[];onClose:()=>void;onRemoved:(id:string)=>void}){
  const [busy,setBusy]=useState(false),[photos,setPhotos]=useState(false),[done,setDone]=useState<string[]>([]),[errors,setErrors]=useState<string[]>([]);
  const lock=useRef(false);
  useConfirmationFocus('bulk-discard-title',onClose,busy);
  async function discard(){
    if(lock.current)return;lock.current=true;setBusy(true);setErrors([]);
    const pending=records.filter(r=>!done.includes(r.id));let cursor=0;
    // Bound simultaneous writes; one failed draft must not hide successful deletions.
    await Promise.all(Array.from({length:Math.min(3,pending.length)},async()=>{
      while(cursor<pending.length){const record=pending[cursor++];
        try{
          const result=await captureJSON('/api/purchase-invoices/discard',{id:record.id,key:record.key,deletePhotos:photos},30000);
          if(result.discarded!==true)throw Error('Deletion was not confirmed.');
          window.dispatchEvent(new CustomEvent('purchase-draft-discarded',{detail:{key:record.key}}));
          try{localStorage.removeItem(record.key!);sessionStorage.removeItem(record.key!);}catch{/* Server deletion is authoritative. */}
          setDone(ids=>[...ids,record.id]);onRemoved(record.id);
        }catch(error){setErrors(items=>[...items,`${record.doc.h.bill_no||'Unnumbered invoice'}: ${error instanceof Error?error.message:'Not deleted'}`]);}
      }
    }));setBusy(false);lock.current=false;
  }
  const complete=done.length===records.length;
  return <div className="pe-modal-backdrop"><section role="dialog" aria-modal="true" aria-labelledby="bulk-discard-title" className="pe-confirm pe-design">
    <h2 id="bulk-discard-title">{complete?'Drafts deleted':`Delete ${records.length} purchase drafts?`}</h2>
    <p>Only unposted drafts are removed. Posted purchases, accounting history and shared photos are kept.</p>
    {!done.length?<label><input type="checkbox" checked={photos} disabled={busy} onChange={e=>setPhotos(e.target.checked)}/> Permanently delete draft-only item photos. Keep invoices and shared photos.</label>:null}
    <p role="status">{done.length} of {records.length} deleted{busy?' · deleting…':''}. {photos?'Photo cleanup runs separately.':''}</p>
    {errors.length?<div role="alert">{errors.map((error,i)=><p key={i}>{error}</p>)}</div>:null}
    <div className="pe-actions"><button autoFocus className="pe-secondary" disabled={busy} onClick={onClose}>{complete?'Done':'Close'}</button>{!complete?<button className="pe-danger" disabled={busy} onClick={()=>void discard()}>{busy?'Deleting…':errors.length?'Retry remaining':'Delete selected drafts'}</button>:null}</div>
  </section></div>;
}

type Plan={purchaseId:string;entity:string;supplierId:string;invoice:string;lines:ReversalLine[];locations:{id:string;name:string}[]};
export function ReversePurchaseDialog({purchaseId,onClose,onDone}:{purchaseId:string;onClose:()=>void;onDone:()=>void}){
  const [plan,setPlan]=useState<Plan|null>(null),[location,setLocation]=useState(''),[error,setError]=useState(''),[attempt,setAttempt]=useState(0),[busy,setBusy]=useState(false),[done,setDone]=useState<string[]>([]);
  const lock=useRef(false);
  const [accountingDate,setAccountingDate]=useState(accountingToday());
  useConfirmationFocus('reverse-purchase-title',onClose,busy);
  useEffect(()=>{const controller=new AbortController();setError('');
    void fetch(`/api/purchase-invoices/reversal?id=${encodeURIComponent(purchaseId)}`,{signal:controller.signal,cache:'no-store'}).then(async response=>{const data=await response.json();if(!response.ok)throw Error(data.error||'Could not load invoice.');return data as Plan;}).then(data=>{setPlan(data);if(data.locations.length===1)setLocation(data.locations[0].id);}).catch(e=>{if(!controller.signal.aborted)setError(e.message);});
    return()=>controller.abort();
  },[purchaseId,attempt]);
  const complete=Boolean(plan&&plan.lines.every(line=>done.includes(line.productId)));
  async function reverse(){
    if(!plan||!location||lock.current)return;lock.current=true;setBusy(true);setError('');
    try{
      for(const line of plan.lines){
        if(done.includes(line.productId))continue;
        const result=await captureJSON('/api/operational/mutate',{operation:'purchase_return',idempotencyKey:`purchase-cancel:${plan.purchaseId}:${line.productId}:${line.returned}:${location}`,payload:{purchase_entry_id:plan.purchaseId,company_entity_id:plan.entity,supplier_id:plan.supplierId,product_id:line.productId,location_id:location,quantity:line.quantity,total_amount:line.credit,reason:'Invoice cancellation from purchase list',accounting_date:accountingDate}},30000);
        if(result.ok!==true)throw Error('Reversal was not confirmed. Retry to check the saved result.');
        setDone(ids=>[...ids,line.productId]);
      }
      onDone();
    }catch(e){setError(`${e instanceof Error?e.message:'Could not reverse invoice.'} Completed item reversals are retained. Retry resumes remaining items; original records are never erased.`);}
    finally{setBusy(false);lock.current=false;}
  }
  return <div className="pe-modal-backdrop"><section className="pe-confirm pe-design" role="dialog" aria-modal="true" aria-labelledby="reverse-purchase-title">
    <h2 id="reverse-purchase-title">{complete?'Invoice reversed':'Cancel / reverse invoice?'}</h2>
    <strong>{plan?.invoice}</strong>
    <p>Return the remaining available stock and record the corresponding supplier credit. Original invoice, photos and payment history stay saved. Payments need separate reconciliation.</p>
    {!plan&&!error?<p role="status">Loading saved invoice amounts…</p>:null}
    {plan&&!complete?<><label>Return stock from<select aria-label="Return stock from" value={location} disabled={busy||done.length>0} onChange={e=>setLocation(e.target.value)}><option value="">Choose location</option>{plan.locations.map(l=><option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
      <label>Return date<input aria-label="Purchase return date" type="date" max={accountingToday()} value={accountingDate} disabled={busy||done.length>0} onChange={e=>setAccountingDate(e.target.value)}/></label>
      <ul className="pe-reversal-lines">{plan.lines.map(line=><li key={line.productId}>{line.code} · {line.quantity} units · {money(line.credit)}{done.includes(line.productId)?' · Reversed':''}</li>)}</ul>
      <strong>Supplier credit: {money(plan.lines.reduce((sum,line)=>sum+line.credit,0))}</strong><p>Reserved, sold or in-production stock can block a reversal. Items are reversed individually; progress is retained if one is blocked.</p></>:null}
    {error?<p role="alert">{error}</p>:null}
    {complete?<p role="status">No remaining items to reverse. The original stays in your purchase history.</p>:null}
    <div className="pe-actions"><button autoFocus className="pe-secondary" disabled={busy} onClick={complete?onDone:onClose}>{complete?'Done':'Close'}</button>{!plan&&error?<button onClick={()=>setAttempt(n=>n+1)}>Retry loading</button>:!complete?<button className="pe-danger" disabled={busy||!plan||!location} onClick={()=>void reverse()}>{busy?'Reversing…':error?'Retry reversal':'Confirm reversal'}</button>:null}</div>
  </section></div>;
}

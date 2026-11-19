'use client';
import {useState,useEffect,useRef} from 'react';
import {type VoucherDocument,calculate} from '@/lib/threadflo/voucher-config';
import {invoiceInterstate} from '@/lib/threadflo/purchase-invoice';
import {PurchaseInvoiceDocument} from '../PurchaseInvoiceDocument';
import {Button} from '../ui';
import {ProductionFlow} from '../production/ProductionFlow';
import {useWorkspaceBootstrap} from '@/lib/workspace-bootstrap';

/** A pure projection of the reviewed draft. Only the final button can post. */
export function PurchaseEntryPreview({doc,location,busy,errors,back,confirm}:{doc:VoucherDocument;location:string;busy:boolean;errors:string[];back:()=>void;confirm:()=>void}){
  const [expanded,setExpanded]=useState(false),totals=calculate(doc,invoiceInterstate(doc));
  const bootstrap=useWorkspaceBootstrap(),buyer=bootstrap.data?.entities.find(entity=>entity.id===doc.h.company_entity_id);
  const content=useRef<HTMLDivElement>(null);
  useEffect(()=>{const element=content.current;if(!element)return;const resize=()=>element.style.setProperty('--wf-document-scale',String(Math.min(1,(element.clientWidth-40)/794)));resize();const observer=new ResizeObserver(resize);observer.observe(element);return()=>observer.disconnect();},[]);
  return <ProductionFlow label="Purchase entry preview" locked={busy} onClose={back}>
    <header className="wf-task-header"><button aria-label="Back to edit purchase" disabled={busy} onClick={back}><img src="/approved/icons/back.svg" width="21" height="21" alt=""/></button><div><h1>Purchase entry</h1><small>Preview before confirming</small></div></header>
    <div className="wf-document-preview" ref={content}><div className={expanded?'wf-document-full':'wf-document-fit'}><PurchaseInvoiceDocument doc={doc} buyer={{name:buyer?.name||bootstrap.data?.business.name,gstin:buyer?.gstin}} location={location} preview/></div><button className="wf-text-action" onClick={()=>setExpanded(value=>!value)}>{expanded?'Fit document':'Full document · open to read all details'}</button></div>
    {errors.length?<p className="wf-preview-error" role="alert">{errors.join(' ')}</p>:null}
    <footer className="wf-action-bar"><Button variant="primary" disabled={busy||errors.length>0||!Number.isFinite(totals.net)} onClick={confirm}>{busy?'Recording…':'Confirm purchase'}</Button><Button disabled={busy} onClick={back}>Back to edit</Button></footer>
  </ProductionFlow>;
}

"use client";
import {useState} from 'react';
import type {VoucherDocument} from '@/lib/threadflo/voucher-config';
import {PurchaseInvoiceDocument} from '../PurchaseInvoiceDocument';
import {ReversePurchaseDialog} from './PurchaseListActions';
import {useConfirmationFocus} from './useConfirmationFocus';
export type DuplicateInvoice={id:string;invoice:string;stage:string;document:VoucherDocument|null};
export function DuplicatePurchase({invoices,onClose,onChoose}:{invoices:DuplicateInvoice[];onClose:()=>void;onChoose:(mode:'keep_both'|'replace',ids:string[])=>void}){
  const [reversing,setReversing]=useState<string|null>(null),[reversed,setReversed]=useState<string[]>([]),[confirmBoth,setConfirmBoth]=useState(false);
  useConfirmationFocus('duplicate-purchase-title',onClose,false);
  if(reversing)return <ReversePurchaseDialog purchaseId={reversing} onClose={()=>setReversing(null)} onDone={()=>{setReversed(ids=>[...ids,reversing]);setReversing(null);}}/>;
  return <div className="pe-modal-backdrop"><section className="pe-confirm pe-design" role="dialog" aria-modal="true" aria-labelledby="duplicate-purchase-title" style={{maxHeight:'90dvh',overflowY:'auto'}}>
    <h2 id="duplicate-purchase-title">This invoice is already saved</h2>
    <p>Compare the saved invoice below with your new scan. Your new draft is retained.</p>
    {invoices.map(invoice=><section key={invoice.id}>
      <strong>{invoice.invoice} · {invoice.stage}</strong>
      {invoice.document?<PurchaseInvoiceDocument doc={invoice.document}/>:<p>The original purchase is available through the link below.</p>}
      <a className="pe-link" href={`/r/${invoice.id}`} target="_blank" rel="noreferrer">Open existing purchase</a>
      {invoice.document?.sourceUrl?<a className="pe-link" href={invoice.document.sourceUrl} target="_blank" rel="noreferrer">View original invoice</a>:null}
      <button className="pe-secondary" onClick={()=>setReversing(invoice.id)}>{reversed.includes(invoice.id)?'Review reversal':'Replace this invoice — review reversal'}</button>
    </section>)}
    <p>Replacement reverses available stock and records supplier credit first. Original records and payments are retained. Posting the replacement is a separate confirmation.</p>
    {invoices.every(i=>reversed.includes(i.id))?<button className="pe-primary" onClick={()=>onChoose('replace',invoices.map(i=>i.id))}>Use this draft as replacement</button>:null}
    {confirmBoth?<><p role="alert">Keeping both will post this draft as an additional purchase, adding stock and accounting entries again. Only continue if these are two separate purchases.</p><button className="pe-primary" onClick={()=>onChoose('keep_both',invoices.map(i=>i.id))}>Confirm keep both</button></>:<button className="pe-secondary" onClick={()=>setConfirmBoth(true)}>Keep both</button>}
    <button className="pe-secondary" onClick={onClose}>Back to new draft</button>
  </section></div>;
}

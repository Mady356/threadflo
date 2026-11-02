'use client';
import {useState} from 'react';
import Link from 'next/link';
import {Share2,Printer,FileText,History,Link2,ArrowLeftRight,Package} from 'lucide-react';
import {type VoucherDocument,type VoucherLine,number} from '@/lib/threadflo/voucher-config';
import {Button,Sheet} from '../ui';
import {PurchaseLabels} from './PurchaseLabels';
import {PurchaseTallyExport} from '../purchase-entry/PurchaseTallyExport';
import {SupplierPayments} from '../purchase-entry/SupplierPayments';

export function RecordedPurchase({doc,photoFor,share,original,locationName,locationFor}:{doc:VoucherDocument;photoFor:(line:VoucherLine)=>string|undefined;share:()=>void;original?:()=>void;locationName:string;locationFor?:(line:VoucherLine)=>string}){
 const [printing,setPrinting]=useState(false),[history,setHistory]=useState(false),[masters,setMasters]=useState(false);
 const parsed=new Date(`${doc.h.date}T12:00:00`),date=Number.isNaN(parsed.getTime())?String(doc.h.date||''):parsed.toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric'});
 return <div className="v7-scroll v7-recorded"><h1>{String(doc.h.supplier_name||'Supplier')}</h1><p className="v7-hint">{String(doc.h.bill_no||'Unnumbered invoice')} · {date}</p><span className="v7-status">{doc.confirmed?'Recorded':'Received · accounting review needed'}</span><div className="v7-recorded-items">{doc.lines.map(line=><article key={line.id}><div className="v7-thumb">{photoFor(line)?<img src={photoFor(line)} alt=""/>:<Package size={22}/>}</div><div><strong>{line.name}</strong><small>{line.code||'Code pending'} · {number(line.qty)} {String(line.unit||'pcs')} · {locationFor?.(line)||locationName}</small><small>Supplier article {String(line.supplierCode||'Not recorded')}</small><small>{Number(line.receivedQty??line.qty)} {String(line.unit||'pcs')} received{number(line.heldQty)?` · ${number(line.heldQty)} held`:''}</small></div></article>)}</div>
  <Button variant="primary" className="v7-wide" onClick={share}><Share2 size={16}/>Share</Button>
  <div className="v7-action-grid">{doc.recordId?<div className="v7-tally"><PurchaseTallyExport purchaseId={doc.recordId} label="Send to Tally"/></div>:<Button disabled>Send to Tally</Button>}<Button disabled={!doc.recordId} onClick={()=>setPrinting(true)}><Printer size={16}/>Print labels</Button><Link className="tf-button" href={`/purchase/purchase-returns?purchase=${encodeURIComponent(doc.recordId||'')}`}><ArrowLeftRight size={16}/>Purchase return</Link><Button disabled={!doc.sourceUrl} onClick={original}><FileText size={16}/>Original invoice</Button><Button onClick={()=>setMasters(true)}><Link2 size={16}/>Linked masters</Button><Button onClick={()=>setHistory(true)}><History size={16}/>History</Button></div>
  {printing&&doc.recordId?<PurchaseLabels purchaseId={doc.recordId} onClose={()=>setPrinting(false)}/>:null}
  {masters?<Sheet title="Linked masters" onClose={()=>setMasters(false)}><div className="v7-origin-list">{doc.lines.filter(line=>line.pid).map(line=><Link key={line.id} href={`/products/${encodeURIComponent(line.pid)}`}><strong>{line.name}</strong><small>{line.code}</small></Link>)}{!doc.lines.some(line=>line.pid)?<p>No linked item masters.</p>:null}<Link href={`/more/parties/${encodeURIComponent(String(doc.h.party||''))}`}>Supplier master</Link></div></Sheet>:null}
  {history?<Sheet title="Purchase history" onClose={()=>setHistory(false)}><div className="v7-history"><p>{doc.confirmed?'Recorded':'Received · accounting pending'} · {String(doc.h.bill_no||'')}</p>{doc.history.map((event,index)=><article key={index}><strong>{event.title}</strong><p>{event.detail}</p></article>)}{doc.recordId?<SupplierPayments purchaseId={doc.recordId}/>:null}</div></Sheet>:null}
 </div>;
}

"use client";
import {Scissors,ChevronRight} from 'lucide-react';
import type {SalesVisit,VisitRecord} from '@/lib/threadflo/sales-visit';
import {visitTotals} from '@/lib/threadflo/sales-visit';
import {number} from '@/lib/threadflo/voucher-config';
import {Button,Photo,Empty,money} from '../ui';
export function SalesBill({visit,record,edit,add,scan,charges,tax}:{visit:SalesVisit;record:VisitRecord|null;edit:(id:string)=>void;add:()=>void;scan:()=>void;charges:()=>void;tax:()=>void}){
 const totals=visitTotals(visit),confirmed=visit.status==='confirmed';
 return <section className="sv-bill" aria-label="Bill"><div className="sv-section-heading"><strong>{visit.document.lines.length} items</strong>{!confirmed&&<button onClick={add}>Add item</button>}</div>
  {!visit.document.lines.length?<Empty title="Your bill is empty"><div className="sv-actions"><Button onClick={scan}>Scan item</Button><Button onClick={add}>Browse items</Button></div></Empty>:visit.document.lines.map(line=>{const calculated=totals.lines.find(l=>l.id===line.id),issued=record?.lines?.find(l=>l.id===line.id);return <button className="sv-bill-line" key={line.id} onClick={()=>edit(line.id)}>
   <Photo src={line.photo}/><div><strong>{line.name}</strong><small>{line.code} · {String(line.variant||'')} · {number(line.qty)} {String(line.unit||'pcs')}</small><span className="sv-handover">{confirmed?`${issued?.handed||0}/${number(line.qty)} handed over${issued?.returned?` · ${issued.returned} returned`:''}`:String(line.handover||'Take now')}</span>{line.service&&<div className="sv-service"><strong><Scissors/>{String(line.service)} · {number(line.serviceCharge)>0?money(number(line.serviceCharge)):'included'}</strong><small>{String(line.readyDate||'Ready date needed')}{confirmed&&issued?.task_id?' · Task created':''}</small></div>}</div><b>{money(issued?.total??calculated?.amount??0)}</b>
  </button>})}
  <button className="sv-disclosure" onClick={charges}><span><strong>Discounts & charges</strong><small>{totals.disc||totals.charges?`${money(totals.disc)} line discounts · ${money(totals.charges+totals.chargeTax)} net charges`:'None added'}</small></span><ChevronRight/></button>
  <button className="sv-disclosure" onClick={tax}><span>GST {visit.document.h.tax_inclusive?'included':'additional'}</span><span>Details</span></button>
  {confirmed&&<div className="sv-summary"><div><span>Sale total</span><b>{money(record?.total||0)}</b></div><div><span>Returns</span><b>{money(record?.returned||0)}</b></div><div><span>Recorded / applied</span><b>{money(record?.paid||0)}</b></div><div><span>Remaining on this sale</span><b>{money((record?.total||0)-(record?.returned||0)-(record?.paid||0))}</b></div></div>}
 </section>;
}

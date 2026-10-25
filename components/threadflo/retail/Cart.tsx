'use client';
import {ChevronRight,Plus,ScanLine,Scissors,X} from 'lucide-react';
import {visitTotals,type SalesVisit} from '@/lib/threadflo/sales-visit';
import {number} from '@/lib/threadflo/voucher-config';
import {Button,Photo,money} from '../ui';
/** Presentation of the existing durable SalesVisit, never another cart/store. */
export function RetailCart({visit,edit,resolve,remove,add,scan,context,charges}:{visit:SalesVisit;edit:(id:string)=>void;resolve:(id:string)=>void;remove:(id:string)=>void;add:()=>void;scan:()=>void;context:()=>void;charges:()=>void}){
 const t=visitTotals(visit);
 return <section className="retail-cart" aria-label="Cart">
 {!visit.document.lines.length?<p className="retail-muted">Your cart is empty.</p>:null}
 {visit.document.lines.map(line=><article className="retail-cart-line" key={line.id}><Photo src={line.photo}/><div><strong>{line.name}</strong><small>{line.code}{line.pieceColour||(!line.pieceSerialized&&line.variant)?` · ${line.pieceColour||line.variant}`:''}{Number(line.qty)!==1?` · ${number(line.qty)} ${line.unit}`:''}</small><b>{money(t.lines.find(l=>l.id===line.id)?.amount||0)}</b><button className="tf-link" onClick={()=>resolve(line.id)}>{!line.stockId?'Select piece or lot':line.colourWasKnown?'Change piece':line.pieceSerialized?'Edit colour':'Change lot'}</button>{line.service?<small>{String(line.service)} · {String(line.readyDate||'Ready date needed')}</small>:null}</div><button className="sv-icon" aria-label={`Remove ${line.name}`} onClick={()=>remove(line.id)}><X size={18}/></button></article>)}
 <div className="retail-actions"><Button onClick={add}><Plus size={16}/>Add item</Button><Button onClick={scan}><ScanLine size={16}/>Scan</Button></div>
 {visit.document.lines.length?<button className="retail-row" onClick={()=>edit(visit.document.lines[0].id)}><Scissors size={20}/><span>Alteration</span><ChevronRight size={18}/></button>:null}
 <button className="retail-row" onClick={context}><span>Visit details</span><ChevronRight size={18}/></button>
 <button className="retail-row" onClick={charges}><span>Charges and tax</span><ChevronRight size={18}/></button>
 <div className="retail-cart-total"><span>Total</span><strong>{money(t.net)}</strong></div>
 </section>;
}

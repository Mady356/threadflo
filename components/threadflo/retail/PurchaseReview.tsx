'use client';
import {useState} from 'react';
import {Camera,Check,ChevronRight,Pencil,Share2,Printer,Plus} from 'lucide-react';
import {calculate,number,type VoucherDocument,type VoucherLine} from '@/lib/threadflo/voucher-config';
import {invoiceInterstate} from '@/lib/threadflo/purchase-invoice';
import {receiptHasDiscrepancy} from '@/lib/threadflo/retail-workflow';
import {money,Sheet,Button} from '../ui';
import {PurchaseLabels} from './PurchaseLabels';
import {PrimaryActionBar,QuantityInput} from '../foundation';
export function RetailPurchaseReview({doc,errors,busy,photoFor,update,edit,photo,post,leave,share}:{
 doc:VoucherDocument;errors:string[];busy:boolean;photoFor:(line:VoucherLine)=>string|undefined;
 update:(fn:(d:VoucherDocument)=>void)=>void;edit:(key:string)=>void;photo:(index:number)=>void;post:()=>void;leave:()=>void;share:()=>void;
}){
 const [discrepancy,setDiscrepancy]=useState(false),[matching,setMatching]=useState<string|null>(null),[printing,setPrinting]=useState(false);
 const recorded=Boolean(doc.confirmed)||doc.h.purchase_stage==='received',t=calculate(doc,invoiceInterstate(doc));
 const line=doc.lines.find(l=>l.id===matching);
 let candidates:{id:string;name:string;code:string;photo?:string}[]=[];
 try{candidates=JSON.parse(String(line?.matchCandidates||'[]'));}catch{/* A malformed proposal cannot become an identity choice. */}
 return <>
 <div className="retail-purchase">
  <button className="retail-row retail-supplier" disabled={recorded} onClick={()=>edit('supplier')}><span><strong>{String(doc.h.supplier_name||'Choose supplier')}</strong><small>{doc.h.supplier_gstin?`Supplier · GSTIN ending ${String(doc.h.supplier_gstin).slice(-3)}`:'Supplier'}</small></span><ChevronRight size={20}/></button>
  {recorded?<p className="retail-recorded" role="status"><Check size={16}/>{doc.confirmed?'Recorded':'Received · accounting review needed'}</p>:null}
  <section className="retail-purchase-items"><header><h2>Items</h2>{!recorded?<button className="pe-link" onClick={()=>{const i=doc.lines.findIndex(l=>!l.pid&&!photoFor(l));if(i>=0)photo(i);else if(doc.lines.length)photo(0);}}><Camera size={16}/>Item photos</button>:null}</header>
  {doc.lines.map((l,i)=><article className="retail-purchase-line" key={l.id}>
   <button className="retail-item-photo" aria-label={`${photoFor(l)?'View':'Add'} photo for ${l.name}`} disabled={recorded} onClick={()=>photo(i)}>{photoFor(l)?<img src={photoFor(l)} alt=""/>:<Camera size={24}/>}</button>
   <div><strong>{l.name}</strong><small>{String(l.supplierCode||l.code||'Item code')} · {number(l.qty)} {String(l.unit||'pcs')} · {money(number(l.rate))}</small>
   {l.purchaseMatch==='ambiguous'&&!recorded?<button className="pe-link" onClick={()=>setMatching(l.id)}>Choose design</button>:null}
   {l.visualUploadStatus==='failed'?<small role="status">Photo retained · retry from Item photos</small>:null}
   {recorded&&(Number(l.receivedQty??l.qty)!==number(l.qty)||number(l.heldQty)>0)?<small>Received {Number(l.receivedQty??l.qty)} · held {number(l.heldQty)}</small>:null}
   </div>{!recorded?<button className="retail-edit" aria-label={`Edit ${l.name}`} onClick={()=>edit(`line:${l.id}`)}><Pencil size={20}/></button>:null}
  </article>)}
  {!recorded?<button className="pe-link" onClick={()=>update(d=>{d.lines.push({id:crypto.randomUUID(),pid:'',name:'New item',code:'',supplierCode:'',category:'',qty:1,unit:'pcs',rate:0,gst:0,purchaseNewItem:true});})}><Plus size={16}/>Add item</button>:null}
  </section>
  <section className="retail-amounts"><button className="retail-row" disabled={recorded} onClick={()=>edit('totals')}><h2>Amounts</h2><ChevronRight size={20}/></button><dl><div><dt>Items</dt><dd>{money(t.goodsTaxable)}</dd></div><div><dt>GST</dt><dd>{money(t.cgst+t.sgst+t.igst)}</dd></div>{t.charges?<div><dt>Charges and discounts</dt><dd>{money(t.charges)}</dd></div>:null}</dl></section>
  {!recorded?<>
   <details><summary>Invoice and delivery details</summary><button className="retail-row" onClick={()=>edit('invoice')}>Invoice details<ChevronRight size={20}/></button><button className="retail-row" onClick={()=>edit('transport')}>Transport<ChevronRight size={20}/></button></details>
   <label className="retail-receipt-check"><input type="checkbox" checked={doc.h.physical_receipt_confirmed===true} onChange={e=>update(d=>{d.h.physical_receipt_confirmed=e.target.checked;})}/>Goods physically received</label>
   <button className="pe-link" onClick={()=>setDiscrepancy(v=>!v)}>Short or held delivery</button>
   {discrepancy?<div className="retail-receipt-lines">{doc.lines.map(l=><fieldset key={l.id}><legend>{l.name}</legend><QuantityInput label="Received" unit={String(l.unit||'pcs')} max={number(l.qty)} value={String(l.receivedQty??l.qty)} onChange={e=>update(d=>{d.lines.find(x=>x.id===l.id)!.receivedQty=e.target.value;})}/><QuantityInput label="Held" unit={String(l.unit||'pcs')} max={Number(l.receivedQty??l.qty)} value={String(l.heldQty||0)} onChange={e=>update(d=>{d.lines.find(x=>x.id===l.id)!.heldQty=e.target.value;})}/></fieldset>)}<p className="retail-muted">The supplier invoice stays unchanged. Short or held receipts require accounting review.</p></div>:null}
  </>:null}
  {errors.length&&!recorded?<ul className="retail-error" aria-label="Details to check">{errors.map(e=><li key={e}>{e}</li>)}</ul>:null}
 </div>
 <PrimaryActionBar className="retail-purchase-dock"><div><span>Invoice total</span><strong>{money(t.net)}</strong></div><div className="retail-actions">{recorded?<><Button onClick={share}><Share2 size={18}/>Share</Button><Button variant="primary" onClick={()=>setPrinting(true)} disabled={!doc.recordId}><Printer size={18}/>Print labels</Button></>:<><Button disabled={busy} onClick={leave}>Save draft</Button><Button variant="primary" disabled={busy||errors.length>0} onClick={post}>{busy?'Recording…':receiptHasDiscrepancy(doc)?'Record receipt':'Record purchase'}</Button></>}</div></PrimaryActionBar>
 {matching&&line?<Sheet title="Match invoice design" onClose={()=>setMatching(null)}><div className="retail-form">{candidates.map(c=><button className="retail-row" key={c.id} onClick={()=>{update(d=>{const selected=d.lines.find(l=>l.id===line.id);if(selected){selected.selectedProductId=c.id;delete d.h.retail_matching_key;}});setMatching(null);}}><span><strong>{c.name}</strong><small>{c.code}</small></span><ChevronRight/></button>)}</div></Sheet>:null}
 {printing&&doc.recordId?<PurchaseLabels purchaseId={doc.recordId} onClose={()=>setPrinting(false)}/>:null}
 </>;
}

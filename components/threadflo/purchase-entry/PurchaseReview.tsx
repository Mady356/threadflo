"use client";
import { useEffect, useState, type ReactNode } from 'react';
import { Camera, Check, ChevronDown } from 'lucide-react';
import { calculate, number, type VoucherDocument, type VoucherLine } from '@/lib/threadflo/voucher-config';
import { invoiceInterstate } from '@/lib/threadflo/purchase-invoice';
import type { PurchaseSource } from '@/lib/threadflo/purchase-source';
import { money } from '../ui';

type Props = {
  doc: VoucherDocument;
  source: PurchaseSource;
  errors: string[];
  busy: boolean;
  photoFor: (line: VoucherLine) => string | undefined;
  update: (fn: (doc: VoucherDocument) => void) => void;
  onEdit: (section: string) => void;
  onPhoto: (index: number) => void;
  onRetryPhoto: (index: number) => void;
  onRemove: (id: string) => void;
  onPost: () => void;
  onClose: () => void;
};

function ReviewSection({ attention=false, summary, children }: { attention?: boolean; summary: ReactNode; children: ReactNode }) {
  const [open,setOpen]=useState(attention);
  // Resolving an exception must not close a field while the operator is typing.
  useEffect(()=>{if(attention)setOpen(true);},[attention]);
  return <details className="pe-review-card" open={open} onToggle={e=>setOpen(e.currentTarget.open)}><summary>{summary}</summary>{children}</details>;
}

/** One review surface: exceptions first, confident details disclosed on demand. */
export function PurchaseReview(p: Props) {
  const { doc, source: src, errors, busy } = p;
  const [editing, setEditing] = useState<string | null>(null);
  const t = calculate(doc, invoiceInterstate(doc));
  const posted = Boolean(doc.confirmed), locked = posted || doc.h.purchase_stage === 'received' || busy;
  const supplier = String(doc.h.supplier_name || src.supplier(String(doc.h.party || ''))?.name || 'Add supplier');
  const mismatch = doc.sourceTotal !== undefined && Math.abs(doc.sourceTotal - t.net) > 1;
  const uncertain = doc.h.purchase_supplier_state === 'uncertain';
  const setH = (key: string, value: string) => p.update(d => { d.h[key] = value; d.h.purchase_user_edited = true; d.conf[key] = 'u'; d.reviewHolds = (d.reviewHolds || []).filter(h => h.field !== key && !h.field.endsWith(`.${key}`)); });
  const field = (key: string, label: string, type = 'text') => <label key={key}>{label}<input type={type} step={type === 'number' ? 'any' : undefined} disabled={locked || Boolean(doc.h.party) && ['supplier_name','supplier_gstin'].includes(key)} value={String(doc.h[key] ?? '')} onChange={e => setH(key,e.target.value)}/></label>;
  const supplierOpen = !doc.h.supplier_name && !doc.h.party || uncertain;
  const quantities=new Map<string,number>();
  doc.lines.forEach(line=>{const unit=String(line.unit||'pcs');quantities.set(unit,(quantities.get(unit)||0)+number(line.qty));});
  const stock=Array.from(quantities,([unit,qty])=>`${qty.toLocaleString('en-IN')} ${unit}`).join(', ')||'items';
  return <>
    <div className="pe-review pe-unified-review">
      <div className={`pe-review-status ${errors.length ? 'attention' : 'clear'}`} role="status">{posted?'Posted':errors.length ? `${errors.length} ${errors.length === 1 ? 'detail needs' : 'details need'} attention` : <><Check size={16}/> Ready to post</>}<span>{String(doc.h.bill_no || 'Invoice no. missing')}</span></div>
      {errors.length ? <section className="pe-review-exceptions" aria-label="Details to check"><ul>{errors.map(error => <li key={error}>{error}</li>)}</ul></section> : null}
      <ReviewSection attention={supplierOpen} summary={<><strong>{supplier}</strong><span>Supplier <ChevronDown size={16}/></span></>}>
        <div className="pe-editor pe-inline-fields">
          {uncertain ? <div className="pe-uncertain"><p>Is this {String(doc.h.purchase_supplier_candidate_name || 'the existing supplier')}?</p><div><button disabled={locked} onClick={()=>{const candidate=src.supplier(String(doc.h.purchase_supplier_candidate||''));if(!candidate){p.onEdit('supplier');return;}p.update(d=>{d.h.party=candidate.id;d.h.supplier_name=candidate.name;d.h.supplier_gstin=candidate.gstin||'';d.h.purchase_supplier_state='matched';});}}>Use existing supplier</button><button disabled={locked} onClick={()=>p.update(d=>{d.h.party='';d.h.purchase_supplier_state='new';})}>New supplier</button></div></div> : null}
          {field('supplier_name','Supplier name')}{field('supplier_gstin','GSTIN')}
          <button className="pe-link" disabled={locked} onClick={()=>p.onEdit('supplier')}>Address and saved suppliers</button>
        </div>
      </ReviewSection>
      <ReviewSection attention={!doc.h.bill_no || !doc.h.godown} summary={<><strong>{String(doc.h.bill_no || 'Add invoice details')}</strong><span>{String(doc.h.date || '')}<ChevronDown size={16}/></span></>}>
        <div className="pe-editor pe-inline-fields">{field('bill_no','Invoice no.')}{field('date','Invoice date','date')}
          <label>Receive at<select disabled={locked} value={String(doc.h.godown || '')} onChange={e=>setH('godown',e.target.value)}><option value="">Choose location</option>{src.locations.filter(l=>l.company_entity_id===doc.h.company_entity_id).map(l=><option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
          <button className="pe-link" disabled={locked} onClick={()=>p.onEdit('invoice')}>Terms and buyer details</button>
        </div>
      </ReviewSection>
      <section className="pe-review-card pe-review-items" aria-label="Invoice items">
        <div className="pe-items-heading"><strong>{doc.lines.length} {doc.lines.length===1?'item':'items'}</strong><span>Tap a photo to replace</span></div>
        {t.lines.map((line,index)=><div className="pe-review-line" key={line.id}>
          <div className="pe-item">
            <button className="pe-item-photo" disabled={locked} aria-label={`${p.photoFor(line)?'Replace':'Add'} photo for ${line.name}`} onClick={()=>p.onPhoto(index)}>{p.photoFor(line)?<img src={p.photoFor(line)} alt=""/>:<Camera size={20}/>}</button>
            <button className="pe-edit pe-item-info" disabled={locked} aria-expanded={editing===line.id} onClick={()=>setEditing(editing===line.id?null:line.id)}><strong>{line.name || line.supplierCode || 'Name not read'}</strong><small>{number(line.qty)} {String(line.unit||'pcs')} × {money(number(line.rate))}</small><small>{line.visualUploadStatus==='failed'?'Photo upload paused':line.visualUploadStatus==='uploading'||line.visualUploadStatus==='pending'?'Photo saved on device':p.photoFor(line)?'Photo added':'No photo'}</small></button>
            <span className="pe-item-amount">{money(line.taxable)}</span>
          </div>
          {line.visualUploadStatus==='failed'?<button className="pe-link" disabled={busy} onClick={()=>p.onRetryPhoto(index)}>Retry photo upload</button>:null}
          {editing===line.id || !line.code || !line.supplierCode && !line.pid || line.ocrUnresolved ? <div className="pe-editor pe-inline-fields">
            {([['name','Item name'],['supplierCode','Supplier item code'],['code','Business code'],['qty','Quantity'],['rate','Rate']] as const).map(([key,label])=><label key={key}>{label}<input disabled={locked || key==='code' && Boolean(line.pid)} type={key==='qty'||key==='rate'?'number':'text'} step="any" value={String(line[key]??'')} onChange={e=>{
              const value=e.target.value;
              p.update(d=>{d.lines[index][key]=value;if(key==='supplierCode')src.mapItems({...d,lines:[d.lines[index]]});if(key==='qty'||key==='rate')delete d.lines[index].ocrUnresolved;d.reviewHolds=(d.reviewHolds||[]).filter(h=>!h.field.startsWith(`items.${index}`));});
              if(key==='supplierCode')void src.prepareSupplier(String(doc.h.party||''),String(doc.h.company_entity_id||src.activeEntityId)).then(()=>p.update(d=>{const current=d.lines.find(l=>l.id===line.id);if(current)src.mapItems({...d,lines:[current]});})).catch(()=>undefined);
            }}/></label>)}
            <button className="pe-link" disabled={locked} onClick={()=>p.onEdit(`line:${index}`)}>Supplier code, tax and other details</button>
            <div className="pe-actions"><button className="pe-link pe-destructive" disabled={locked} onClick={()=>p.onRemove(line.id)}>Remove item</button><button className="pe-secondary" onClick={()=>setEditing(null)}>Done</button></div>
          </div>:null}
        </div>)}
        {!locked?<button className="pe-link" onClick={()=>{const id=crypto.randomUUID();p.update(d=>d.lines.push({id,pid:'',name:'New item',code:'',supplierCode:'',qty:1,rate:0,unit:'pcs',gst:5,purchaseNewItem:true}));setEditing(id);}}>+ Add item</button>:null}
      </section>
      <ReviewSection attention={mismatch} summary={<><strong>Total {money(t.net)}</strong><span className={mismatch?'pe-mismatch':''}>{doc.sourceTotal===undefined?'Check amounts':mismatch?'Does not match invoice':'Matches invoice'}<ChevronDown size={16}/></span></>}>
        <div className="pe-editor pe-inline-fields">
          <dl className="pe-review-amounts"><div><dt>Items</dt><dd>{money(t.goodsTaxable)}</dd></div><div><dt>GST</dt><dd>{money(t.igst+t.cgst+t.sgst)}</dd></div>{doc.sourceTotal!==undefined?<div><dt>Supplier invoice</dt><dd>{money(doc.sourceTotal)}</dd></div>:null}{mismatch?<div><dt>Difference</dt><dd>{money(Math.abs(doc.sourceTotal!-t.net))}</dd></div>:null}</dl>
          {field('freight','Freight','number')}{field('packing','Packing','number')}{field('other_ch','Other charges','number')}
          <button className="pe-link" disabled={locked} onClick={()=>p.onEdit('totals')}>Tax, discounts and invoice total</button>
        </div>
      </ReviewSection>
      <details className="pe-review-card"><summary><strong>Transport and delivery</strong><ChevronDown size={16}/></summary><div className="pe-editor pe-inline-fields">{field('transporter','Transporter')}{field('lr_no','LR no.')}<button className="pe-link" disabled={locked} onClick={()=>p.onEdit('transport')}>Other delivery details</button></div></details>
    </div>
    {!posted?<footer className="pe-footer pe-post-footer">
      <p>{doc.h.purchase_stage==='received'?'Stock already received. Posting records':`Adds ${stock} to stock and records`} {money(t.balance)} payable to {supplier}.</p>
      <button className="pe-primary" disabled={busy || errors.length>0} onClick={p.onPost}>{busy?'Posting purchase…':'Post purchase'}</button>
      <button className="pe-link" disabled={busy} onClick={p.onClose}>Save & leave</button>
    </footer>:null}
  </>;
}

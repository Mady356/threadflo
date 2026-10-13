"use client";
import {Camera,Check} from 'lucide-react';
import {calculate,number,type VoucherDocument,type VoucherLine} from '@/lib/threadflo/voucher-config';
import {invoiceInterstate} from '@/lib/threadflo/purchase-invoice';
import type {PurchaseSource} from '@/lib/threadflo/purchase-source';
import {money} from '../ui';

type Props={doc:VoucherDocument;source:PurchaseSource;errors:string[];busy:boolean;photoFor:(line:VoucherLine)=>string|undefined;update:(fn:(doc:VoucherDocument)=>void)=>void;onEdit:(section:string)=>void;onPhoto:(index:number)=>void;onRetryPhoto:(index:number)=>void;onRemove:(id:string)=>void;onPost:()=>void;onClose:()=>void};
const groups=[
 {title:'Supplier',fields:[['supplier_name','Supplier name'],['supplier_gstin','GSTIN'],['supplier_state','State'],['supplier_phone','Phone'],['supplier_address','Address'],['supplier_email','Email']]},
 {title:'Invoice',fields:[['bill_no','Supplier invoice no.'],['date','Invoice date','date'],['pos','Place of supply'],['payment_terms','Payment terms'],['due_date','Due date','date'],['buyer_name','Buyer name'],['buyer_address','Buyer address'],['buyer_gstin','Buyer GSTIN'],['irn','IRN']]},
 {title:'Transport',fields:[['transporter','Transporter'],['lr_no','LR no.'],['lr_date','LR date','date'],['parcels','Parcels','number'],['eway','E-way bill'],['freight_payer','Freight paid by']]},
 {title:'Notes',fields:[['remarks','Remarks']]},
];
export function PurchaseReview(p:Props){
 const {doc,source:src,errors,busy}=p,t=calculate(doc,invoiceInterstate(doc)),posted=Boolean(doc.confirmed),locked=posted||doc.h.purchase_stage==='received'||busy;
 const colourFlow=Number(doc.h.item_identity_version)===2;
 const missing=(key:string)=>doc.h[key]===undefined||doc.h[key]===''||doc.conf[key]==='u';
 const amber=groups.reduce((n,g)=>n+g.fields.filter(([key])=>missing(key)).length,0)+doc.lines.filter(l=>!l.colour&&colourFlow).length+doc.lines.filter(l=>l.qty===''||l.qty===undefined).length;
 const setH=(key:string,value:string)=>p.update(d=>{d.h[key]=value;d.conf[key]='h';d.h.purchase_user_edited=true;d.reviewHolds=(d.reviewHolds||[]).filter(h=>h.field!==key&&!h.field.endsWith(`.${key}`));});
 const field=(key:string,label:string,type='text')=><label key={key}>{label}<input className={missing(key)?'pe-unread':''} placeholder="Not read" type={type} step={type==='number'?'any':undefined} disabled={locked||Boolean(doc.h.party)&&['supplier_name','supplier_gstin'].includes(key)} value={String(doc.h[key]??'')} onChange={e=>setH(key,e.target.value)}/></label>;
 const editLine=(id:string,key:string,value:string)=>p.update(d=>{const line=d.lines.find(l=>l.id===id);if(!line)return;line[key]=value;if(key==='unit'&&line.colourGroupId)d.lines.filter(l=>l.colourGroupId===line.colourGroupId).forEach(l=>l.unit=value);if(['qty','rate'].includes(key))delete line.ocrUnresolved;if(['supplierCode','category'].includes(key))src.mapItems({...d,lines:[line]});});
 const quantities=new Map<string,number>();doc.lines.forEach(l=>quantities.set(String(l.unit||'pcs'),(quantities.get(String(l.unit||'pcs'))||0)+number(l.qty)));
 const stock=Array.from(quantities).map(([unit,qty])=>`${qty.toLocaleString('en-IN')} ${unit}`).join(', ');
 const supplier=String(doc.h.supplier_name||src.supplier(String(doc.h.party||''))?.name||'Supplier');
 return <><div className="pe-review pe-flat-review">
  <div className={`pe-review-status ${amber?'attention':'clear'}`} role="status">{posted?'Posted':amber?`${amber} to check`: <><Check size={16}/>All read</>}<small>Optional blanks do not prevent posting</small></div>
  {errors.length?<section className="pe-review-exceptions" aria-label="Details to check"><ul>{errors.map(error=><li key={error}>{error}</li>)}</ul></section>:null}
  {groups.map(group=><section className="pe-review-card" key={group.title}><h2>{group.title}</h2><div className="pe-editor pe-inline-fields">{group.fields.map(([key,label,type])=>field(key,label,type))}
   {group.title==='Supplier'?<><button className="pe-link" disabled={locked} onClick={()=>p.onEdit('supplier')}>Choose saved supplier</button>{doc.h.purchase_supplier_state==='uncertain'?<div className="pe-uncertain"><p>Is this {String(doc.h.purchase_supplier_candidate_name||'the saved supplier')}?</p><button disabled={locked} onClick={()=>{const candidate=src.supplier(String(doc.h.purchase_supplier_candidate||''));if(!candidate){p.onEdit('supplier');return;}p.update(d=>Object.assign(d.h,{party:candidate.id,supplier_name:candidate.name,supplier_gstin:candidate.gstin||'',purchase_supplier_state:'matched'}));}}>Use saved supplier</button><button disabled={locked} onClick={()=>p.update(d=>Object.assign(d.h,{party:'',purchase_supplier_state:'new'}))}>New supplier</button></div>:null}</>:null}
   {group.title==='Invoice'?<><label>Received at<select disabled={locked} className={!doc.h.godown?'pe-unread':''} value={String(doc.h.godown||'')} onChange={e=>setH('godown',e.target.value)}><option value="">Choose location</option>{src.locations.filter(l=>l.company_entity_id===doc.h.company_entity_id).map(l=><option key={l.id} value={l.id}>{l.name}</option>)}</select></label><label className="pe-checkbox"><input type="checkbox" disabled={locked} checked={Boolean(doc.h.reverse)} onChange={e=>p.update(d=>{d.h.reverse=e.target.checked;})}/>Reverse charge</label></>:null}
  </div></section>)}
  <section className="pe-review-card" aria-label="Invoice items"><h2>Items</h2>
   {t.lines.map((line,index)=><div className="pe-review-line" key={line.id}>
    <div className="pe-item"><button className="pe-item-photo" disabled={locked} aria-label={`${p.photoFor(line)?'Replace':'Take'} photo for colour ${line.colourIndex||1} of ${line.name}`} onClick={()=>p.onPhoto(index)}>{p.photoFor(line)?<img src={p.photoFor(line)} alt=""/>:<Camera size={22}/>}</button><div className="pe-item-info"><code>{line.code||'Code pending'}</code><p>{line.name}</p><small>HSN {String(line.hsn||'Not read')} · GST {number(line.gst)}%</small><p><span className="pe-item-tag">{line.purchaseNewItem?'New':'Existing item'}</span> {colourFlow?<span className={!line.colour?'pe-colour-pending':''}>{line.colour?String(line.colour):'Colour pending'}</span>:null}</p></div></div>
    {colourFlow&&line.colourGroupId?<p className="pe-group-hint">Colour {String(line.colourIndex)} of {String(line.colourCount)} · invoice line total {String(line.invoiceQty)} {String(line.unit||'pcs')}</p>:null}
    <div className="pe-editor pe-inline-fields">
     {([['qty','Quantity'],['unit','Unit'],['rate','Rate'],['disc','Discount %'],['supplierCode','Supplier item code'],['name','Invoice description'],['category','Product'],['hsn','HSN'],['gst','GST %']] as const).map(([key,label])=><label key={key}>{label}<input disabled={locked} className={line[key]===''||line[key]===undefined?'pe-unread':''} placeholder={key==='qty'?'Enter quantity':'Not read'} type={['qty','rate','disc','gst'].includes(key)?'number':'text'} min={['qty','rate','disc','gst'].includes(key)?0:undefined} step="any" value={String(line[key]??'')} onChange={e=>editLine(line.id,key,e.target.value)}/></label>)}
     <div className="pe-derived"><span>Amount</span><strong>{money(line.taxable)}</strong></div>
    </div>
    {line.visualUploadStatus==='failed'?<button className="pe-link" disabled={busy} onClick={()=>p.onRetryPhoto(index)}>Retry saved photo upload</button>:null}
    {!locked&&!colourFlow?<button className="pe-link" onClick={()=>p.onRemove(line.id)}>Remove item</button>:null}
   </div>)}
   {!locked?<button className="pe-link" onClick={()=>p.update(d=>{d.lines.push({id:crypto.randomUUID(),pid:'',name:'New item',code:'',supplierCode:'',category:'',qty:colourFlow?'':1,rate:0,unit:'pcs',gst:5,purchaseNewItem:true});})}>+ Add invoice line</button>:null}
   {colourFlow&&doc.lines.some(l=>!l.colourGroupId)?<p>For a new invoice line, enter its invoice quantity and product, then take its colour photos.</p>:null}
  </section>
  <section className="pe-review-card"><h2>Charges and tax</h2><div className="pe-editor pe-inline-fields">
   <label>Overall discount %<input type="number" min={0} max={100} step="any" disabled={locked} value={doc.h.discount_percent!==undefined?String(doc.h.discount_percent):t.goodsTaxable?String(Math.round(number(doc.h.discount_ch)/t.goodsTaxable*10000)/100):''} onChange={e=>setH('discount_percent',e.target.value)}/></label>
   {field('freight','Freight','number')}{field('packing','Packing','number')}{field('other_ch','Other charges','number')}
   {field('freight_gst','Freight GST %','number')}{field('packing_gst','Packing GST %','number')}{field('other_ch_gst','Other charges GST %','number')}
   <label>Supplier invoice amount<input disabled={locked} className={doc.sourceTotal===undefined?'pe-unread':''} type="number" step="0.01" placeholder="Not read" value={doc.sourceTotal??''} onChange={e=>p.update(d=>{d.sourceTotal=e.target.value===''?undefined:Number(e.target.value);})}/></label>
   <label>Tax treatment<select disabled={locked} value={String(doc.h.tax_treatment||'')} onChange={e=>setH('tax_treatment',e.target.value)}><option value="">From invoice / GSTINs</option><option value="igst">IGST</option><option value="cgst_sgst">CGST + SGST</option></select></label>
  </div><dl className="pe-review-amounts">{[['Gross',t.gross],['Line discounts',t.disc],['Overall discount',t.overallDiscount],['Taxable value',t.taxable],['IGST',t.igst],['CGST',t.cgst],['SGST',t.sgst],['Round off',t.round],['Bill amount',t.net]].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{money(Number(value))}</dd></div>)}</dl></section>
 </div>{!posted?<footer className="pe-footer pe-post-footer"><p>{doc.h.purchase_stage==='received'?'Stock already received':`Adds ${stock||'items'} to stock`} · {doc.lines.filter(l=>l.purchaseNewItem).length} new · {money(t.net)} payable to {supplier}</p><button className="pe-primary" disabled={busy||errors.length>0} onClick={p.onPost}>{busy?'Posting purchase…':'Post purchase'}</button><button className="pe-link" disabled={busy} onClick={p.onClose}>Save & leave</button></footer>:null}</>;
}

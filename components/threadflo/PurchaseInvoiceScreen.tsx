"use client";
import { PrintDocumentButton } from "@/components/bridge/PrintDocumentButton";
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Camera } from 'lucide-react';
import type { Store } from '@/lib/threadflo/data';
import type { VoucherDocument } from '@/lib/threadflo/voucher-config';
import { calculate, number } from '@/lib/threadflo/voucher-config';
import { invoiceInterstate, invoiceMismatch, purchaseStage } from '@/lib/threadflo/purchase-invoice';
import { PurchaseInvoiceDocument } from './PurchaseInvoiceDocument';
import { money } from './ui';
import { InvoiceMasterPicker } from './InvoiceMasterPicker';
import { useAuth } from '@/lib/auth';
import {InvoiceEvidence} from '@/components/vision/InvoiceEvidence';

type Props = { doc: VoucherDocument; s: Store; sessionConfirmed: boolean; busy: boolean; saveStatus: string; error: string;
  update: (fn: (doc: VoucherDocument) => void) => void; onClose: () => void; onSource: () => void; onAdd: () => void;
  onNewParty: () => void; onSetup: (index: number) => void; onPhoto: (index: number) => void; onLink: (index: number, id: string) => void;
  onReceive: () => void; onPost: () => void; blockers: string[]; draftError?: string; onRetryDraft?: () => void };
const TRANSPORT = [['transporter','Transporter'],['lr_no','LR no.'],['lr_date','LR date'],['vehicle','Vehicle'],['eway','E-way bill'],['parcels','Packages'],['weight','Weight (kg)']];

export function PurchaseInvoiceScreen(p: Props) {
  const auth = useAuth();
  const canPost = ['owner','admin','manager'].includes(auth.user?.role||'');
  const { doc, s } = p, h = doc.h, stage = purchaseStage(doc), t = calculate(doc, invoiceInterstate(doc));
  const [selected,setSelected] = useState<string|null>(null), [zoom,setZoom] = useState(false), [width,setWidth] = useState(390), [height,setHeight] = useState(1123), [search,setSearch] = useState('');
  const canvas = useRef<HTMLDivElement>(null), page = useRef<HTMLDivElement>(null);
  const screen=useRef<HTMLElement>(null),[screenHeight,setScreenHeight]=useState<number>();
  useLayoutEffect(()=>{
    const measure=()=>setScreenHeight(Math.max(240,(window.visualViewport?.height||window.innerHeight)-(screen.current?.getBoundingClientRect().top||0)));
    measure();window.visualViewport?.addEventListener('resize',measure);window.addEventListener('resize',measure);
    return()=>{window.visualViewport?.removeEventListener('resize',measure);window.removeEventListener('resize',measure)};
  },[]);
  const supplier = s.parties.find(x=>x.id===h.party) || (h.party && h.supplier_name ? {name:String(h.supplier_name),gstin:String(h.supplier_gstin||'')} : undefined), buyer = s.companyEntities.find(x=>x.id===(h.company_entity_id||s.activeEntityId));
  const receivingLocation = s.locations.find(x=>x.id===h.godown&&x.company_entity_id===buyer?.id);
  const receiptBlocker = !supplier ? 'Choose a supplier before receiving' : !receivingLocation ? 'Choose a receiving location' : p.blockers[0];
  const mismatch = invoiceMismatch(doc), received = stage !== 'draft';
  const flags = Array.from(new Set([...(!supplier?['supplier']:[]), ...(!receivingLocation?['meta']:[]), ...doc.lines.filter(l=>l.needsSetup||!l.name||l.ocrUnresolved).map(l=>`line:${l.id}`),
    ...Object.entries(doc.conf).filter(([,value])=>value==='w').map(([key])=>TRANSPORT.some(([field])=>field===key)?'transport':['freight','packing','discount_ch','other_ch'].includes(key)?'charges':['party','supplier_gstin','supplier_phone','supplier_address'].includes(key)?'supplier':'meta'), ...(mismatch&&!h.total_deferred?['total']:[])]));
  const fit = Math.min(1,(width-24)/794), scale = selected ? Math.min(1,(width-24)/370) : zoom ? Math.min(1,Math.max(.78,fit)) : fit;
  useLayoutEffect(()=>{
    const node=canvas.current;if(!node)return;
    const observer=new ResizeObserver(()=>setWidth(node.clientWidth));observer.observe(node);setWidth(node.clientWidth);
    return()=>observer.disconnect();
  },[]);
  useLayoutEffect(()=>{
    const node=page.current;if(!node)return;
    const observer=new ResizeObserver(()=>setHeight(node.scrollHeight));observer.observe(node);setHeight(node.scrollHeight);
    return()=>observer.disconnect();
  },[]);
  useEffect(()=>{
    const position=()=>{
      const region=Array.from(page.current?.querySelectorAll<HTMLElement>('[data-invoice-region]')||[]).find(el=>el.dataset.invoiceRegion===selected);
      const root=page.current;
      if(region&&root){const r=region.getBoundingClientRect(),box=root.getBoundingClientRect(),currentScale=box.width/794;canvas.current?.scrollTo({top:(r.top-box.top)/currentScale*scale-16,left:(r.left-box.left)/currentScale*scale-8,behavior:'auto'});}
      else canvas.current?.scrollTo({top:0,left:0,behavior:'auto'});
    };const frame=requestAnimationFrame(position),settled=setTimeout(position,320);return()=>{cancelAnimationFrame(frame);clearTimeout(settled)};
  },[selected,scale]);
  const select=(key:string)=>{if(stage==='posted'||p.busy)return;setSelected(key);setSearch('');};
  const next=()=>select(flags[(flags.indexOf(selected||'')+1)%flags.length]||'total');
  const setH=(key:string,value:string|boolean)=>p.update(d=>{d.h[key]=value;d.conf[key]='u';if(key==='transporter')delete d.h.transporter_id;if(key==='supplier_gstin'||key==='buyer_gstin')d.h.inv_ac=invoiceInterstate(d)?'Purchase - Interstate':'Purchase - Local';});
  const field=(key:string,label:string,type='text',locked=false)=><label className="pi-field" key={key}><span>{label}</span><input aria-label={label} type={type} step={type==='number'?'any':undefined} inputMode={type==='number'?'decimal':undefined} disabled={locked} value={String(h[key]??'')} onChange={e=>setH(key,e.target.value)}/></label>;
  const chips=(key:string,label:string,values:string[])=><div className="pi-choices"><label>{label}</label><div>{values.map(value=><button key={value} type="button" aria-pressed={String(h[key]||'')===value} onClick={()=>setH(key,value)}>{value}</button>)}</div></div>;
  function fieldEditor(key:string){
    if(key==='supplier')return <><label className="pi-section-title">Supplier</label>{received?<p>Supplier is locked after receiving.</p>:<InvoiceMasterPicker kind="supplier" value={supplier?.name||''} initialSearch={!h.party?String(h.supplier_name||h.supplier_guess||doc.extractedInvoice?.supplier.name||''):''} onSelect={row=>p.update(d=>{const sameSeller=row.name.trim().toLowerCase()===String(d.h.supplier_name||d.h.supplier_guess||d.extractedInvoice?.supplier.name||'').trim().toLowerCase();d.h.party=row.id;d.h.supplier_name=row.name;d.h.supplier_gstin=row.gstin||(sameSeller?d.h.supplier_gstin:'')||'';d.h.supplier_phone=row.phone||(sameSeller?d.h.supplier_phone:'')||'';d.h.supplier_address=row.location||(sameSeller?d.h.supplier_address:'')||'';d.conf.party='u';})}/ >}{field('supplier_address','Address')}{field('supplier_phone','Phone')}{field('supplier_gstin','Supplier GSTIN')}</>;
    if(key==='meta')return <><div className="pi-fields">{field('bill_no','Supplier invoice no.','text',received)}{field('date','Invoice date','date')}{field('due_date','Payment due','date')}{field('buyer_gstin','Buyer GSTIN')}{field('buyer_address','Buyer address')}</div><InvoiceMasterPicker kind="agent" value={String(h.agent||'')} onSelect={row=>p.update(d=>{d.h.agent=row.name;d.h.agent_id=row.id;})}/><div className="pi-choices"><label>Received at</label><div>{s.locations.filter(l=>l.company_entity_id===buyer?.id).map(l=><button key={l.id} disabled={received} aria-pressed={h.godown===l.id} onClick={()=>setH('godown',l.id)}>{l.name}</button>)}</div></div>{chips('payment_terms','Payment terms',['Immediate','15 days','30 days','45 days','60 days'])}<div className="pi-choices"><label>Reverse charge</label><div>{[false,true].map(value=><button key={String(value)} aria-pressed={Boolean(h.reverse)===value} onClick={()=>setH('reverse',value)}>{value?'Yes':'No'}</button>)}</div></div></>;
    if(key.startsWith('line:')){
      const index=doc.lines.findIndex(l=>`line:${l.id}`===key),line=doc.lines[index];if(!line)return null;
      const set=(name:string,value:string)=>p.update(d=>{d.lines[index][name]=value;if(['qty','rate'].includes(name))delete d.lines[index].ocrUnresolved;});
      return <><div className="pi-section-title">Item {index+1}</div>{!received&&<><input className="pi-search" aria-label="Search products" placeholder="Find existing product or code" value={search} onChange={e=>setSearch(e.target.value)}/>{search&&<div className="pi-search-results">{s.products.filter(x=>`${x.title} ${x.business_product_code}`.toLowerCase().includes(search.toLowerCase())).slice(0,6).map(x=><button key={x.id} onClick={()=>{p.onLink(index,x.id);setSearch('');}}>{x.title}<small>{x.business_product_code}</small></button>)}</div>}</>}
        <label className="pi-field">Name<input value={line.name} aria-label="Item name" onChange={e=>set('name',e.target.value)}/></label>
        <div className="pi-fields">{[['hsn','HSN'],['qty','Quantity'],['rate','Rate']].map(([name,label])=><label className="pi-field" key={name}>{label}<input aria-label={label} disabled={received&&name==='qty'} type={name==='hsn'?'text':'number'} step="any" value={String(line[name]??'')} onChange={e=>set(name,e.target.value)}/></label>)}</div>
        {[['unit','Unit',['pcs','set','mtr','kg']],['gst','GST',['0','5','12','18']]] .map(([name,label,values])=><div className="pi-choices" key={String(name)}><label>{label}</label><div>{(values as string[]).map(value=><button key={value} disabled={received&&name==='unit'} aria-pressed={String(line[String(name)]||'0')===value} onClick={()=>set(String(name),value)}>{value}{name==='gst'?'%':''}</button>)}</div></div>)}
        <div className="pi-edit-actions"><button onClick={()=>{setSelected(null);p.onPhoto(index);}}><Camera size={16}/> {line.photo?'Review photo':'Add photo'}</button>{line.needsSetup&&<button onClick={()=>{setSelected(null);p.onSetup(index);}}>Create / set up product</button>}{!received&&<button onClick={()=>{p.update(d=>d.lines.splice(index,1));setSelected(null);}}>Remove item</button>}</div><p className="pi-editor-hint">{line.visualStatus==='processing'?'Reading photo… You can keep editing.':[line.visualColorName,line.visualFabric,line.visualDecoration].filter(Boolean).join(' · ')}</p></>;
    }
    if(key==='transport')return <>{field('transporter','Transporter name')}<InvoiceMasterPicker kind="transporter" value={String(h.transporter||'')} onSelect={row=>p.update(d=>{d.h.transporter=row.name;d.h.transporter_id=row.id;d.conf.transporter='u';})}/><div className="pi-fields">{TRANSPORT.filter(([name])=>name!=='transporter').map(([name,label])=>field(name,label,name==='lr_date'?'date':['parcels','weight'].includes(name)?'number':'text'))}</div></>;
    if(key==='tax')return <>{field('supplier_gstin','Supplier GSTIN')}{field('buyer_gstin','Buyer GSTIN')}<p className="pi-editor-hint">Tax treatment is recalculated from the GSTIN state codes. Edit an item to change its GST rate.</p></>;
    if(key==='charges')return <>{[['freight','Delivery'],['packing','Packing'],['other_ch','Other charges'],['discount_ch','Overall discount']].map(([name,label])=>field(name,label,'number'))}</>;
    if(key==='total')return <><label className="pi-field">Supplier invoice total<input type="number" step="any" aria-label="Supplier invoice total" value={doc.sourceTotal??''} onChange={e=>p.update(d=>{d.sourceTotal=e.target.value===''?undefined:Number(e.target.value);d.h.total_deferred=false;})}/></label><p>Calculated total {money(t.net)}</p>{mismatch&&<><p className="pi-editor-hint">Check delivery, discounts and item amounts against the original invoice. You can receive stock now, but posting waits until this is resolved.</p><button onClick={()=>p.update(d=>{d.h.total_deferred=true;d.h.team_notes=`${String(d.h.team_notes||'')}\nTotal mismatch needs owner approval (${s.activeUser.name}).`.trim();})}>Leave for owner review</button></>}</>;
    return null;
  }
  const editor=(key:string)=><><InvoiceEvidence doc={doc} field={key}/>{fieldEditor(key)}</>;
  const label=selected?.startsWith('line:')?'Item details':({supplier:'Supplier',meta:'Invoice details',transport:'Transport',charges:'Charges',total:'Supplier total',tax:'Tax details'}[selected||'']||'');
  const invoiceNumber=String(h.bill_no||'').trim().toLowerCase();
  const possibleDuplicates=invoiceNumber&&h.party?s.purchases.filter(x=>x.id!==doc.recordId&&x.status!=='cancelled'&&x.supplier_id===h.party&&String(x.invoice_number||'').trim().toLowerCase()===invoiceNumber&&(x.invoice_date===h.date||Math.abs(x.total-t.net)<=1)):[];
  return <section className="pi-screen" ref={screen} style={{height:screenHeight}}>
    <div className="pi-status" data-noprint>{p.sessionConfirmed&&<span>{s.businessGroup.name} · {auth.user?.name}</span>}</div>
    <header className="pi-toolbar" data-noprint><button className="pi-back" disabled={p.busy} onClick={p.onClose}><ChevronLeft size={20}/>Purchase</button><span role="status">{p.busy?'Saving…':p.saveStatus}</span><div><button onClick={()=>{setSelected(null);setZoom(!zoom);}}>{zoom?'Fit':'Zoom'}</button><button disabled={p.busy} onClick={p.onSource}>Invoice</button><button onClick={()=>window.print()}>PDF</button></div></header>
    {stage==='posted'&&doc.recordId&&<div data-noprint><PrintDocumentButton source="purchase" id={doc.recordId}/></div>}
    {flags.length>0&&!selected&&stage!=='posted'&&<div className="pi-checks" data-noprint><span>{flags.length} things to check</span><button onClick={next}>Next <ChevronRight size={15}/></button></div>}
    {p.error&&<p className="pi-error" role="alert" data-noprint>{p.error}</p>}
    {possibleDuplicates.length>0&&stage==='draft'&&<p className="pi-error" role="status" data-noprint>Possible duplicate: this supplier and invoice reference already appear in {possibleDuplicates.length} purchase record(s) with the same date or total. Check the original purchase before receiving. Draft saving remains available.</p>}
    {p.draftError&&<div className="pi-error" role="status" data-noprint><p>{p.draftError}</p><button className="tf-button" disabled={p.busy} onClick={p.onRetryDraft}>Retry cloud save</button></div>}
    <div className="pi-canvas" ref={canvas}><div className="pi-page-box" style={{width:794*scale,height:height*scale}}><div className="pi-scaled-page" ref={page} style={{transform:`scale(${scale})`}}>
      <PurchaseInvoiceDocument doc={doc} supplier={supplier} buyer={{name:buyer?.legal_name||buyer?.name,address:String(h.buyer_address||''),gstin:buyer?.gstin}} location={s.locations.find(x=>x.id===h.godown)?.name} selected={selected} flags={flags} onSelect={stage==='posted'?undefined:select} editor={editor} onAdd={received?undefined:p.onAdd}/>
    </div></div></div>
    <footer className="pi-bottom" data-noprint>{selected?<div className="pi-edit-bar"><div><small>EDITING</small><strong>{label}</strong></div>{flags.length>0&&<button onClick={next}>Next issue</button>}<button className="pi-primary" onClick={()=>{setSelected(null);setZoom(false);}}>Done</button></div>:<><p>{stage==='posted'?'Posted to accounts':stage==='received'?(!canPost?'In stock · an owner or manager must post':mismatch?'In stock · settle the total to post':'In stock · ready for accounts'):receiptBlocker||(mismatch?'Total can be settled after receiving':`Stock goes to ${receivingLocation?.name}`)}</p><button className="pi-primary pi-action" disabled={p.busy||stage==='posted'||(stage==='draft'?Boolean(receiptBlocker):!canPost||mismatch||p.blockers.length>0)} onClick={stage==='draft'?p.onReceive:p.onPost}>{p.busy?(stage==='draft'?'Receiving…':'Posting…'):stage==='draft'?`Receive ${t.qty} items`:stage==='received'?`Post ${money(t.net)}`:'Posted'}</button></>}</footer>
  </section>;
}

'use client';
import {useEffect,useState} from 'react';
import {Plus,ChevronLeft,ChevronRight,ArrowRight,FileText,Package} from 'lucide-react';
import {Button,SearchInput} from '../ui';
import {PrimaryActionBar,QuantityInput} from '../foundation';
import {emptyOrder,type ProductionOrder} from '@/lib/production/orders';
import {ProductionFlow} from './ProductionFlow';

export async function orderJSON(url:string,body?:unknown){
 const response=await fetch(url,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{cache:'no-store'});
 const data=await response.json();if(!response.ok)throw Error(data.error||'Production planning unavailable');return data;
}
export function ProductionOrders({entity,user,canWrite,onIssue}:{entity:string;user:string;canWrite:boolean;onIssue:(order:ProductionOrder)=>void}){
 const [orders,setOrders]=useState<ProductionOrder[]>([]),[pending,setPending]=useState<any[]>([]),[query,setQuery]=useState(''),[draft,setDraft]=useState<ProductionOrder|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[request,setRequest]=useState<any>(null),[refresh,setRefresh]=useState(0);
 const cache=`threadflo:production-order:v1:${user}:${entity}`;
 const [source,setSource]=useState<'sales'|'stock'>('sales');
 const newItem=()=>({id:crypto.randomUUID(),description:'',quantity:1,unit:'pcs',instructions:{text:'',version:1,attachmentIds:[] as string[]}});
 useEffect(()=>{try{const saved=JSON.parse(localStorage.getItem(cache)||'null');if(saved?.entity===entity){setRequest(saved);if(saved.order)setDraft(saved.order);}}catch{setError('Device recovery storage unavailable');}},[cache,entity]);
 useEffect(()=>{let active=true;setLoading(true);void orderJSON(`/api/production/orders?entity=${encodeURIComponent(entity)}`).then(b=>{if(active){setOrders(b.orders);setPending(b.pending);}}).catch(e=>{if(active)setError(e.message);}).finally(()=>{if(active)setLoading(false);});return()=>{active=false;};},[entity,refresh]);
 async function save(body:any){if(busy)return;setBusy(true);setError('');try{localStorage.setItem(cache,JSON.stringify(body));setRequest(body);const result=await orderJSON('/api/production/orders',body);localStorage.removeItem(cache);setRequest(null);setDraft(result.order);setRefresh(n=>n+1);}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 function change(fn:(value:ProductionOrder)=>void){if(request||!draft)return;const next=structuredClone(draft);fn(next);setDraft(next);}
 const q=query.trim().toLowerCase();
 return <section className="pr-orders">
  <SearchInput value={query} onChange={setQuery} placeholder="Search production or customer orders"/>
  {error?<p role="alert" className="pr-warning">{error}</p>:null}
  {request?<div className="pr-card"><p>Save status not confirmed. Retry the original request before editing.</p><Button disabled={busy} onClick={()=>void save(request)}>Check / retry original save</Button></div>:null}
  {loading?<p role="status">Loading production plans…</p>:null}
  <h2 className="pr-prototype-heading">Pending Sales Orders &amp; existing orders</h2>
  <div className="pr-orders-list">
   <p className="pr-list-caption">Pending customer orders</p>
   {pending.filter(p=>`${p.customer} ${p.id} ${p.lines.map((l:any)=>l.name).join(' ')}`.toLowerCase().includes(q)).map(p=><button className="pr-prototype-row" key={p.id} disabled={!canWrite||busy||Boolean(request)} onClick={()=>void save({entity,sourceVisitId:p.id,operationId:crypto.randomUUID()})}><span className="pr-avatar"><FileText size={19}/></span><span className="pr-row-text"><strong>{p.customer}</strong><small>{p.lines.length} items<br/>Create linked Production Order</small></span><ChevronRight size={17}/></button>)}
   {!loading&&!pending.length?<p className="pr-list-empty">No pending customer orders.</p>:null}
   <p className="pr-list-caption">Existing Production Orders</p>
   {orders.filter(o=>[o.reference,o.name,o.workType,...o.items.map(i=>i.description)].join(' ').toLowerCase().includes(q)).map(order=><button className="pr-prototype-row" key={order.id} onClick={()=>{setSource('stock');setDraft(structuredClone(order));}}><span className="pr-order-thumbnail"><Package size={20}/></span><span className="pr-row-text"><strong>{order.name||order.items[0]?.description||order.reference}</strong><small>{order.reference} · {order.items.map(i=>`${i.quantity} ${i.unit}`).join(' / ')} · {order.workType}</small></span><ChevronRight size={17}/></button>)}
   {!loading&&!orders.length?<p className="pr-list-empty">No production orders yet.</p>:null}
  </div>
  <PrimaryActionBar><Button variant="primary" disabled={!canWrite||busy||Boolean(request)} onClick={()=>{const order=emptyOrder(entity);order.items=[newItem()];setSource('sales');setDraft(order);}}><Plus/>New Production Order</Button></PrimaryActionBar>
  {draft?<ProductionFlow label={draft.revision?'Production order':'New production order'} locked={busy} onClose={()=>setDraft(null)}><header className="pr-flow-header"><button aria-label="Back to production orders" disabled={busy} onClick={()=>setDraft(null)}><ChevronLeft size={19}/></button><h2>{draft.revision?'Production order':'New production order'}</h2></header><div className="pr-flow-body"><div className="pr-order-form">
   <h3 className="pr-form-section-title">{draft.revision?draft.reference:'Create Production Order'}</h3>
   {!draft.revision?<div className="pr-source-tabs" role="tablist" aria-label="Production order source"><button role="tab" aria-selected={source==='sales'} disabled={Boolean(request)} onClick={()=>setSource('sales')}>Pending Sales Orders</button><button role="tab" aria-selected={source==='stock'} disabled={Boolean(request)} onClick={()=>setSource('stock')}>For stock</button></div>:null}
   {error?<p role="alert" className="pr-warning">{error}</p>:null}
   {!draft.revision&&source==='sales'?<div>{pending.length?pending.map(p=><button className="pr-prototype-row" key={p.id} disabled={!canWrite||busy||Boolean(request)} onClick={()=>void save({entity,sourceVisitId:p.id,operationId:crypto.randomUUID()})}><span className="pr-row-text"><strong>{p.customer}</strong><small>{p.lines.map((l:any)=>l.name).join(' + ')}</small></span><ChevronRight size={17}/></button>):<p className="pr-muted">No pending customer orders. Choose For stock to create a production order.</p>}</div>:<>
   {draft.sourceVisitId?<p>Linked customer work · source revision {draft.sourceRevision}. Original instruction snapshots are retained.</p>:null}
   <label className="pr-field">Work type<input placeholder="Embroidery / Finishing / Stitching" disabled={Boolean(request)||Boolean(draft.sourceVisitId)} value={draft.workType} onChange={e=>change(d=>{d.workType=e.target.value;})} maxLength={120}/></label>
   <label className="pr-field">Order name (optional)<input placeholder="e.g. Festive collection" disabled={Boolean(request)||Boolean(draft.sourceVisitId)} value={draft.name} onChange={e=>change(d=>{d.name=e.target.value;})} maxLength={200}/></label>
   <h3 className="pr-form-section-title">Items to make</h3>
   {draft.items.map((item,index)=><fieldset disabled={Boolean(request)||Boolean(draft.sourceVisitId)} className="pr-card pr-order-form" key={item.id}><div className="pr-inline-heading"><strong>Item {index+1}</strong>{!draft.sourceVisitId?<button className="pr-inline-action" onClick={()=>change(d=>{d.items.splice(index,1);})}>Remove</button>:null}</div><label className="pr-field">Item name<input placeholder="Item to manufacture" value={item.description} maxLength={500} onChange={e=>change(d=>{d.items[index].description=e.target.value;})}/></label><div className="pr-two"><QuantityInput label="Quantity" value={item.quantity} onChange={e=>change(d=>{d.items[index].quantity=Number(e.target.value);})}/><label className="pr-field">Unit<select value={item.unit} onChange={e=>change(d=>{d.items[index].unit=e.target.value;})}>{['pcs','set','mtr','kg'].map(u=><option key={u}>{u}</option>)}</select></label></div><label className="pr-field">Instructions<textarea placeholder="What needs to be made?" maxLength={10000} value={item.instructions.text} onChange={e=>change(d=>{d.items[index].instructions.text=e.target.value;d.items[index].instructions.version++;})}/></label>{item.instructions.sourceLineId?<small>Original line {item.instructions.sourceLineId} · version {item.instructions.sourceRevision}</small>:null}</fieldset>)}
   {!draft.sourceVisitId?<Button disabled={Boolean(request)} onClick={()=>change(d=>{d.items.push(newItem());})}><Plus size={16}/>Add another item</Button>:null}
   </>}
  </div></div>{source==='stock'||draft.revision>0?<footer className="pr-flow-dock">{!draft.sourceVisitId?<Button variant="primary" disabled={!canWrite||busy||Boolean(request)} onClick={()=>void save({entity,operationId:crypto.randomUUID(),order:draft})}>{busy?'Saving…':draft.revision?'Save Production Order':'Create Production Order'}<ArrowRight size={17}/></Button>:null}{draft.revision>0?<Button disabled={busy||Boolean(request)||!canWrite} onClick={()=>{setDraft(null);onIssue(draft);}}>New Job Issue</Button>:null}</footer>:null}</ProductionFlow>:null}
 </section>;
}

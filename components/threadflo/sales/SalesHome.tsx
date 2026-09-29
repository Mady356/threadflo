"use client";
import {useEffect,useState} from 'react';
import Link from 'next/link';
import {Plus,Undo2,Store} from 'lucide-react';
import {useOSStore} from '@/lib/os-store';
import {useAuth} from '@/lib/auth';
import {visitLabel,visitTotals,meaningfulVisit,type VisitRecord,type SalesVisit} from '@/lib/threadflo/sales-visit';
import {Screen,SearchInput,Row,Photo,Button,Empty,money} from '../ui';
import './sales.css';
export function SalesHome(){
 const s=useOSStore(),auth=useAuth(),[rows,setRows]=useState<VisitRecord[]>([]),[local,setLocal]=useState<SalesVisit[]>([]),[query,setQuery]=useState(''),[filter,setFilter]=useState('All'),[loading,setLoading]=useState(true),[error,setError]=useState(''),[attempt,setAttempt]=useState(0);
 useEffect(()=>{if(!s.operationalHydrated||!auth.user)return;let live=true;setRows([]);setLocal([]);setLoading(true);setError('');
  try{const prefix=`threadflo:sales:v3:${auth.user.businessId}:${auth.user.id}:`;const cached=Object.keys(localStorage).filter(k=>k.startsWith(prefix)&&!k.endsWith(':operation')).map(k=>JSON.parse(localStorage.getItem(k)||'null')).filter(v=>v?.document?.h.company_entity_id===s.activeEntityId&&v.status==='active'&&meaningfulVisit(v));setLocal(cached);}catch{/* Device copies are optional. */}
  void fetch(`/api/sales/visits?entity=${s.activeEntityId}`).then(async r=>{const b=await r.json();if(!r.ok)throw Error(b.error);if(live)setRows(b.visits)}).catch(e=>{if(live)setError(e.message)}).finally(()=>{if(live)setLoading(false)});return()=>{live=false};
 },[s.operationalHydrated,s.activeEntityId,auth.user,attempt]);
 const matches=(v:SalesVisit,extra='')=>`${visitLabel(v)} ${v.document.h.mobile||''} ${extra}`.toLowerCase().includes(query.toLowerCase());
 const visits=rows.filter(r=>matches(r.document,`SAL-${r.id.slice(0,8)} ${r.sale_id||''}`)&&(filter==='All'||filter==='In progress'&&r.status==='active'||filter==='To fulfil'&&r.status==='confirmed'&&!r.fulfilled||filter==='Payment due'&&r.status==='confirmed'&&r.total-r.returned-r.paid>0));
 const drafts=visits.filter(r=>r.status==='active'),confirmed=visits.filter(r=>r.status==='confirmed');
 const legacy=s.saleEntries.filter(r=>r.company_entity_id===s.activeEntityId&&!rows.some(v=>v.sale_id===r.id)&&`${r.customer_name||''} ${r.customer_phone||''} ${r.invoice_number||''}`.toLowerCase().includes(query.toLowerCase()));
 return <div className="sv-home"><Screen title="Sales" action={<span className="sv-home-location"><Store/>{s.companyEntities.find(e=>e.id===s.activeEntityId)?.name||'Loading location'}</span>}>
  <SearchInput value={query} onChange={setQuery} placeholder="Customer, mobile or bill number"/>
  <Link className="sv-new-sale" href="/sales/record-sale"><Plus/><span><strong>New sale</strong><small>Show items or scan to bill</small></span><span>›</span></Link>
  <div className="tf-list"><Row title="Return / exchange" meta="Find original sale" photo={<Photo icon={<Undo2/>}/>} href="/sales/sales-returns"/></div>
  <div className="sv-filters">{['All','In progress','To fulfil','Payment due'].map(f=><button key={f} aria-pressed={filter===f} onClick={()=>setFilter(f)}>{f}</button>)}</div>
  {error&&<div className="sv-notice" role="alert">{error}<Button onClick={()=>setAttempt(a=>a+1)}>Retry</Button></div>}
  <h2>Continue a visit</h2>{loading?<p>Loading visits…</p>:<>{[...drafts.map(r=>({v:r.document,pending:false})),...local.filter(v=>(filter==='All'||filter==='In progress')&&!rows.some(r=>r.id===v.id)&&matches(v)).map(v=>({v,pending:true}))].map(({v,pending})=><Row key={v.id} title={visitLabel(v)} meta={`${v.document.lines.length} items · ${money(visitTotals(v).net)} · ${pending?'Sync pending':new Date(v.updatedAt).toLocaleString()}`} href={`/sales/record-sale?visit=${v.id}`}/>)}{!drafts.length&&!local.length&&<p className="tf-cap">No visits in progress. Start a new sale when someone comes in.</p>}</>}
  <Link className="tf-button" href="/sales/record-sale?legacy=1">Open a previous-format sales draft</Link><h2>Recent sales</h2>{confirmed.map(r=><Row key={r.id} title={visitLabel(r.document)} meta={`SAL-${r.id.slice(0,8).toUpperCase()} · ${r.fulfilled?'Fulfilled':'To fulfil'}${r.total-r.returned-r.paid>0?' · Payment due':''}`} end={<b>{money(r.total)}</b>} href={`/sales/record-sale?visit=${r.id}`}/>)}{filter==='All'&&legacy.map(r=><Row key={r.id} title={r.customer_name||'Walk-in'} meta={`${r.invoice_number||r.id} · ${r.sale_date}`} end={<b>{money(r.total)}</b>} href={r.sales_visit_id?`/sales/record-sale?visit=${r.sales_visit_id}`:`/r/${r.id}`}/>)}{!loading&&!confirmed.length&&!(filter==='All'&&legacy.length)&&<Empty title="No matching sales"/>}
 </Screen></div>;
}

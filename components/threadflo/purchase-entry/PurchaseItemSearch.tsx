"use client";
import {useEffect,useRef,useState} from 'react';
import Link from 'next/link';
import {Search,ScanLine,X} from 'lucide-react';
import {Sheet} from '../ui';
export function PurchaseItemSearch({entity}:{entity:string}){
 const [query,setQuery]=useState(''),[scan,setScan]=useState(false),[code,setCode]=useState(''),[exact,setExact]=useState(false),[rows,setRows]=useState<{id:string;code:string;title:string}[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const input=useRef<HTMLInputElement>(null);
 useEffect(()=>{const controller=new AbortController();setRows([]);setError('');if(!query.trim()){setBusy(false);return;}setBusy(true);
  const timer=setTimeout(()=>{void fetch(`/api/purchase-invoices/items?entity=${encodeURIComponent(entity)}&q=${encodeURIComponent(query)}&exact=${exact?'1':'0'}`,{signal:controller.signal,cache:'no-store'}).then(async r=>{const b=await r.json();if(!r.ok)throw Error(b.error||'Item search unavailable.');return b;}).then(b=>setRows(b.rows||[])).catch(e=>{if(!controller.signal.aborted)setError(e.message);}).finally(()=>{if(!controller.signal.aborted)setBusy(false);});},250);
  return()=>{clearTimeout(timer);controller.abort();};
 },[entity,query,exact]);
 return <div className="ph-item-search"><div className="ph-search-bar"><Search size={18}/><input ref={input} aria-label="Search or scan item" placeholder="Search or scan item" maxLength={100} value={query} onChange={e=>{setExact(false);setQuery(e.target.value);}}/>{query?<button aria-label="Clear item search" onClick={()=>setQuery('')}><X size={16}/></button>:null}<button aria-label="Scan item code" onClick={()=>setScan(true)}><ScanLine size={20}/></button></div>
 {query?<div className="ph-search-results" aria-live="polite">{busy?<p>Searching items…</p>:error?<p role="alert">{error}</p>:!rows.length?<p>No matching item.</p>:<><p>Choose an existing product to view its details.</p>{rows.map(row=><Link key={row.id} href={`/products/${encodeURIComponent(row.id)}/passport`}><strong>{row.code||row.title}</strong><small>{row.title}</small></Link>)}</>}</div>:null}
 {scan?<Sheet title="Scan barcode" onClose={()=>setScan(false)}><p>Use a connected barcode scanner, or enter the code on the tag.</p><form onSubmit={e=>{e.preventDefault();setQuery(code.trim());setExact(true);setScan(false);input.current?.focus();}}><input aria-label="Scan or enter barcode" placeholder="Scan or enter barcode" autoFocus value={code} onChange={e=>setCode(e.target.value)} maxLength={100}/><button className="pe-primary" disabled={!code.trim()} type="submit">Find item</button></form></Sheet>:null}
 </div>;
}

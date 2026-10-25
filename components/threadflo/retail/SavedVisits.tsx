'use client';
import {useEffect,useState} from 'react';
import {ChevronRight} from 'lucide-react';
import {Button,money} from '../ui';
import {visitTotals,type SalesVisit} from '@/lib/threadflo/sales-visit';
export function SavedVisits({customer,entity,current,onResume}:{customer:string;entity:string;current:string;onResume:(id:string)=>void}){
 const [rows,setRows]=useState<{id:string;document:SalesVisit;updated_at:string}[]>([]),[error,setError]=useState(''),[loading,setLoading]=useState(true),[attempt,setAttempt]=useState(0);
 useEffect(()=>{let live=true;setLoading(true);setError('');void fetch(`/api/sales/visits?customer=${customer}&entity=${entity}`,{cache:'no-store'}).then(async r=>{const b=await r.json();if(!r.ok)throw Error(b.error||'Could not load saved visits.');if(live)setRows(b.visits||[]);}).catch(e=>{if(live)setError(e.message);}).finally(()=>{if(live)setLoading(false);});return()=>{live=false;};},[customer,entity,attempt]);
 return <div className="retail-form">{loading?<p role="status">Loading saved visits…</p>:null}{error?<p role="alert" className="retail-error">{error}<Button onClick={()=>setAttempt(n=>n+1)}>Retry</Button></p>:null}{!loading&&!rows.filter(r=>r.id!==current).length&&!error?<p>No other saved visits.</p>:null}{rows.filter(r=>r.id!==current).map(r=><button className="retail-row" key={r.id} onClick={()=>onResume(r.id)}><span><strong>{r.document.document.lines.length?`${r.document.document.lines.length} items · ${money(visitTotals(r.document).net)}`:`${Object.values(r.document.reactions||{}).filter(v=>v==='like').length} saved items`}</strong><small>{new Date(r.updated_at).toLocaleDateString('en-IN',{day:'numeric',month:'short'})}</small></span><ChevronRight/></button>)}</div>;
}

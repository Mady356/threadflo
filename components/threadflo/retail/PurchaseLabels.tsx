'use client';
import {useEffect,useRef,useState} from 'react';
import {Sheet,Button} from '../ui';
export function PurchaseLabels({purchaseId,onClose}:{purchaseId:string;onClose:()=>void}){
 const [units,setUnits]=useState<{id:string;barcode:string;name:string}[]>([]),[selected,setSelected]=useState<string[]>([]),[printers,setPrinters]=useState<{id:string;display_name?:string;os_name?:string;name?:string;purpose?:string}[]>([]),[printer,setPrinter]=useState(''),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[recoveryBlocked,setRecoveryBlocked]=useState(false),[error,setError]=useState(''),[job,setJob]=useState<{id:string;status:string}|null>(null);
 const identity=useRef(''),submitted=useRef<{ids:string[];printer:string}|null>(null),key=`threadflo:retail-labels:${purchaseId}`;
 useEffect(()=>{let live=true;void Promise.all([fetch(`/api/retail/purchase-labels?purchase=${purchaseId}`,{cache:'no-store'}),fetch('/api/bridge/printers',{cache:'no-store'})]).then(async([u,p])=>{
  const body=await u.json(),devices=await p.json();if(!u.ok)throw Error(body.error||'Could not load labels.');if(!p.ok)throw Error(devices.error||'Could not load printers.');if(!live)return;
  const rows=body.units||[];if(body.job)setJob(body.job);setUnits(rows);setSelected(rows.map((r:{id:string})=>r.id));setPrinters((devices.printers||devices||[]).filter((r:{purpose?:string})=>r.purpose==='labels'));
  try{const pending=JSON.parse(localStorage.getItem(key)||'null');if(pending){identity.current=pending.id;submitted.current=pending.selection;setSelected(pending.selection.ids);setPrinter(pending.selection.printer);if(pending.job)setJob(pending.job);}}catch{setRecoveryBlocked(true);setError('Print recovery could not be read. Check the original job and output in Bridge before starting another print request.');}
 }).catch(e=>{if(live)setError(e.message);}).finally(()=>{if(live)setLoading(false);});return()=>{live=false;};},[purchaseId,key]);
 async function print(){
  if(busy||recoveryBlocked)return;setBusy(true);setError('');
  try{
   if(!identity.current)identity.current=crypto.randomUUID();
   if(!submitted.current)submitted.current={ids:selected,printer};
   localStorage.setItem(key,JSON.stringify({id:identity.current,selection:submitted.current,job}));
   const r=await fetch('/api/retail/purchase-labels',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({purchaseId,requestId:identity.current,unitIds:submitted.current.ids,printerId:submitted.current.printer||undefined,confirm:true})}),b=await r.json();
   if(!r.ok){if([400,403,404,422].includes(r.status)){submitted.current=null;identity.current='';localStorage.removeItem(key);}throw Error(b.error||'Printing was not confirmed.');}setJob(b.job);localStorage.setItem(key,JSON.stringify({id:identity.current,selection:submitted.current,job:b.job}));
  }catch(e){setError(e instanceof Error?e.message:'Check this job before retrying.');}finally{setBusy(false);}
 }
 return <Sheet title="Print labels" onClose={onClose}><div className="retail-form">
 {loading?<p role="status">Loading issued barcodes…</p>:null}{error?<p className="retail-error" role="alert">{error}</p>:null}
 {job?<><p role="status">{job.status==='completed'?'Submitted to printer':job.status==='queued'?'Labels queued':job.status.replaceAll('_',' ')}</p><p className="retail-muted">Check the queue and actual output in Threadflo Bridge before authorising a reprint. Reprints retain these barcodes.</p><Button onClick={onClose}>Done</Button></>:<>
 <label>Printer<select disabled={Boolean(submitted.current)} value={printer} onChange={e=>setPrinter(e.target.value)}><option value="">Default label printer</option>{printers.map(p=><option key={p.id} value={p.id}>{p.display_name||p.os_name||p.name||'Label printer'}</option>)}</select></label>
 {!loading&&!units.length?<p>No issued piece barcodes. Existing lot labels stay available through Item Master.</p>:null}
 {units.map(u=><label className="retail-opt-in" key={u.id}><span>{u.name}<small className="retail-muted" style={{display:'block'}}>{u.barcode}</small></span></label>)}
 <Button variant="primary" disabled={loading||busy||recoveryBlocked||!selected.length} onClick={()=>void print()}>{busy?'Queuing…':submitted.current?'Check / retry same request':`Print ${selected.length} labels`}</Button>
 </>}
 </div></Sheet>;
}

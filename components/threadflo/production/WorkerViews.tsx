"use client";
import { useEffect, useState } from "react";
import { ChevronRight, Plus } from "lucide-react";
import { Button, Photo } from "../ui";
import { grouped, outstanding, type Job } from "@/lib/production/workspace";
import { workerWorkTypes, workerUnavailable, type ProductionWorker } from "@/lib/production/workers";

export function WorkerRows({ workers, open, send, canSend, locked }: {
 workers: ProductionWorker[]; open: (worker: ProductionWorker) => void; send: (worker: ProductionWorker) => void; canSend: boolean; locked: boolean;
}) {
 return <div className="pr-worker-list">{workers.map(w => <article className="pr-worker-row" key={w.id}>
  <button className="pr-worker-open" onClick={() => open(w)} aria-label={`Open ${w.name}`}>
   <strong>{w.name}</strong><span>{workerWorkTypes(w).join(" · ") || "Work type not set"}{w.activeCount ? ` · ${w.activeCount} active` : ""}
   {w.overdueCount ? <span className="pr-overdue">{w.overdueCount} overdue</span> : null}</span>
  </button>
  <Button disabled={locked || !canSend || workerUnavailable(w)} aria-label={`Send work to ${w.name}`} onClick={() => send(w)}>Send work</Button>
 </article>)}</div>;
}
export function WorkerJobCard({ job, image, overdue, open, action, actionLabel, disabled }: {
 job: Job; image: string | null; overdue: boolean; open: () => void; action: () => void; actionLabel: string; disabled: boolean;
}) {
 const first = job.inputs[0] || job.outputs[0];
 return <article className="pr-worker-job">
  <button className="pr-worker-job-open" onClick={open}>
   <Photo src={image}/><span><strong>{first?.name || job.process || "Job"}{job.inputs.length > 1 ? ` +${job.inputs.length - 1}` : ""}</strong><small>{job.process} · {job.reference}</small></span><ChevronRight size={20}/>
  </button>
  <p>{job.mode === "same" ? grouped(job.inputs) + " sent" : grouped(job.outputs) + " expected"} · {grouped(job.outputs.map(o=>({...o, quantity:o.returned})))} received · <b>{grouped(outstanding(job))} pending</b></p>
  <div className="pr-worker-job-foot"><span className={overdue ? "pr-overdue" : "pr-muted"}>{job.due ? `${overdue ? "Overdue · " : "Due "}${job.due}` : "No date set"}</span><Button disabled={disabled} onClick={action}>{actionLabel}</Button></div>
 </article>;
}
export function AddWorkerForm({ types, disabled, create, worker }: { types: string[]; disabled: boolean; worker?: ProductionWorker; create: (value: { name: string; phone: string; workTypes: string[] }) => Promise<void> }) {
 const [name,setName]=useState(worker?.name || ""),[phone,setPhone]=useState(worker?.phone || ""),[selected,setSelected]=useState<string[]>(worker ? workerWorkTypes(worker) : []),[other,setOther]=useState("");
 const workTypes=[...new Set([...selected,...other.split(",").map(v=>v.trim()).filter(Boolean)])];
 return <form onSubmit={e=>{e.preventDefault();void create({name,phone,workTypes});}}>
  <label className="pr-field">Name<input required maxLength={120} value={name} onChange={e=>setName(e.target.value)} autoComplete="name"/></label>
  <label className="pr-field">Phone<input required type="tel" value={phone} onChange={e=>setPhone(e.target.value)} autoComplete="tel"/></label>
  <fieldset className="pr-work-type-choices" disabled={disabled}><legend>Work types</legend>{types.map(type=><label key={type}><input type="checkbox" checked={selected.includes(type)} onChange={e=>setSelected(e.target.checked ? [...selected,type] : selected.filter(v=>v!==type))}/>{type}</label>)}</fieldset>
  <label className="pr-field">Other work types (separate with commas)<input maxLength={240} value={other} onChange={e=>setOther(e.target.value)}/></label>
  <div className="pr-sheet-footer"><Button type="submit" variant="primary" disabled={disabled || name.trim().length<2 || phone.replace(/\D/g, "").length<7 || !workTypes.length}>{worker ? "Save worker" : <><Plus size={18}/>Add worker</>}</Button></div>
 </form>;
}


export function SavedDrafts({entity,worker,open}:{entity:string;worker:string;open:(job:Job)=>void}) {
 const [rows,setRows]=useState<Job[]>([]),[workers,setWorkers]=useState<ProductionWorker[]>([]),[offset,setOffset]=useState(0),[next,setNext]=useState<string|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState(""),[attempt,setAttempt]=useState(0);
 useEffect(()=>{
  const abort=new AbortController();setLoading(true);setError("");
  const query=new URLSearchParams({entity,worker,view:"workers",filter:"Drafts",type:"All",cursor:String(offset)});
  void fetch(`/api/production/home?${query}`,{cache:"no-store",signal:abort.signal}).then(async response=>{
   const body=await response.json();if(!response.ok)throw Error(body.error || "Saved drafts are unavailable");if(body.directoryAvailable!==true)throw Error("Saved drafts need database migration 088. Existing jobs remain available.");
   setRows(current=>Array.from(new Map([...(offset?current:[]),...(body.jobs||[])].map((job:Job)=>[job.id,job])).values()));
   setWorkers(current=>Array.from(new Map([...current,...(body.workers||[])].map((row:ProductionWorker)=>[row.id,row])).values()));setNext(body.nextCursor);
  }).catch(e=>{if(!abort.signal.aborted)setError(e.message);}).finally(()=>{if(!abort.signal.aborted)setLoading(false);});
  return ()=>abort.abort();
 },[entity,worker,offset,attempt]);
 return <><p className="pr-muted">Only you can open these drafts. Issued jobs are shared with staff who have access.</p>{rows.map(job=><button className="pr-summary" key={job.id} onClick={()=>open(job)}><span>{job.process || "Work not set"}<small>{workers.find(w=>w.id===job.worker)?.name || "Worker not selected"} · {job.reference}</small></span>Resume</button>)}
 {loading ? <p role="status">Loading saved drafts…</p> : null}
 {error ? <div className="pr-warning" role="alert">{error}<Button onClick={()=>setAttempt(v=>v+1)}>Try again</Button></div> : null}
 {!loading && !error && !rows.length ? <p>No saved drafts.</p> : null}
 {next ? <Button disabled={loading} onClick={()=>setOffset(Number(next))}>Load more drafts</Button> : null}</>;
}

'use client';
import {materialRemaining,type Job} from '@/lib/production/workspace';
import {Button} from '../ui';
export function JobListCard({job,worker,disabled,canReceive,open,receive}:{job:Job;worker:string;disabled:boolean;canReceive:boolean;open:()=>void;receive:()=>void}){
 const date=job.due?new Date(`${job.due}T12:00:00`):null;
 return <article className="wf-job-card" data-figma-node="2188:34411"><button className="wf-job-heading" onClick={open}><strong>{worker} · {job.process}</strong><small>{job.reference} ›</small></button><div className="wf-job-materials">{job.inputs.map(input=><p key={input.id}><span>{input.name}</span> · {input.quantity} {input.unit} sent{job.receiptMode==='grouped'?` · ${input.unused} came back · ${materialRemaining(input)} remaining`:''}</p>)}{job.receiptMode!=='grouped'?job.outputs.map(output=><p key={output.id}>{output.name} · {output.returned} {output.unit} returned · {Math.max(0,output.quantity-output.returned-output.lost)} remaining</p>):null}</div><div className="wf-job-bottom"><small>{date&&!Number.isNaN(date.getTime())?`Due ${date.toLocaleDateString('en-IN',{day:'numeric',month:'short'})}`:'Due date not set'}</small>{job.status!=='completed'?<Button disabled={disabled||!canReceive} onClick={receive}>Receive</Button>:<small>Completed</small>}</div></article>;
}

'use client';
import {ChevronRight} from 'lucide-react';
import {Button,Photo,money} from '../ui';
import {ShareButton} from '@/components/share/ShareSheet';
import {productionShareAdapter} from '@/lib/share/adapters/production';
import {materialRemaining,charges,type Job} from '@/lib/production/workspace';
import type {ProductionData} from './useProduction';

const date=(value:string)=>value?new Date(`${value.slice(0,10)}T12:00:00`).toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric'}):'Not set';
export function JobIssueDetail({job,data,disabled,open}:{job:Job;data:ProductionData;disabled:boolean;open:(sheet:'receive'|'workerDetails'|'rate'|'history'|'instructions')=>void}) {
 const worker=data.workers.find(worker=>worker.id===job.worker),place=(id:string)=>data.locations.find(location=>location.id===id)?.name||'Location unavailable';
 const image=(pid?:string)=>data.products.find(product=>product.id===pid)?.metadata?.thumbnail_url;
 const receipts=data.receipts.filter(receipt=>receipt.job_id===job.id);
 return <><div className="pr-issue-detail">
  <div className="pr-issue-status"><span>{job.status==='completed'?'Completed':job.outputs.some(output=>output.returned>0)?'Partially received':'With karigar'}</span><span>{date(job.issueDate||job.createdAt)}</span></div>
  <h2>{job.name||job.orderGroups?.map(group=>group.snapshot.name||group.snapshot.items[0]?.description).join(' and ')||job.process}</h2>
  <p className="pr-detail-caption">{job.reference} · {job.orderGroups?.length||0} Production Orders</p>
  <button className="pr-detail-worker" disabled={disabled} onClick={()=>open('workerDetails')}><span className="pr-avatar">{String(worker?.name||'').split(' ').map(word=>word[0]).slice(0,2).join('')}</span><span><strong>{worker?.name||'Karigar unavailable'}</strong><small>Karigar</small></span><ChevronRight size={16}/></button>
  <div className="pr-detail-facts"><div><span>Issued from</span><strong>{place(job.source)}</strong></div><div><span>Due date</span><strong>{date(job.due)}</strong></div><button disabled={disabled} onClick={()=>open('rate')}><span>Work charge</span><strong>{job.rate.status==='agreed'?`${job.rate.approved>0?'Approved':'Agreed'} · ${money(charges(job)||0)}`:'Not agreed'}<ChevronRight size={13}/></strong></button></div>
  <div className="pr-section-title"><h3>Production Orders</h3><small>{job.orderGroups?.length} on one issue</small></div>
  {job.orderGroups?.map(group=>{
   const materials=job.inputs.filter(input=>input.orderGroupId===group.id),outputs=job.outputs.filter(output=>output.orderGroupId===group.id);
   return <section className="pr-detail-order" key={group.id}>
    <div className="pr-detail-order-heading"><Photo src={image(group.snapshot.items[0]?.productId)}/><div><strong>{group.snapshot.name||group.snapshot.items[0]?.description||group.snapshot.reference}</strong><small>{group.snapshot.reference} · {group.snapshot.workType}</small></div></div>
    <h4>Materials handed over</h4>{materials.map(input=><div className="pr-detail-material" key={input.id}><div><strong>{input.name}</strong><small>{input.code} · Sent {input.quantity} {input.unit}</small></div><div><strong>{materialRemaining(input)} {input.unit}</strong><small>with karigar</small></div></div>)}
    <h4>Expected back · planned</h4>{group.snapshot.items.map(item=><div className="pr-detail-material" key={item.id}><strong>{item.description}</strong><span>{item.quantity} {item.unit}</span></div>)}
    {outputs.some(output=>output.returned>0)?<><h4>Already received</h4>{outputs.filter(output=>output.returned>0).map(output=><div className="pr-detail-material" key={output.id}><div><strong>{output.name}</strong><small>{place(job.source)}</small></div><span>{output.returned} {output.unit}</span></div>)}</>:null}
    {group.snapshot.items.some(item=>item.instructions.text||item.instructions.attachmentIds.length)?<button className="pr-inline-action" onClick={()=>open('instructions')}>Instructions and references <ChevronRight size={13}/></button>:null}
   </section>;
  })}
  {job.inputs.some(input=>!input.orderGroupId)?<section className="pr-detail-order"><h4>Shared / unallocated materials</h4>{job.inputs.filter(input=>!input.orderGroupId).map(input=><div className="pr-detail-material" key={input.id}><strong>{input.name}</strong><span>{materialRemaining(input)} {input.unit} with karigar</span></div>)}</section>:null}
  <h3 className="pr-form-section-title">Job Receives</h3>{receipts.length?<div className="pr-orders-list">{receipts.map(receipt=><button className="pr-prototype-row" key={receipt.id} onClick={()=>open('history')}><span className="pr-row-text"><strong>{receipt.reference||`JR/${receipt.id.slice(0,8).toUpperCase()}`}</strong><small>{date(receipt.received_date)} · {receipt.quality_status==='needs_review'?'Needs review':'Received'}</small></span><ChevronRight size={16}/></button>)}</div>:<p className="pr-muted">No Job Receives yet.</p>}
  <Button className="pr-detail-charge" disabled={disabled||data.permissions?.account===false} onClick={()=>open('rate')}>Approve job-work charge<ChevronRight size={15}/></Button>
 </div><footer className="pr-detail-dock"><ShareButton adapter={()=>productionShareAdapter(job,worker?.name||'Karigar')} label="Slip"/><Button variant="primary" disabled={disabled||data.permissions?.receive===false||job.status==='completed'} onClick={()=>open('receive')}>Receive<ChevronRight size={17}/></Button></footer></>;
}

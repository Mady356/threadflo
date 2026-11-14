'use client';
import {useEffect,useState} from 'react';
import {ChevronLeft,Plus,Trash2} from 'lucide-react';
import {Button,Photo,Sheet} from '../ui';
import {PlaceSelect,type Place} from '../PlaceSelect';
import {materialRemaining,type Job} from '@/lib/production/workspace';
import type {ProductionData} from './useProduction';
import {ProductionFlow} from './ProductionFlow';

type Output={id:string;orderGroupId:string;name:string;quantity:number;unit:string;stage:'wip'|'finished';photo?:string};
type Material={inputId:string;unused:string};
export function JobReceive({job,data,user,disabled,error,uncertain,onClose,record,retry,check}:{job:Job;data:ProductionData;user:string;disabled:boolean;error:string;uncertain:boolean;onClose:()=>void;record:(payload:Record<string,unknown>)=>Promise<boolean>;retry:()=>void;check:()=>void}){
 const cache=`threadflo:job-receive:v1:${user}:${job.entity}:${job.id}:${job.revision}`;
 const [location,setLocation]=useState(job.source),[places,setPlaces]=useState<Place[]>(data.locations),[materials,setMaterials]=useState<Material[]>(job.inputs.map(input=>({inputId:input.id,unused:'0'}))),[outputs,setOutputs]=useState<Output[]>([]),[adding,setAdding]=useState<Output|null>(null),[uploading,setUploading]=useState(false),[localError,setLocalError]=useState(''),[restored,setRestored]=useState(false);
 useEffect(()=>{try{const saved=JSON.parse(localStorage.getItem(cache)||'null');if(saved){setLocation(saved.location||job.source);setMaterials(saved.materials);setOutputs(saved.outputs);}}catch{setLocalError('Could not restore this device receipt.');}setRestored(true);},[cache,job.source]);
 useEffect(()=>{if(!restored)return;try{localStorage.setItem(cache,JSON.stringify({location,materials,outputs}));}catch{setLocalError('Receipt recovery storage unavailable. Keep this page open.');}},[cache,location,materials,outputs,restored]);
 const patch=(id:string,value:string)=>setMaterials(current=>current.map(row=>row.inputId===id?{...row,unused:value}:row));
 async function upload(file:File){if(!adding)return;setUploading(true);setLocalError('');try{const form=new FormData();form.set('file',file);const response=await fetch(`/api/production/media?${new URLSearchParams({entity:job.entity,job:job.id})}`,{method:'POST',body:form}),body=await response.json();if(!response.ok)throw Error(body.error||'Photo upload failed');setAdding(current=>current?{...current,photo:body.url}:null);}catch(e){setLocalError((e as Error).message);}finally{setUploading(false);}}
 const hasReceipt = job.inputs.some(input => materialRemaining(input) > 0) || outputs.length > 0;
 const validReturns = job.inputs.every(input => {
  const value = Number(materials.find(row => row.inputId === input.id)?.unused ?? 0);
  return Number.isFinite(value) && value >= 0 && value <= materialRemaining(input);
 });
 return <ProductionFlow label="Receive from karigar" onClose={onClose} locked={disabled||uploading}>
  <header className="pr-flow-header"><button aria-label="Back from Job Receive" disabled={disabled||uploading} onClick={onClose}><ChevronLeft size={19}/></button><h2>Receive from karigar</h2></header>
  <div className="pr-flow-body pr-receive-body">
   <div className="pr-detail-facts"><div><span>Original Job Issue</span><strong>{job.reference}</strong></div><div><span>Karigar</span><strong>{data.workers.find(worker=>worker.id===job.worker)?.name||'Karigar'}</strong></div><div><span>Received into</span><PlaceSelect label="Received into" entity={job.entity} value={location} locations={places} onCreated={place=>setPlaces(current=>[...current,place])} onChange={setLocation} disabled={disabled}/></div></div>
   <p className="pr-receive-hint">Enter what came back unchanged. On confirmation, the remaining material is recorded as consumed.</p>
   {error||localError?<p role="alert" className="pr-warning">{error||localError}</p>:null}
   {uncertain?<div className="pr-receive-retry"><p>Receipt status is not confirmed. Check or retry the identical request before editing.</p><Button disabled={disabled&&!uncertain} onClick={check}>Check save status</Button><Button onClick={retry}>Retry identical request</Button></div>:null}
   {job.orderGroups?.map(group=><section key={group.id}>
    <div className="pr-receive-order"><Photo src={data.products.find(product=>product.id===group.snapshot.items[0]?.productId)?.metadata?.thumbnail_url}/><div><strong>{group.snapshot.name||group.snapshot.items[0]?.description}</strong><small>{group.snapshot.reference}</small></div></div>
    <div className="pr-detail-order"><h3 className="pr-form-section-title">Materials sent and returned</h3>
     {job.inputs.filter(input=>input.orderGroupId===group.id).map(input=>{
      const returned = materials.find(row => row.inputId === input.id)?.unused ?? '0';
      const outstanding = materialRemaining(input);
      const consumed = Math.round((outstanding - Number(returned)) * 1000) / 1000;
      return (
        <fieldset className="pr-receive-material" disabled={disabled || uncertain} key={input.id}>
          <strong>{input.name}</strong>
          <small>Given {input.quantity} {input.unit} · Outstanding {outstanding} {input.unit}</small>
          <label className="pr-field">
            Came back
            <input aria-label={`Came back ${input.name}`} type="number" min="0" step="any" max={outstanding} value={returned} onChange={event => patch(input.id, event.target.value)} />
          </label>
          <p className="pr-receive-hint">{consumed < 0 || !Number.isFinite(consumed) ? 'Check the returned quantity' : `Consumed on confirmation: ${consumed} ${input.unit}`}</p>
        </fieldset>
      );
     })}
     <div className="pr-receive-other"><div><strong>Other items received</strong><small>Transformed work or finished items</small></div><Button disabled={disabled||uncertain} onClick={()=>setAdding({id:crypto.randomUUID(),orderGroupId:group.id,name:'',quantity:1,unit:'pcs',stage:'wip'})}><Plus size={14}/>Add received item</Button></div>
     {outputs.filter(output=>output.orderGroupId===group.id).map(output=><div className="pr-detail-material" key={output.id}><div><strong>{output.name}</strong><small>{output.quantity} {output.unit} · {output.stage==='wip'?'Intermediate / WIP':'Finished product'}</small></div><button disabled={disabled||uncertain} aria-label={`Remove ${output.name}`} onClick={()=>setOutputs(rows=>rows.filter(row=>row.id!==output.id))}><Trash2 size={15}/></button></div>)}
     {!outputs.some(output=>output.orderGroupId===group.id)?<p className="pr-receive-hint">None added for this receipt.</p>:null}
     {job.outputs.filter(output=>output.orderGroupId===group.id&&output.returned>0).map(output=><p className="pr-receive-hint" key={output.id}>Previously received · {output.name} · {output.returned} {output.unit}</p>)}
    </div>
   </section>)}
   <p className="pr-receive-hint">Receiving goods updates physical custody now. Karigar rates, payments, and disputes are separate. Confirmation closes the material balance for this issue.</p>
  </div>
  <footer className="pr-flow-dock"><Button variant="primary" disabled={disabled||uncertain||!location||!hasReceipt||!validReturns} onClick={async()=>{if(await record({location,finalReceipt:true,materials:job.inputs.map(input=>({inputId:input.id,unused:Number(materials.find(row=>row.inputId===input.id)?.unused ?? 0)})),outputs})){localStorage.removeItem(cache);onClose();}}}>Confirm Job Receive</Button></footer>
  {adding?<Sheet title="Received item" onClose={()=>{if(!uploading)setAdding(null);}}><div className="pr-received-item-form"><p className="pr-receive-hint">{job.orderGroups?.find(group=>group.id===adding.orderGroupId)?.snapshot.name} · {job.orderGroups?.find(group=>group.id===adding.orderGroupId)?.snapshot.reference}</p><label className="pr-field">Description<input placeholder="e.g. Embroidered blue kurta" maxLength={500} value={adding.name} onChange={event=>setAdding({...adding,name:event.target.value})}/></label><div className="pr-two"><label className="pr-field">Quantity<input type="number" min="0" step="any" value={adding.quantity} onChange={event=>setAdding({...adding,quantity:Number(event.target.value)})}/></label><label className="pr-field">Unit<select value={adding.unit} onChange={event=>setAdding({...adding,unit:event.target.value})}>{['pcs','m','sets','kg'].map(unit=><option key={unit}>{unit}</option>)}</select></label></div><label className="pr-field">Output type<select value={adding.stage} onChange={event=>setAdding({...adding,stage:event.target.value as Output['stage']})}><option value="wip">Intermediate / WIP</option><option value="finished">Finished product</option></select></label><label className="pr-field">Photo (optional)<input type="file" accept="image/jpeg,image/png,image/webp" disabled={uploading} onChange={event=>{const file=event.target.files?.[0];if(file)void upload(file);}}/></label>{uploading?<p role="status">Saving photo privately…</p>:adding.photo?<p className="pr-receive-hint">Photo attached</p>:null}<div className="pr-received-item-actions"><Button disabled={uploading} onClick={()=>setAdding(null)}>Cancel</Button><Button variant="primary" disabled={uploading||!adding.name.trim()||!Number.isFinite(adding.quantity)||adding.quantity<=0} onClick={()=>{setOutputs(current=>[...current,adding]);setAdding(null);}}>Add received item</Button></div></div></Sheet>:null}
 </ProductionFlow>;
}

'use client';
import {useEffect,useState} from 'react';
import {Screen} from './ui';
import {captureJSON} from '@/lib/smart-capture/client';
import {itemBusinessCode, validNamingRule, type ItemNamingRule, type NamingField} from '@/lib/threadflo/item-naming';
import './purchase-entry/purchase-entry.css';
import './purchase-entry/purchase-journey.css';

const labels:Record<NamingField,string>={who:'Supplier / designer',product:'Product',design:'Design code',colour:'Colour'};
export function ItemNamingSettings(){
  const [rule,setRule]=useState<ItemNamingRule>(),[revision,setRevision]=useState(0),[editable,setEditable]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
  const [suppliers,setSuppliers]=useState<Array<{id:string;name:string}>>([]),[query,setQuery]=useState('');
  useEffect(()=>{let live=true;void captureJSON('/api/item-naming').then(r=>{if(live){setRule(r.rule as ItemNamingRule);setRevision(Number(r.revision));setEditable(Boolean(r.editable));}}).catch(e=>setMessage(e.message));return()=>{live=false;};},[]);
  useEffect(()=>{let live=true;const timer=setTimeout(()=>void captureJSON(`/api/item-naming?parties=${encodeURIComponent(query)}`).then(r=>{if(live)setSuppliers(r.records as typeof suppliers);}).catch(()=>undefined),200);return()=>{live=false;clearTimeout(timer);};},[query]);
  const save=async()=>{if(!rule||!validNamingRule(rule)){setMessage('Use each naming field exactly once and fill every label.');return;}setBusy(true);try{const r=await captureJSON('/api/item-naming',{rule,revision});setRevision(Number(r.revision));setMessage('Naming rules saved. Existing item codes are unchanged.');}catch(e){setMessage(e instanceof Error?e.message:'Could not save.');}finally{setBusy(false);}};
  return <Screen title="Naming logic" back="/more"><div className="pe-design pe-review pe-editor">
    <p>New items use these naming rules. The same supplier/designer, product, design and known colour identifies the same item. Unknown colours remain separate. Existing codes stay unchanged.</p>
    {message?<p role="status">{message}</p>:null}
    {rule?<><section className="pe-review-card"><h2>Business code</h2><div className="pe-inline-fields">
      {rule.fields.map((field,index)=><label key={index}>Part {index+1}<select disabled={!editable||busy} value={field} onChange={e=>setRule({...rule,fields:rule.fields.map((v,i)=>i===index?e.target.value as NamingField:v)})}>{Object.entries(labels).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>)}
      <label>Separator<select disabled={!editable||busy} value={rule.separator} onChange={e=>setRule({...rule,separator:e.target.value})}><option value="/">Slash /</option><option value="-">Dash -</option><option value=" · ">Dot ·</option></select></label>
    </div><p><code>{itemBusinessCode(rule,{who:'Kalpana',product:rule.productLabels.saree||'Saree',design:'RTS10',colour:rule.colourLabels.red||'Red'})}</code></p></section>
    <section className="pe-review-card"><h2>Supplier / designer names in codes</h2><p>Use a short name such as Kalpana. The saved supplier remains the identity behind the name.</p><label>Find supplier or designer<input value={query} onChange={e=>setQuery(e.target.value)}/></label>
      {suppliers.map(s=><label key={s.id}>{s.name}<input disabled={!editable||busy} placeholder={s.name} value={rule.supplierLabels[s.id]||''} onChange={e=>{const next={...rule.supplierLabels};if(e.target.value)next[s.id]=e.target.value;else delete next[s.id];setRule({...rule,supplierLabels:next});}}/></label>)}
    </section>
    {(['productLabels','colourLabels'] as const).map(kind=><section className="pe-review-card" key={kind}><h2>{kind==='productLabels'?'Product names':'Colour names'}</h2><div className="pe-inline-fields">{Object.entries(rule[kind]).map(([key,value])=><label key={key}>{key.replaceAll('_',' ')}<input disabled={!editable||busy} value={value} onChange={e=>setRule({...rule,[kind]:{...rule[kind],[key]:e.target.value}})}/></label>)}</div></section>)}
    {editable?<button className="pe-primary" disabled={busy} onClick={()=>void save()}>{busy?'Saving…':'Save naming rules'}</button>:<p>Only an owner or admin can change these rules.</p>}</>:!message?<p>Loading naming rules…</p>:null}
  </div></Screen>;
}

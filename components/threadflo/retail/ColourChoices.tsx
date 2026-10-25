'use client';
import {useEffect,useState} from 'react';
import {Plus} from 'lucide-react';
import {ColourEditor} from './ColourEditor';
export function ColourChoices({product,entity,select,selected,canEdit=true}:{product:string;entity:string;select?:(name:string)=>void;selected?:string;canEdit?:boolean}){
 const [colours,setColours]=useState<string[]>([]),[editable,setEditable]=useState(false),[editing,setEditing]=useState(false),[error,setError]=useState(''),[attempt,setAttempt]=useState(0);
 useEffect(()=>{let live=true;setError('');void fetch(`/api/retail/colours?product=${product}&entity=${entity}`,{cache:'no-store'}).then(async r=>{const b=await r.json();if(!r.ok)throw Error(b.error||'Could not load colours.');if(live){setColours(Array.from(new Set([...(b.colours||[]).map((c:{name:string})=>c.name),...(b.legacyColour?[b.legacyColour]:[])])) as string[]);setEditable(b.canEdit);}}).catch(e=>{if(live)setError(e.message);});return()=>{live=false;};},[product,entity,attempt]);
 if(editing)return <ColourEditor product={product} entity={entity} onCancel={()=>setEditing(false)} onSave={name=>{setColours(c=>Array.from(new Set([...c,name])));setEditing(false);select?.(name);}}/>;
 return <div>{error?<p className="retail-error" role="alert">{error}<button className="tf-link" onClick={()=>setAttempt(n=>n+1)}>Retry</button></p>:null}<div className="retail-colours">{colours.map(c=><button key={c} type="button" aria-pressed={selected===c} onClick={()=>select?.(c)}>{c}</button>)}{canEdit&&editable?<button type="button" aria-label="Add colour" onClick={()=>setEditing(true)}><Plus size={18}/></button>:null}</div>{!colours.length&&!error&&!editable?<p className="retail-muted">Ask a catalogue editor to add the colour.</p>:null}</div>;
}

'use client';
import {useState} from 'react';
import type {VoucherLine} from '@/lib/threadflo/voucher-config';
import {colourCountLimit} from '@/lib/threadflo/purchase-colours';
import {money} from '../ui';
export function ColourCount({line,index,total,remaining,onChoose,onBack}:{line:VoucherLine;index:number;total:number;remaining:number;onChoose:(n:number)=>void;onBack:()=>void}){
 const [count,setCount]=useState('1'),[exact,setExact]=useState(false);
 const limit=colourCountLimit(line,remaining),n=Number(count),valid=Number.isInteger(n)&&n>=(exact?6:1)&&n<=limit;
 return <section className="pe-screen pe-design pe-colour-count"><header className="pe-top"><button onClick={onBack}>Save & leave</button><span>Invoice line {index+1} of {total}</span></header>
  <div className="pe-review-card"><code>{String(line.supplierCode||'Supplier code not read')}</code><p>{line.name}</p><p>{String(line.qty)} {String(line.unit||'pcs')} · {money(Number(line.rate)||0)} each</p></div>
  <h1>How many colours of this item came in?</h1><div className="pe-colour-choices">{[1,2,3,4,5,6].map(k=><button key={k} disabled={k>limit} className={(!exact&&n===k||exact&&k===6)?'selected':''} aria-pressed={!exact&&n===k||exact&&k===6} onClick={()=>{setExact(k===6);setCount(String(k));}}>{k===6?'6+':k}</button>)}</div>
  {exact?<label>Exact number of colours<input type="number" inputMode="numeric" min={6} max={limit} step={1} value={count} onChange={e=>setCount(e.target.value)}/></label>:null}
  <div className="pe-colour-slots" aria-label="Photos to take">{Array.from({length:valid?Math.min(n,12):0},(_,i)=><span key={i}>{i+1}</span>)}{valid&&n>12?<span>+{n-12}</span>:null}</div>
  <p>{valid?`${n} ${n===1?'photo':'photos'}, one for each colour`:`Enter between 1 and ${limit}.`}</p><p>You’ll enter the quantity of each colour during review.</p>
  <button className="pe-primary" disabled={!valid} onClick={()=>onChoose(n)}>Take {valid?n:''} {n===1?'photo':'photos'}</button>
 </section>;
}

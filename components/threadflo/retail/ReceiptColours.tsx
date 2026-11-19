'use client';
import {useId,useState} from 'react';
import {Camera,Plus,X,ChevronUp} from 'lucide-react';
import {number,type VoucherLine} from '@/lib/threadflo/voucher-config';
import {receiptPartitions,type ReceiptPartition} from '@/lib/threadflo/receipt-partitions';

export function ReceiptColours({line,onChange,onPhoto}:{line:VoucherLine;onChange:(rows:ReceiptPartition[])=>void;onPhoto:(partitionId:string)=>void}) {
 const optionsId=useId(),rows=receiptPartitions(line),[expanded,setExpanded]=useState(false);
 const unspecified=Math.round((Number(line.receivedQty??line.qty)-rows.reduce((sum,row)=>sum+number(row.quantity),0))*1000)/1000;
 const patch=(id:string,changes:Partial<ReceiptPartition>)=>onChange(rows.map(row=>row.id===id?{...row,...changes}:row));
 function add(){onChange([...rows,{id:crypto.randomUUID(),colour:'',quantity:0,location:''}]);setExpanded(true);}
 return <>
  <div className="v7-colour-toggle"><span>{rows.length?`${rows.map(row=>[row.colour||'Unspecified colour',row.size].filter(Boolean).join(' · ')+' · '+row.quantity).join(' / ')}${unspecified?` · ${unspecified} unspecified`:''}`:'Colour unspecified'}</span><button type="button" onClick={()=>rows.length?setExpanded(value=>!value):add()}>{expanded?<ChevronUp size={13}/>:<Plus size={13}/>} {expanded?'Hide colours':'Add colour'}</button></div>
  {expanded?<div className="v7-colour-panel">
   <p>Colours &amp; sizes · Separate quantities and optional photos</p>
   {rows.map((row,index)=><div className="v7-colour-row" key={row.id}>
    <button type="button" className="v7-colour-photo" aria-label={`Add colour photo ${index+1}`} onClick={()=>onPhoto(row.id)}>{row.photo?<img src={row.photo} alt=""/>:<Camera size={16}/>}</button>
    <input list={optionsId} aria-label={`Colour ${index+1}`} placeholder="Colour" value={row.colour} maxLength={80} onChange={event=>patch(row.id,{colour:event.target.value})}/>
    <input aria-label={`Size ${index+1}`} placeholder="Size" value={row.size||''} maxLength={80} onChange={event=>patch(row.id,{size:event.target.value})}/>
    <input aria-label={`Colour ${index+1} quantity`} type="number" min="0" step="any" placeholder="Qty" value={row.quantity||''} onChange={event=>patch(row.id,{quantity:Number(event.target.value)})}/>
    <button type="button" aria-label={`Remove colour ${index+1}`} onClick={()=>onChange(rows.filter(item=>item.id!==row.id))}><X size={14}/></button>
   </div>)}
   <datalist id={optionsId}>{['Black','Blue','White','Red','Green','Yellow','Pink','Purple','Brown','Beige','Grey','Gold','Other'].map(colour=><option key={colour} value={colour}/>)}</datalist>
   <div className="v7-between"><button type="button" className="v7-colour-add" disabled={rows.length>=50} onClick={add}><Plus size={14}/>Add another colour</button><small>{unspecified} {String(line.unit||'pcs')} unspecified</small></div>
   <button type="button" className="v7-colour-remove" onClick={()=>{onChange([]);setExpanded(false);}}>Remove colour breakdown</button>
  </div>:null}
 </>;
}

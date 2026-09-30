"use client";
import {useState} from 'react';
import type {VoucherDocument} from '@/lib/threadflo/voucher-config';
export function InvoiceEvidence({doc,field}:{doc:VoucherDocument;field:string}){
 const [open,setOpen]=useState(false);let sources:Array<{id:string;scan?:string|null}>=[];try{sources=JSON.parse(String(doc.h.capture_evidence||'[]'));}catch{return null;}
 const line=field.startsWith('line:')?doc.lines.find(l=>l.id===field.slice(5)):null,page=Number(line?.sourcePage)||null;
 if(!sources.length)return null;const relevant=page&&sources.length>1?sources.filter((_,i)=>i+1===page):sources;
 return <div className="pi-editor-hint"><button type="button" onClick={()=>setOpen(!open)}>View source evidence</button>{open?<div className="grid gap-2"><p>Full source page; precise field location is unavailable.</p>{relevant.map((source,i)=><div key={source.id}><a className="underline" href={`/api/capture/assets/${source.id}${page&&sources.length===1?`#page=${page}`:''}`} target="_blank" rel="noreferrer">Original source {page||i+1}</a>{source.scan?<a className="ml-3 underline" href={`/api/capture/assets/${source.id}?derivative=${encodeURIComponent(source.scan)}`} target="_blank" rel="noreferrer">Processed version used</a>:null}</div>)}</div>:null}</div>;
}

"use client";
import { useMemo, useState, useEffect } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { History, Receipt, Users, ScanLine } from "lucide-react";
import { useOSStore } from "@/lib/os-store";
import { useOSAccess } from "@/components/os/useOSAccess";
import { buildMasterSearchIndex } from "@/lib/master-search";
import { getOperationalForm } from "@/lib/operational-form-registry";
import { canReadMaster } from "@/lib/threadflo/access";
import { FORM_KEYS, F } from "@/lib/threadflo/voucher-config";
import { productPhoto, recordDocuments } from "@/lib/threadflo/data";
import { Screen, SearchInput, Row, Photo, Empty } from "./ui";
import { useServerSearch } from "@/lib/threadflo/server-search";
export function GlobalSearch(){
 const s=useOSStore(),access=useOSAccess(),params=useSearchParams();const [query,setQuery]=useState(params.get("code")||params.get("q")||""),[filter,setFilter]=useState("All"),[recent,setRecent]=useState<string[]>([]);
 const key=`threadflo:search:${s.businessGroup.id}:${s.activeUser.id}`;
 useEffect(()=>{try{setRecent(JSON.parse(localStorage.getItem(key)||"[]"))}catch{}},[key]);
 const index=useMemo(()=>buildMasterSearchIndex(s,access.role,access.grants),[s,access.role,access.grants]);
 const docs=useMemo(()=>recordDocuments(s).filter(d=>getOperationalForm(FORM_KEYS[d.form]).allowed_functions.some(k=>access.functionAccess.includes(k))),[s,access.functionAccess]);
 const entities=index.filter(r=>!["invoice","job_issue"].includes(r.type)&&canReadMaster(access,r.type==="customer"?"customers":r.type==="supplier"?"suppliers":r.type==="external_worker"?"karigars":r.type==="location"?"locations":"products")).map(r=>({id:r.id,title:r.title,meta:r.currentState||r.subtitle,group:["product_passport","item_master"].includes(r.type)?"Products":"Parties",href:r.type==="product_passport"?`/more/products/${r.id}`:r.type==="item_master"?`/more/items/${r.id}`:r.type==="location"?"/more/locations":`/more/parties/${r.id}`,text:[r.title,r.subtitle,...r.keywords].join(" ").toLowerCase(),photo:r.type==="product_passport"?productPhoto(s,r.id):undefined}));
 const records=docs.map(d=>({id:d.id,title:`${d.h.vchr} · ${s.parties.find(p=>p.id===d.h.party)?.name||F[d.form].name}`,meta:`${F[d.form].name} · ${d.h.date}`,group:"Records",href:`/r/${encodeURIComponent(d.id)}`,text:[d.h.vchr,d.h.bill_no,d.h.date,s.parties.find(p=>p.id===d.h.party)?.name,...d.lines.map(l=>`${l.code} ${l.name}`)].join(" ").toLowerCase(),photo:undefined}));
 const server=useServerSearch(query,s.activeEntityId,{products:canReadMaster(access,"products"),suppliers:canReadMaster(access,"suppliers"),karigars:canReadMaster(access,"karigars"),customers:canReadMaster(access,"customers")});
 // The device holds the most recent records only; the server answers for the whole business.
 const local=[...entities,...records].filter(r=>(filter==="All"||r.group===filter)&&r.text.includes(query.toLowerCase()));
 const seen=new Set(local.map(r=>r.id)),matches=[...local,...server.rows.filter(r=>!seen.has(r.id)&&(filter==="All"||r.group===filter))].slice(0,70);
 const remember=()=>{if(!query.trim())return;const next=[query,...recent.filter(x=>x!==query)].slice(0,6);setRecent(next);try{localStorage.setItem(key,JSON.stringify(next));}catch{/* Search still works without storage. */}};
 return <Screen detail><header className="tf-horizontal"><SearchInput value={query} onChange={setQuery} autoFocus/><Link href="/" className="tf-link">Cancel</Link></header>{query?<><div className="tf-chips">{["All","Products","Records","Parties"].map(t=><button className="tf-chip" key={t} aria-pressed={filter===t} onClick={()=>setFilter(t)}>{t}</button>)}</div>{["Products","Records","Parties"].map(group=>{const rows=matches.filter(r=>r.group===group);return rows.length?<div className="tf-stack" key={group}><div className="tf-eyebrow">{group}</div><div className="tf-list">{rows.map(r=><div key={r.id} onClick={remember}><Row title={r.title} meta={r.meta} href={r.href} photo={<Photo src={r.photo} icon={group==="Records"?<Receipt/>:group==="Parties"?<Users/>:undefined}/>}/></div>)}</div></div>:null})}{server.busy?<p className="tf-cap" role="status">Searching all records…</p>:server.failed?<p className="tf-cap" role="status">Showing records on this device only. Check the connection to search everything.</p>:null}{!matches.length&&!server.busy?<Empty title={`Nothing for “${query}”`}>Try a design number, phone, bill number, or party name. Some records may be hidden for your role.</Empty>:null}</>:<>{recent.length?<div className="tf-stack"><div className="tf-eyebrow">Recent searches</div><div className="tf-chips">{recent.map(q=><button className="tf-chip" key={q} onClick={()=>setQuery(q)}><History size={16}/>{q}</button>)}</div></div>:null}<div className="tf-stack"><div className="tf-eyebrow">Products and records</div><div className="tf-list">{[...entities.filter(r=>r.group==="Products").slice(0,1),...records.slice(0,2)].map(r=><Row key={r.id} title={r.title} meta={r.meta} href={r.href} photo={<Photo src={r.photo} icon={r.group==="Records"?<Receipt/>:undefined}/>}/>)}</div></div><p className="tf-cap">Search by design no., SKU, phone, bill no., voucher, karigar or godown.</p><Link href="/scan?backTo=%2Fsearch" className="tf-sub tf-horizontal"><ScanLine size={18}/>Find product or item by label</Link></>}</Screen>;
}

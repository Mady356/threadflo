"use client";
import { useState, useCallback } from "react";
import Link from "next/link";
import { ArrowDownLeft, ArrowUpRight, Camera, FileText, Pencil, ShoppingBag, Store, Truck, Undo2 } from "lucide-react";
import { useOSStore } from "@/lib/os-store";
import { useAuth } from "@/lib/auth";
import { useOSAccess } from "@/components/os/useOSAccess";
import { getOperationalForm, type OperationalFormKey } from "@/lib/operational-form-registry";
import { Screen, SearchEntry, Row, Photo, Sheet, Empty } from "./ui";
export function Welcome() {
  const store=useOSStore(),auth=useAuth();const [switching,setSwitching]=useState(false);const close=useCallback(()=>setSwitching(false),[]);
  const business=store.companyEntities.find(e=>e.id===store.activeEntityId);const date=new Date();
  const name=(auth.user?.name||store.activeUser.name).split(" ")[0];
  return <Screen><header className="tf-top" style={{padding:0,minHeight:44,marginTop:-4}}><Link className="tf-wordmark" href="/">thread<span>flo</span></Link><button className="tf-chip" onClick={()=>setSwitching(true)}><Store/>{business?.name||store.businessGroup.name}</button></header><SearchEntry/><div className="tf-welcome"><h1>Good {date.getHours()<12?"morning":date.getHours()<17?"afternoon":"evening"}, {name}</h1><p className="tf-sub">{date.toLocaleDateString("en-IN",{weekday:"long",day:"numeric",month:"long"})}</p><p className="tf-cap">Pick a section below to start.</p></div>{switching?<Sheet title="Choose store" onClose={close}><div className="tf-list">{store.companyEntities.filter(e=>e.id===store.activeEntityId||store.entityAccess.some(a=>a.user_id===store.activeUser.id&&a.company_entity_id===e.id)).map(e=><Row key={e.id} title={e.name} onClick={()=>{store.setActiveEntityId(e.id);close()}}/>)}</div></Sheet>:null}</Screen>;
}
const entries = {
  purchase:[{title:"Photograph invoice",meta:"Paper bill from supplier",icon:Camera,href:"/purchase/purchase-entry?source=photo",key:"purchase_entry",primary:true},{title:"Upload PDF",meta:"From WhatsApp or email",icon:FileText,href:"/purchase/purchase-entry?source=pdf",key:"purchase_entry"},{title:"Enter manually",meta:"No invoice available",icon:Pencil,href:"/purchase/purchase-entry",key:"purchase_entry"},{title:"Purchase return",meta:"Against an earlier purchase",icon:Undo2,href:"/purchase/purchase-returns",key:"purchase_return"}],
  production:[{title:"Job issue",meta:"Send material to a karigar",icon:ArrowUpRight,href:"/production/job-issue",key:"job_issue",primary:true},{title:"Job receive",meta:"Against an open job",icon:ArrowDownLeft,href:"/production/job-receive",key:"job_receive"},{title:"Godown transfer",meta:"Move stock between locations",icon:Truck,href:"/production/godown-transfer",key:"godown_transfer"}],
  sales:[{title:"New sale",meta:"Customer, then catalog",icon:ShoppingBag,href:"/sales/record-sale",key:"sales_invoice",primary:true},{title:"Sales return",meta:"Against an earlier sale",icon:Undo2,href:"/sales/sales-returns",key:"sales_return"}]
};
export function Launcher({section}:{section:keyof typeof entries}) {
  const access=useOSAccess(),store=useOSStore();const rows=entries[section].filter(e=>getOperationalForm(e.key as OperationalFormKey).allowed_functions.some(k=>access.functionAccess.includes(k)));
  const render=(row:typeof rows[number])=><Row key={row.title} title={row.title} meta={row.key==="job_receive"?`${row.meta} · ${store.jobs.filter(j=>!["completed","cancelled"].includes(j.status)).length} open`:row.meta} href={row.href} photo={<Photo icon={<row.icon/>} primary={"primary" in row && row.primary}/>}/>;
  return <Screen title={section[0].toUpperCase()+section.slice(1)}><SearchEntry/>{section==="purchase"?<><div className="tf-stack"><div className="tf-eyebrow">New purchase entry</div><div className="tf-list">{rows.filter(r=>r.key==="purchase_entry").map(render)}</div></div>{rows.some(r=>r.key==="purchase_return")?<div className="tf-stack"><div className="tf-eyebrow">Other forms</div><div className="tf-list">{rows.filter(r=>r.key==="purchase_return").map(render)}</div></div>:null}</>:<div className="tf-list">{rows.map(render)}</div>}{!rows.length?<Empty title="No forms available">Your role does not have access to these forms.</Empty>:null}</Screen>;
}

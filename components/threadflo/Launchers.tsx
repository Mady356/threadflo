"use client";
import { useState, useCallback } from "react";
import Link from "next/link";
import { ArrowDownLeft, ArrowUpRight, Camera, ImageIcon, Building2, User, Pencil, ShoppingBag, Store, Truck, Undo2 } from "lucide-react";
import { useOSStore } from "@/lib/os-store";
import { useAuth } from "@/lib/auth";
import { useOSAccess } from "@/components/os/useOSAccess";
import { getOperationalForm, type OperationalFormKey } from "@/lib/operational-form-registry";
import { branchName } from "@/lib/threadflo/branch";
import { recordDocuments } from "@/lib/threadflo/data";
import { PURCHASE_RETURN_VISIBLE } from '@/lib/threadflo/purchase-entry';
import { Screen, SearchEntry, Row, Photo, Sheet, Empty } from "./ui";
export function Welcome() {
  const store=useOSStore(),auth=useAuth();const [switching,setSwitching]=useState(false);const close=useCallback(()=>setSwitching(false),[]);
  const hydrated=store.operationalHydrated;
  const business=store.companyEntities.find(e=>e.id===store.activeEntityId);const date=new Date();
  // Wait for the server data before showing names — avoids the stale-local-cache flash.
  const name=hydrated?(auth.user?.name||store.activeUser.name).split(" ")[0]:"…";
  const orgName=hydrated?store.businessGroup.name:"Loading…";
  const activeBranchName=hydrated?(business?.name??""): "Loading…";
  const locations=store.locations.filter(l=>l.company_entity_id===store.activeEntityId);
  const stockLocation=hydrated?(locations[0]?.name||"—"):"…";
  const displayLocation=hydrated?(locations.find(l=>l.location_type==="display")?.name||locations[0]?.name||"—"):"…";
  return <Screen><header className="tf-top" style={{padding:0,minHeight:44,marginTop:-4}}><Link className="tf-wordmark" href="/">thread<span>flo</span></Link><Link className="tf-account" href="/more" aria-label="Account"><User/></Link></header><SearchEntry/><div className="tf-list tf-context" aria-busy={!hydrated}><div className="tf-context-row"><span className="tf-entity org"><Building2/></span><div className="tf-grow"><div className="tf-eyebrow">Organization</div><div className="tf-name">{orgName}</div></div></div><div className="tf-context-row"><span className="tf-entity branch"><Store/></span><div className="tf-grow"><div className="tf-eyebrow">Active branch</div><div className="tf-name">{activeBranchName}</div><div className="tf-meta">Stock from {stockLocation} · Sales from {displayLocation}</div></div>{hydrated?<button className="tf-button" onClick={()=>setSwitching(true)}>Switch</button>:null}</div></div><div className="tf-welcome"><h1>Good {date.getHours()<12?"morning":date.getHours()<17?"afternoon":"evening"}{hydrated?`, ${name}`:""}</h1><p className="tf-sub">{date.toLocaleDateString("en-IN",{weekday:"long",day:"numeric",month:"long"})}</p>{hydrated?<p className="tf-cap">Pick a section below to start.</p>:<p className="tf-cap" role="status">Loading your workspace…</p>}</div>{switching?<BranchSwitcher onClose={close}/>:null}</Screen>;
}
function BranchSwitcher({onClose}:{onClose:()=>void}){const s=useOSStore();const [selected,setSelected]=useState(s.activeEntityId);return <Sheet title="Switch branch" onClose={onClose}><div className="tf-list"><Row title={s.businessGroup.name} meta="Organization" photo={<span className="tf-entity org"><Building2/></span>}/>{s.companyEntities.filter(e=>e.id===s.activeEntityId||s.entityAccess.some(a=>a.user_id===s.activeUser.id&&a.company_entity_id===e.id&&a.permissions.view)).map(e=><Row key={e.id} title={e.name} meta={s.locations.filter(l=>l.company_entity_id===e.id).map(l=>l.name).join(", ")} photo={<span className="tf-entity branch"><Store/></span>} end={<span className={`tf-radio ${selected===e.id?"selected":""}`}/>} onClick={()=>setSelected(e.id)}/>)}</div><p className="tf-cap">Locations are always shown with their branch. Switching changes defaults for new operations only; open drafts keep their locations.</p><button className="tf-button tf-primary" onClick={()=>{s.setActiveEntityId(selected);onClose()}}>Work in {s.companyEntities.find(e=>e.id===selected)?.name}</button></Sheet>;

}
const entries = {
  purchase:[{title:"Take photo",meta:"Photograph the supplier’s invoice",icon:Camera,href:"/purchase/purchase-entry?source=photo",key:"purchase_entry",primary:true},{title:"Add photo",meta:"Choose an invoice photo from this phone",icon:ImageIcon,href:"/purchase/purchase-entry?source=upload",key:"purchase_entry"},{title:"Enter manually",meta:"No invoice to hand",icon:Pencil,href:"/purchase/purchase-entry",key:"purchase_entry"},{title:"Return to supplier",meta:"Starts from the original purchase",icon:Undo2,href:"/purchase/purchase-returns",key:"purchase_return"}],
  production:[{title:"Job issue",meta:"Send material to a job worker",icon:ArrowUpRight,href:"/production/job-issue",key:"job_issue",primary:true},{title:"Job receive",meta:"Goods back from a job worker",icon:ArrowDownLeft,href:"/production/job-receive",key:"job_receive"},{title:"Move stock",meta:"Between locations or branches",icon:Truck,href:"/production/godown-transfer",key:"godown_transfer"}],
  sales:[{title:"New sale",meta:"Customer, then show items",icon:ShoppingBag,href:"/sales/record-sale",key:"sales_invoice",primary:true},{title:"Customer return",meta:"Starts from the original sale",icon:Undo2,href:"/sales/sales-returns",key:"sales_return"}]
};
export function Launcher({section}:{section:keyof typeof entries}) {
  const access=useOSAccess(),store=useOSStore();const rows=entries[section].filter(e=>(e.key!=='purchase_return'||PURCHASE_RETURN_VISIBLE)&&getOperationalForm(e.key as OperationalFormKey).allowed_functions.some(k=>access.functionAccess.includes(k)));
  const pendingPurchases=section==="purchase"?recordDocuments(store).filter(d=>d.form==="pe"&&d.h.purchase_stage==="received"):[];
  const render=(row:typeof rows[number])=><Row key={row.title} title={row.title} meta={row.key==="job_receive"?`${row.meta} · ${store.jobs.filter(j=>!["completed","cancelled"].includes(j.status)).length} open`:row.meta} href={row.href} photo={<Photo icon={<row.icon/>} primary={"primary" in row && row.primary}/>}/>;
  return <Screen title={section[0].toUpperCase()+section.slice(1)} action={<span className="tf-context-chip"><Store/>{branchName(store)}</span>}><Link className="tf-search" href="/search">{section==="purchase"?"Search purchases, suppliers":section==="production"?"Search jobs, job workers":"Search sales, customers"}</Link>{section==="purchase"?<><div className="tf-stack"><div className="tf-eyebrow">New purchase</div><div className="tf-list">{rows.filter(r=>r.key==="purchase_entry").map(render)}</div></div>{pendingPurchases.length>0&&<div className="tf-stack"><div className="tf-eyebrow">Received · accounts pending</div><div className="tf-list">{pendingPurchases.map(d=><Row key={d.id} title={String(d.h.bill_no||d.h.vchr||"Purchase invoice")} meta={d.h.total_deferred?"Total mismatch · owner review needed":"Received · ready for review"} href={`/r/${d.recordId||d.id}`}/>)}</div></div>}{rows.some(r=>r.key==="purchase_return")?<div className="tf-stack"><div className="tf-eyebrow">Other</div><div className="tf-list">{rows.filter(r=>r.key==="purchase_return").map(render)}</div></div>:null}</>:<div className="tf-list">{rows.map(render)}</div>}{!rows.length?<Empty title="No forms available">Your role does not have access to these forms.</Empty>:null}</Screen>;
}

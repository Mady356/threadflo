"use client";
import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { ApprovedIcon } from "../ApprovedIcon";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/lib/auth";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import { visitLabel, visitTotals, type SalesVisit } from "@/lib/threadflo/sales-visit";
import { number } from "@/lib/threadflo/voucher-config";
import {localParkedDrafts,unconfirmedParkedDrafts} from "@/lib/threadflo/sales-drafts";
import {clearDraftRejection,validDraftOperation,type DraftOperation} from "@/lib/threadflo/sales-draft-recovery";
import { Button, RecordIdentity, Sheet, TaskHeader, money } from "../ui";
import { PicksSent } from "./Picks";
import "./sales-v2.css";
const DraftScanner = dynamic(() => import("@/components/os/ProductCodeScannerDialog").then(module => module.ProductCodeScannerDialog));

type Draft = {
  id: string; revision: number; status: "active" | "discarded";
  document: SalesVisit; updated_at: string; localOnly?:boolean;
};
type Operation = DraftOperation;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function savedTime(value:string){
  if(Date.now()-Date.parse(value)>=0&&Date.now()-Date.parse(value)<60000)return "Saved just now";
  const parts=new Intl.DateTimeFormat("en-IN",{day:"numeric",month:"short",hour:"2-digit",minute:"2-digit",hour12:true,timeZone:"Asia/Kolkata"}).formatToParts(new Date(value)),part=(key:string)=>parts.find(p=>p.type===key)?.value||"";
  return `Saved ${part('day')} ${part('month')}, ${part('hour')}:${part('minute')} ${part('dayPeriod').toUpperCase()}`;
}
export function DraftSales() {
  const auth=useAuth(),boot=useWorkspaceBootstrap(),entity=boot.data?.activeEntityId||'',scope=`${auth.user?.businessId}:${auth.user?.id}:${entity}`;
  if(boot.error)return <section className="sales-v2 sales-v2-drafts"><TaskHeader title="Draft Sales" back="/sales"/><div className="sales-v2-drafts-body"><p role="alert">{boot.error}</p><Button onClick={boot.retry}>Reload workspace</Button></div></section>;
  if(!auth.user||!entity)return <section className="sales-v2 sales-v2-drafts"><TaskHeader title="Draft Sales" back="/sales"/><div className="sales-v2-drafts-body"><p role="status">{boot.loading?'Opening draft sales…':'No authorised selling branch is available.'}</p></div></section>;
  // A business/employee/branch switch remounts all private rows, sheets and
  // retained commands before the new scope can render the old customer's name.
  return <DraftSalesForScope key={scope} entity={entity} scope={scope}/>;
}
function DraftSalesForScope({entity,scope}:{entity:string;scope:string}){
  const router=useRouter(),params=useSearchParams(),
    cache = `threadflo:sales-draft-operation:v1:${scope}`,
    from = params.get("fromVisit") || "",
    currentId = uuid.test(from) ? from : "";
  const [rows, setRows] = useState<Draft[]>([]), [removed, setRemoved] = useState<Draft[]>([]),
    [scanning, setScanning] = useState(false), [renaming, setRenaming] = useState(false),
    [query, setQuery] = useState(""), [count, setCount] = useState(0),
    [offset, setOffset] = useState(0), [next, setNext] = useState<number | null>(null),
    [removedOffset, setRemovedOffset] = useState(0), [removedNext, setRemovedNext] = useState<number | null>(null),
    [error, setError] = useState(""), [loading, setLoading] = useState(true),
    [recoveryIssue, setRecoveryIssue] = useState(""),
    [busy, setBusy] = useState(false), [pending, setPending] = useState<Operation | null>(null),
    [attempt, setAttempt] = useState(0), [rename, setRename] = useState<Draft | null>(null),
    [name, setName] = useState(""), [discard, setDiscard] = useState<Draft | null>(null),
    lock = useRef(false);
  useEffect(() => {
    setRows([]); setRemoved([]); setOffset(0); setRemovedOffset(0); setCount(0);
    try {
      const value = JSON.parse(localStorage.getItem(cache) || "null");
      if (value && !validDraftOperation(value,entity)) {
        setPending(null); setRecoveryIssue("The retained draft action could not be verified. Keep this device data; no new draft action can be submitted until the original request is reconciled.");
      } else setPending(value);
    } catch { setPending(null); setRecoveryIssue("The original draft action could not be recovered. Keep this device data; no new draft action can be submitted."); }
  }, [cache, entity]);
  useEffect(() => {
    if (!entity) return;
    const controller = new AbortController();
    setLoading(true); setError("");
    const local=localParkedDrafts(scope,entity,currentId,query);
    const read = async (discarded: boolean, start: number) => {
      const values = new URLSearchParams({entity,offset:String(start),discarded:discarded?"1":"0"});
      if (!discarded) { if (query) values.set("q",query); if (currentId) values.set("exclude",currentId); if(local.length)values.set("retained",local.map(row=>row.id).join(",")); }
      const response = await fetch("/api/sales/drafts?" + values, {cache:"no-store",signal:controller.signal}), body = await response.json();
      if (!response.ok) throw Object.assign(Error(body.error || "Draft sales unavailable."),{status:response.status});
      return body;
    };
    const timer = setTimeout(() => {
      void Promise.all([read(false,offset), read(true,removedOffset)]).then(([active,recent]) => {
        if (controller.signal.aborted) return;
        const merge = (old:Draft[], added:Draft[], start:number) => start ? [...old,...added.filter(row=>!old.some(prior=>prior.id===row.id))] : added;
        const unconfirmed=unconfirmedParkedDrafts(local,active.retained||[]);
        setRows(old=>merge(old,[...active.drafts,...unconfirmed.filter(row=>!active.drafts.some((source:Draft)=>source.id===row.id))],offset)); setRemoved(old=>merge(old,recent.drafts,removedOffset));
        setCount((Number.isSafeInteger(active.count) ? active.count : active.drafts.length)+unconfirmed.length);
        setNext(active.next); setRemovedNext(recent.next);
      }).catch(reason=>{if(!controller.signal.aborted){
        setError(reason.message);
        // An outage must not hide explicitly parked local work. An auth denial
        // is different: never present retained customer data as authorised.
        if(![401,403].includes(reason.status)){setRows(local);setCount(local.length);setNext(null);}
        else {setRows([]);setRemoved([]);setCount(0);setNext(null);}
      }})
        .finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    }, query ? 200 : 0);
    return ()=>{clearTimeout(timer);controller.abort();};
  }, [entity,scope,query,currentId,offset,removedOffset,attempt]);
  async function run(row:Draft, action:Operation["action"], label="") {
    if (lock.current || recoveryIssue) return;
    const recovering=Boolean(pending);
    const request = pending || {entity,id:row.id,revision:row.revision,operation:crypto.randomUUID(),action,name:label};
    if (!validDraftOperation(request,entity)) {setError("Draft action could not be verified in this workspace. Nothing submitted.");return;}
    try {localStorage.setItem(cache,JSON.stringify(request));}
    catch {setError("Could not retain the request. Nothing submitted.");return;}
    setPending(request);lock.current=true;setBusy(true);setError("");
    try {
      const response = await fetch("/api/sales/drafts",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(request)}),body=await response.json();
      if(!response.ok) {
        if(clearDraftRejection(recovering,response.status)){setPending(null);localStorage.removeItem(cache);}
        throw Error(body.error || "Draft action not confirmed.");
      }
      localStorage.removeItem(cache);setPending(null);setRename(null);setDiscard(null);
      const localKey=`threadflo:sales:v3:${scope}:${request.id}`;
      if(!localStorage.getItem(localKey+":operation"))localStorage.removeItem(localKey);
      setOffset(0);setRemovedOffset(0);setAttempt(value=>value+1);
    } catch(reason){setError((reason as Error).message);}
    finally {setBusy(false);lock.current=false;}
  }
  const locked=busy||Boolean(pending)||Boolean(recoveryIssue), back=currentId?`/sales?visit=${currentId}`:"/sales";
  const resume=(row:Draft)=>{
    if(currentId && currentId!==row.id) {
      const values=new URLSearchParams({visit:currentId,resumeDraft:row.id,resumeName:visitLabel(row.document)});
      router.push("/sales?"+values);
    } else router.push(`/sales?visit=${row.id}`);
  };
  return <section className="sales-v2 sales-v2-drafts" data-figma-node={rename ? "2960:33367" : rows.length ? "2956:27323" : "2956:27366"}>
    <TaskHeader title="Draft Sales" back={back} backLabel="Back to Sales"/>
    <div className="sales-v2-drafts-body">
      <div className="tf-approved-context-search">
        <img src="/approved/icons/sales-draft-search.svg" width="19" height="19" alt=""/>
        <input aria-label="Search draft or customer" placeholder="Search draft or customer" maxLength={100} value={query} onChange={event=>{setQuery(event.target.value);setOffset(0);}}/>
        <button type="button" aria-label="Scan draft or customer" onClick={()=>setScanning(true)}><ApprovedIcon name="scan"/></button>
      </div>
      <PicksSent entity={entity} query={query}/>
      <div className="sales-v2-drafts-count-row"><h2 className="sales-v2-drafts-count" aria-live="polite">{loading&&!rows.length?"Loading draft sales…":query?`${count} matching ${count===1?"draft":"drafts"}`:count?`${count} saved ${count===1?"draft":"drafts"}`:"Saved drafts"}</h2>{rows.some(row=>!row.localOnly)?<Button variant="navigation" className="sales-v2-rename-action" aria-pressed={renaming} disabled={locked} onClick={()=>setRenaming(value=>!value)}>{renaming?"Choose a draft":"Rename"}</Button>:null}</div>
      {error?<div role="alert">{error}<Button onClick={()=>setAttempt(value=>value+1)}>Reload drafts</Button></div>:null}
      {recoveryIssue?<p role="alert">{recoveryIssue}</p>:null}
      {pending?<div role="status"><p>Not sure if it was saved. Check before changing this draft.</p><Button disabled={busy||Boolean(recoveryIssue)} onClick={()=>void run({id:pending.id} as Draft,pending.action,pending.name)}>Check again</Button></div>:null}
      {rows.map(row=>{
        const visit=row.document,count=visit.document.lines.reduce((sum,line)=>sum+number(line.qty),0);
        return <article className="sales-v2-draft-row" key={row.id}>
          <button type="button" className="sales-v2-draft-resume" disabled={locked} onClick={()=>{if(renaming&&!row.localOnly){setRenaming(false);setRename(row);setName(String(visit.document.h.draft_name||visitLabel(visit)));}else resume(row);}} aria-label={`${renaming?"Rename":"Open"} ${visitLabel(visit)}`}>
            <RecordIdentity name={visitLabel(visit)} detail={[
              visit.document.h.customer_name && visit.document.h.customer_name !== visitLabel(visit) ? visit.document.h.customer_name : "",
              `${count} pcs`,
              row.localOnly ? "On this device" : "", savedTime(row.updated_at).replace(/^Saved (?=\d)/,"")
            ].filter(Boolean).join(" · ")}/>
            <span className="tf-directory-value">{money(visitTotals(visit).net)}</span><img src="/approved/icons/people-chevron.svg" width="16" height="16" alt="" />
          </button>
        </article>;
      })}
      {!loading && !error && !rows.length && (
        <p className="sales-v2-drafts-empty">
          {query ? "No matching drafts. Try a different draft label or customer." : "No saved drafts. Save a sale as a draft to finish it later."}
        </p>
      )}
      {next!==null?<Button disabled={loading} onClick={()=>setOffset(next)}>Load more drafts</Button>:null}
      {removed.length?<details className="sales-v2-drafts-recovery"><summary>Recently discarded</summary>{removed.map(row=><div key={row.id}><span>{visitLabel(row.document)}</span><Button disabled={locked} onClick={()=>void run(row,"restore")}>Restore draft</Button></div>)}{removedNext!==null?<Button disabled={loading} onClick={()=>setRemovedOffset(removedNext)}>Earlier discarded drafts</Button>:null}</details>:null}
    </div>
    {scanning?<DraftScanner open title="Scan draft or customer" manualPlaceholder="Type a draft label or customer name" onClose={()=>setScanning(false)} onScanValue={async value=>{setQuery(value.trim().slice(0,100));setOffset(0);setScanning(false);return true;}}/>:null}
    {rename?<div className="sales-v2-draft-rename"><Sheet title="Rename draft" onClose={()=>{if(!busy)setRename(null);}} paused={busy} initialFocus="container" headerAction={<span aria-hidden="true"/>}>
      <p>Only the draft’s name changes.</p>
      <label>Draft name<input aria-label="Draft name" maxLength={120} disabled={locked} value={name} onChange={event=>setName(event.target.value)}/></label>
      {error?<p role="alert">{error}</p>:null}
      <Button variant="primary" loading={busy} disabled={locked||!name.trim()} onClick={()=>void run(rename,"rename",name.trim())}>Save name</Button>
      <Button variant="navigation" className="tf-native-outline" disabled={busy} onClick={()=>setRename(null)}>Cancel</Button>
    </Sheet></div>:null}
    {discard?<Sheet title="Discard draft" onClose={()=>{if(!busy)setDiscard(null);}}><p>This keeps the draft in Recently discarded. No invoice, stock movement or payment is recorded.</p><Button variant="danger" disabled={locked} onClick={()=>void run(discard,"discard")}>Discard draft</Button><Button disabled={busy} onClick={()=>setDiscard(null)}>Keep draft</Button></Sheet>:null}
  </section>;
}

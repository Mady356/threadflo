"use client";
import { shortRefs } from "@/lib/threadflo/short-reference";
import {useEffect,useRef,useState,type ReactNode} from "react";
import Link from "next/link";
import {useRouter,useSearchParams} from "next/navigation";
import dynamic from "next/dynamic";
import {HomeHeader} from "../foundation";
import {ApprovedIcon} from "../ApprovedIcon";
import {Button,DirectoryRecord,IconButton,Sheet} from "../ui";
import {SalesNavigator} from "./SalesNavigator";
import {SalesNewAction} from "./SalesSaleGuard";
import {OnlineOrdersToSend} from "./OnlineOrders";
import {SlotLines} from "../agents/slots";
import {readServiceWorkPage,serviceStageLabel,type ServiceWorkRow} from "@/lib/threadflo/sales-service-worklist";
import type {SalesOrder} from "@/lib/threadflo/sales-order";
import {emptyOrderWorkFilters,orderSortOptions,orderWorkSummary, orderRowSummary,validOrderWorkFilters,workOptions,type OrderWorkFilters,type OrderWorkState} from "@/lib/threadflo/sales-order-worklist";
const Scanner=dynamic(()=>import("@/components/os/ProductCodeScannerDialog").then(m=>m.ProductCodeScannerDialog));
export function SalesOrderWorklist({entity,scope}:{entity:string;scope:string}) {
  const router=useRouter(),params=useSearchParams(),from=params.get("fromVisit")||"",
    serviceView=params.get("view")==="alterations",
    active=/^[0-9a-f-]{36}$/i.test(from)?from:"",sellHref=active?`/sales?visit=${active}`:"/sales",
    cache=`threadflo:sales-worklist:v1:${scope}`;
  const [orders,setOrders]=useState<SalesOrder[]>([]),[summaries,setSummaries]=useState<Record<string,OrderWorkState>>({}),
    [services,setServices]=useState<ServiceWorkRow[]>([]),
    [query,setQuery]=useState(""),[offset,setOffset]=useState(0),[next,setNext]=useState<number|null>(null),
    [loading,setLoading]=useState(true),[error,setError]=useState(""),[attempt,setAttempt]=useState(0),
    [filters,setFilters]=useState<OrderWorkFilters>(structuredClone(emptyOrderWorkFilters)),[ready,setReady]=useState(false),
    [sheet,setSheet]=useState<"filter"|"sort"|null>(null),[scan,setScan]=useState(false);
  const lastRequest=useRef("");
  useEffect(()=>{
    try {const saved=JSON.parse(sessionStorage.getItem(cache)||"null");if(validOrderWorkFilters(saved))setFilters(saved);}catch{/* Read-only filters can be selected again. */}
    setReady(true);
  },[cache]);
  useEffect(()=>{if(ready)try{sessionStorage.setItem(cache,JSON.stringify(filters));}catch{/* Storage failure must not block a read-only worklist. */}},[cache,ready,filters]);
  const fingerprint=JSON.stringify(filters);
  useEffect(()=>{
    if(!entity||!ready)return;
    const controller=new AbortController(),request=JSON.stringify([entity,query,fingerprint,offset,attempt]);lastRequest.current=request;
    setLoading(true);setError("");
    const timer=setTimeout(()=>void(async()=>{
      try {
        const values=new URLSearchParams({entity,q:query,offset:String(offset),worklist:"1",filters:fingerprint,...(serviceView?{services:"1"}:{})}),response=await fetch("/api/sales/orders?"+values,{cache:"no-store",signal:controller.signal}),body=await response.json();
        if(!response.ok)throw Error(body.error||"Sales Orders unavailable.");
        if(controller.signal.aborted||lastRequest.current!==request)return;
        if(serviceView){const page=readServiceWorkPage(body,entity,offset);setServices(old=>offset?[...old,...page.rows.filter(row=>!old.some(prior=>prior.id===row.id))]:page.rows);setNext(page.next);return;}
        setOrders(old=>offset?[...old,...body.orders.filter((row:SalesOrder)=>!old.some(prior=>prior.id===row.id))]:body.orders);
        setSummaries(old=>offset?{...old,...body.summaries}:body.summaries||{});setNext(body.next);
      } catch(reason){if(!controller.signal.aborted)setError((reason as Error).message);}
      finally{if(!controller.signal.aborted)setLoading(false);}
    })(),query?200:0);
    return()=>{clearTimeout(timer);controller.abort();};
  },[entity,ready,query,fingerprint,offset,attempt,serviceView]);
  const reset=(value:OrderWorkFilters)=>{setOrders([]);setServices([]);setSummaries({});setOffset(0);setNext(null);setFilters(value);setSheet(null);};
  const activeFilters=filters.work.length+Number(filters.statuses.length===1&&filters.statuses[0]==="partial")+Number(Boolean(filters.customer))+Number(Boolean(filters.from||filters.to));
  const showFilterSummary = serviceView || activeFilters !== 1 || filters.work.length !== 1;
  const today=new Date().toLocaleDateString("en-CA",{timeZone:"Asia/Kolkata"});
  const orderDaysLate=(order:SalesOrder)=>order.neededBy&&order.neededBy<today?Math.round((Date.parse(today)-Date.parse(order.neededBy))/86400000):0;
  const shortDate=(value:string)=>new Date(`${value}T12:00:00Z`).toLocaleDateString("en-IN",{day:"numeric",month:"short",timeZone:"UTC"});
  // Late first, then what can be invoiced today, then everything still being worked on.
  const grouped=!serviceView&&!filters.work.length;
  const orderGroups=grouped?[
    {title:"Late",orders:orders.filter(order=>orderDaysLate(order)>0)},
    {title:"Ready to invoice",orders:orders.filter(order=>!orderDaysLate(order)&&summaries[order.id]?.readyToInvoice)},
    {title:"In progress",orders:orders.filter(order=>!orderDaysLate(order)&&!summaries[order.id]?.readyToInvoice)},
  ]:[{title:"",orders}];
  const startNewSale = () => router.push(active ? `/sales?visit=${active}&startNew=1` : `/sales?visit=${crypto.randomUUID()}`);
  const relatedSales = (
    <details className="sales-order-related">
      <summary>Sales views and actions</summary>
      <Link onClick={() => setSheet(null)} href={active ? `/sales/orders?view=alterations&fromVisit=${active}` : "/sales/orders?view=alterations"}>Customer alterations</Link>
      <Link onClick={() => setSheet(null)} href={active ? `/sales/drafts?fromVisit=${active}` : "/sales/drafts"}>Saved drafts</Link>
      <SalesNewAction onClick={() => { setSheet(null); startNewSale(); }} />
    </details>
  );
  return <section className={`so-screen final-sales-orders sales-v2${serviceView?' sales-v2-service-worklist':''}`} data-figma-node={serviceView?"2548:13486":filters.work.length===1&&filters.work[0]==="production"?"2956:27244":"2956:27156"}>
    <HomeHeader title="Sales" action={serviceView ? <SalesNewAction onClick={startNewSale}/> : undefined}/>
    {serviceView && <SalesNavigator active="orders" sellHref={sellHref}/>}
    <div className="so-body so-worklist">
      {!serviceView && <SalesNavigator active="orders" sellHref={sellHref}/>}
      <div className="tf-approved-context-search"><ApprovedIcon name="search"/><input aria-label="Search Sales Orders" placeholder="Search Sales Orders" maxLength={100} value={query} onChange={event=>{setQuery(event.target.value);setOffset(0);setOrders([]);setServices([]);setSummaries({});}}/><button type="button" aria-label="Scan Sales Order reference" onClick={()=>setScan(true)}><ApprovedIcon name="scan"/></button></div>
      <div className="sales-v2-order-tools">{showFilterSummary && filters.work.length>0?<div className="sales-v2-order-applied">{filters.work.map(value=><button type="button" key={value} aria-label={`Remove ${workOptions.find(([key])=>key===value)?.[1]} filter`} onClick={()=>reset({...filters,work:filters.work.filter(v=>v!==value)})}>{workOptions.find(([key])=>key===value)?.[1]} <span aria-hidden="true">×</span></button>)}</div>:null}<span className="tf-filter-tool"><IconButton icon="filter" label="Filter Sales Orders" aria-description={activeFilters ? `${activeFilters} active filters` : undefined} aria-haspopup="dialog" aria-expanded={sheet==="filter"} onClick={()=>setSheet("filter")}/>{showFilterSummary && activeFilters>0?<span className="final-filter-count">{activeFilters}</span>:null}</span><IconButton icon="sort" label="Sort Sales Orders" aria-haspopup="dialog" aria-expanded={sheet==="sort"} onClick={()=>setSheet("sort")}/></div>
      {!serviceView&&!query&&!activeFilters?<SlotLines slot="sales_orders" look="sales" params={{entity}}/>:null}
      {!serviceView&&!query&&!activeFilters?<OnlineOrdersToSend entity={entity} next={grouped?<h2>Open Sales Orders</h2>:null}/>:null}
      {grouped?null:<h2>{serviceView?"Customer alterations":filters.work.length===1?workOptions.find(([key])=>key===filters.work[0])?.[1]:"Open Sales Orders"}</h2>}
      {error?<div role="alert">{error}<Button onClick={()=>setAttempt(n=>n+1)}>Retry</Button></div>:null}
      {serviceView?services.map(row=><Link className="so-order-row" href={`/sales/services?id=${row.id}`} key={row.id}><div><strong>{row.customer}</strong><span>{shortRefs(row.reference)} ›</span></div><small>1 {row.garment} · Customer owned · {serviceStageLabel[row.stage]}</small></Link>):orderGroups.map(group=>group.orders.length?<div className="so-order-group" key={group.title}>
        {grouped?<h3 className="tf-list-group-heading">{group.title}</h3>:null}
        {group.orders.map(order=>{const late=orderDaysLate(order);return(
        <DirectoryRecord key={order.id} className={"so-order-row"+(late>0?" tf-attention":"")} name={order.customer.name}
          detail={[order.reference,grouped?orderRowSummary(order,summaries[order.id]):orderWorkSummary(order,summaries[order.id],filters.work.length===1&&filters.work[0]==='production'),!serviceView&&order.neededBy&&(grouped||!late)?`needed ${shortDate(order.neededBy)}`:"",late>0?`${late} ${late===1?"day":"days"} late`:""].filter(Boolean).join(" · ")}
          value={group.title==="Ready to invoice"?"Invoice":undefined}
          href={`/sales/orders/fulfilment?id=${order.id}&entity=${entity}`} />
      );})}</div>:null)}
      {loading?<p role="status">Loading Sales Orders…</p>:!error&&!(serviceView?services:orders).length?<p className="sales-v2-orders-empty">{serviceView?(next!==null?"No customer alterations on this page. Continue to older orders.":query||activeFilters?"No matching customer alterations.":"No open customer alterations."):query||activeFilters?"No matching Sales Orders.":"No open Sales Orders."}</p>:null}
      {next!==null?<Button disabled={loading} onClick={()=>setOffset(next)}>Load more orders</Button>:null}
      {serviceView && !loading && !error && <div className="sales-v2-order-secondary"><Link href={active ? `/sales/orders?fromVisit=${active}` : "/sales/orders"}>All Sales Orders　›</Link></div>}
    </div>
    <footer className="sales-v2-orders-footer"><Link className="tf-button tf-primary" href={serviceView?"/sales/services?new=1":"/sales/orders?new=1"}>{serviceView?"New alteration service":"New Sales Order"}</Link></footer>
    {sheet?<OrderListOptions key={sheet} mode={sheet} applied={filters} close={()=>setSheet(null)} apply={reset} relatedSales={serviceView ? undefined : relatedSales}/>:null}
    {scan?<Scanner open title="Scan Sales Order reference" manualPlaceholder="Type the order reference" onClose={()=>setScan(false)} onScanValue={async value=>{setQuery(value.trim().slice(0,100));setOffset(0);setOrders([]);setScan(false);return true;}}/>:null}
  </section>;
}
function OrderListOptions({mode,applied,close,apply,relatedSales}:{relatedSales?:ReactNode;mode:"filter"|"sort";applied:OrderWorkFilters;close:()=>void;apply:(f:OrderWorkFilters)=>void}) {
  const [draft,setDraft]=useState(()=>structuredClone(applied)),[dates,setDates]=useState(false),sort=mode==="sort";
  function toggle(key:"work"|"statuses",value:string){setDraft(old=>({...old,[key]:old[key].includes(value)?old[key].filter(v=>v!==value):[...old[key],value]}));}
  const dateInvalid=Boolean(draft.from&&draft.to&&draft.from>draft.to);
  return <div className={`sales-v2-order-options sales-v2-order-${mode}`} data-figma-node={sort?"2448:6999":"2446:6874"}>
    <Sheet title={sort?"Sort Sales Orders":"Filter Sales Orders"} onClose={close} initialFocus="container" headerAction={<span aria-hidden="true"/>}>
      <p className="sales-v2-options-subtitle">{sort?"Choose how open orders are ordered":"Select one or more filters"}</p>
      {sort?<div className="sales-v2-order-sort-options">{orderSortOptions.map(([key,label])=><button type="button" key={key} aria-pressed={draft.sort===key} onClick={()=>setDraft({...draft,sort:key})}><span>{label}</span><span aria-hidden="true">{draft.sort===key?"●":"○"}</span></button>)}</div>:<>
        <fieldset className="sales-v2-order-work"><legend>Work required</legend><div>{workOptions.map(([key,label])=><button type="button" key={key} aria-pressed={draft.work.includes(key)} onClick={()=>toggle("work",key)}><span>{label}</span></button>)}</div></fieldset>
        <fieldset className="sales-v2-order-status"><legend>Order status</legend><div>{[["open","Open"],["partial","Partially fulfilled"]].map(([key,label])=><button type="button" key={key} aria-pressed={draft.statuses.includes(key)} onClick={()=>toggle("statuses",key)}><span>{label}</span></button>)}</div></fieldset>
        <label className="sales-v2-order-customer">Customer<span><img src="/approved/icons/sales-order-customer-search.svg" width="17" height="17" alt=""/><input aria-label="Search customer" placeholder="Search customer" maxLength={100} value={draft.customer} onChange={event=>setDraft({...draft,customer:event.target.value})}/></span></label>
        <div className="sales-v2-order-date"><span>Date range</span><button type="button" aria-expanded={dates} onClick={()=>setDates(!dates)}><span>{draft.from||draft.to?`${draft.from||"Start"} – ${draft.to||"End"}`:"Any date"}</span><small>Choose ›</small></button>{dates?<div className="sales-v2-order-dates"><label>From<input type="date" aria-label="Order date from" value={draft.from} onChange={e=>setDraft({...draft,from:e.target.value})}/></label><label>To<input type="date" aria-label="Order date to" value={draft.to} onChange={e=>setDraft({...draft,to:e.target.value})}/></label></div>:null}</div>
        {dateInvalid?<p role="alert">Choose an end date on or after the start date.</p>:null}
      </>}
      {!sort && relatedSales}
      <footer className="sales-v2-order-options-footer">{!sort?<Button variant="navigation" className="tf-native-outline" onClick={()=>{setDraft({...structuredClone(emptyOrderWorkFilters),statuses:[],sort:applied.sort});setDates(false);}}>Clear all</Button>:null}<Button variant="primary" disabled={dateInvalid} onClick={()=>apply(draft)}>{sort?"Apply sort":"Show matching orders"}</Button></footer>
    </Sheet>
  </div>;
}

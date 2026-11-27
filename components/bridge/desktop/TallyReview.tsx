import {ShopImport} from "../ShopImport";
import { useEffect, useState } from "react";
import type { DesktopAdapter } from "./adapter";
import type { SourceRecord } from "@/lib/bridge/identity-review";
import type { ReceiptEvidence } from "@/lib/bridge/receipt-review";
type State = {
  identity:{rows:SourceRecord[];pending:number;baseline:{id:string}|null};
  receipts:ReceiptEvidence[];automation:{enabled:boolean;company_entity_id:string}|null;
  branches:{id:string;name:string}[];
  outbox:{id:string;visit_id:string;status:string;error:string|null}[];
  jobs:{id:string;title:string;status:string;operation:string;error_code:string|null;error_message:string|null}[];
  mappings:{kind:string;local_key:string;remote_value:string}[];
};
type Sale = {id:string;revision:number;customer:string;date:string;total:number;paid:number};
export function TallyReview({adapter,id,showShop=true}:{adapter:DesktopAdapter;id:string;showShop?:boolean}) {
  const [state,setState] = useState<State|null>(null), [error,setError] = useState(""), [busy,setBusy] = useState(false);
  const [record,setRecord] = useState<SourceRecord|null>(null), [query,setQuery] = useState(""), [choices,setChoices] = useState<{id:string;name:string}[]>([]);
  const [decision,setDecision] = useState<"linked"|"excluded">("linked"), [note,setNote] = useState("");
  const [receipt,setReceipt] = useState<ReceiptEvidence|null>(null), [sales,setSales] = useState<Sale[]>([]), [visitId,setVisitId] = useState(""),[mode,setMode] = useState("Cash");
  const invoke = (operation:string,payload:Record<string,unknown>={}) => {
    if(!adapter.tallyReview) return Promise.reject(Error("Review requires the updated installed desktop app."));
    return adapter.tallyReview(id,operation,JSON.stringify(payload));
  };
  async function run(operation:string,payload:Record<string,unknown>={}) {
    if(busy)return;
    setBusy(true);setError("");
    try {
      await invoke(operation,payload);
      if(operation === "identity" && payload.action === "review") {setRecord(null);setChoices([]);setNote("");}
      setState(await invoke("read") as State);
    }
    catch(e) {setError(e instanceof Error?e.message:"Review failed");}
    finally {setBusy(false);}
  }
  useEffect(()=>{let live=true;void adapter.tallyReview?.(id,"read","{}").then(s=>{if(live)setState(s as State)}).catch(e=>{if(live)setError(e.message)});return()=>{live=false}},[adapter,id]);
  async function search() {
    setError("");try {setChoices(await invoke("search",{kind:record?.kind,query}) as typeof choices);}catch(e){setError(String(e));}
  }
  async function selectReceipt(r:ReceiptEvidence) {
    setReceipt(r);setVisitId("");setError("");
    try {setSales(await invoke("saleSearch") as Sale[]);}catch(e){setError(String(e));}
  }
  const confirm = (text:string,operation:string,payload:Record<string,unknown>) => {if(window.confirm(text))void run(operation,{...payload,confirm:true});};
  function startReview(r:SourceRecord,next:"linked"|"excluded") {
    setRecord(r);setDecision(next);setChoices([]);setQuery(r.evidence.name);setNote("");setError("");
  }
  function saveIdentity(choice?:{id:string;name:string}) {
    if(!record || note.trim().length<3 || (decision==="linked" && !choice))return;
    const message=decision==="linked" ? `Link ${record.evidence.name} to ${choice!.name}? This identity cannot be reassigned.` : `Exclude ${record.evidence.name} from the baseline?`;
    confirm(message,"identity",{action:"review",recordId:record.id,decision,canonicalId:decision==="linked"?choice!.id:null,note:note.trim()});
  }
  return <section className="bd-review" aria-label="Tally reconciliation">
    {showShop && <ShopImport id={id} adapter={adapter}/>}
    <h3>Sync & reconciliation</h3>
    {error && <p role="alert">{error}</p>}
    <p>Automation exports newly confirmed sales and newly posted purchases. Payments need a reviewed bill/customer/payment-ledger link. Receipts, supplier payments and returns use the same queue. Historical transactions are not backfilled.</p>
    <div className="bd-actions">
      <button className="br-btn" disabled={busy} onClick={()=>void run("read")}>Refresh review</button>
      <button className="br-btn" disabled={busy} onClick={()=>void run("masters")}>Read Tally masters</button>
      <button className="br-btn" disabled={busy} onClick={()=>void run("receipts")}>Read receipts</button>
    </div>
    {state && <>
      <p>{state.identity.pending} master identities pending · baseline {state.identity.baseline?"approved":"not approved"} · automatic sync {state.automation?.enabled?"enabled":"disabled"}</p>
      <button className="br-btn" disabled={busy || state.identity.pending>0} onClick={()=>confirm("Approve the reviewed master baseline? This does not enable financial writes.","identity",{action:"approve_baseline"})}>Approve identity baseline</button>
      <button className="br-btn" disabled={busy || (!state.automation?.enabled && !state.identity.baseline)} onClick={()=>confirm("Change automatic sync for this computer’s paired store?", "automation", {enabled:!state.automation?.enabled})}>{state.automation?.enabled?"Pause automatic sync":"Enable automatic sync"}</button>
      <details><summary>Master identities</summary>
        {state.identity.rows.map(r=><div key={r.id}><span>{r.kind}: {r.evidence.name} · {r.decision} </span>{r.decision==="pending" && <>
          <button className="br-btn" disabled={busy} onClick={()=>startReview(r,"linked")}>Match existing record</button>
          <button className="br-btn" disabled={busy} onClick={()=>startReview(r,"excluded")}>Exclude</button>
        </>}</div>)}
        {record && <div>
          <p>{decision==="linked"?"Match":"Exclude"} {record.evidence.name}{decision==="linked"?` to an existing Threadflo ${record.kind}`:" from this baseline"}:</p>
          <p>Source GUID {record.source_id} · version {record.source_version}</p>
          <label>Verification or exclusion reason<textarea aria-label="Verification or exclusion reason" value={note} maxLength={1000} disabled={busy} onChange={e=>setNote(e.target.value)}/></label>
          <p>Enter at least 3 characters explaining how you verified the match or why it is excluded.</p>
          {decision==="linked" ? <>
            <input aria-label="Find canonical record" value={query} disabled={busy} onChange={e=>setQuery(e.target.value)}/><button className="br-btn" disabled={busy} onClick={()=>void search()}>Search</button>
            {choices.map(c=><button key={c.id} className="br-btn" disabled={busy || note.trim().length<3} onClick={()=>saveIdentity(c)}>{c.name}</button>)}
          </> : <button className="br-btn" disabled={busy || note.trim().length<3} onClick={()=>saveIdentity()}>Confirm exclusion</button>}
          <button className="br-btn" disabled={busy} onClick={()=>{setRecord(null);setChoices([]);setNote("")}}>Cancel review</button>
        </div>}
      </details>
      <details><summary>Accounting ledger mappings</summary>
        <p>Use the exact existing Tally ledger names. Bridge never creates these ledgers.</p>
        <form onSubmit={e=>{e.preventDefault();const data=new FormData(e.currentTarget);void run("mappings",{mappings:Array.from(data.entries()).map(([name,value])=>{const [kind,localKey]=name.split(":");return {kind,localKey,remoteValue:String(value)}})});}}>
          {[["payment_ledger","Cash","Cash payment ledger"],["payment_ledger","UPI","UPI payment ledger"],["payment_ledger","Card","Card payment ledger"],["payment_ledger","Bank transfer","Bank transfer ledger"],["sales_ledger","default","Sales ledger"],["purchase_ledger","default","Purchase ledger"],["gst_ledger","output_cgst","Output CGST"],["gst_ledger","output_sgst","Output SGST"],["gst_ledger","output_igst","Output IGST"],["gst_ledger","input_cgst","Input CGST"],["gst_ledger","input_sgst","Input SGST"],["gst_ledger","input_igst","Input IGST"],["gst_ledger","round_off","Round off"]].map(([kind,key,label])=><label key={`${kind}:${key}`}>{label}<input name={`${kind}:${key}`} maxLength={160} defaultValue={state.mappings?.find(m=>m.kind===kind&&m.local_key===key)?.remote_value||""}/></label>)}
          <button className="br-btn" disabled={busy} type="submit">Save exact ledger mappings</button>
        </form>
      </details>
      <details><summary>Receipts & conflicts ({state.receipts.filter(r=>r.status!=="applied").length})</summary>
        {state.receipts.map(r=><div key={r.id}><p>{r.evidence.party} · bill {r.evidence.billReference} · ₹{r.evidence.amount} · {r.status} · {r.evidence.paymentLedger||"ambiguous payment ledger"}{r.auto_review_reason?` · ${r.auto_review_reason}`:""}</p>{r.status==="pending"&&<button className="br-btn" onClick={()=>void selectReceipt(r)}>Review allocation</button>}</div>)}
        {receipt && <div><p>Verify the exact bill, customer, date, branch and amount. Never choose by amount alone.</p>
          <select aria-label="Canonical sale" value={visitId} onChange={e=>setVisitId(e.target.value)}><option value="">Choose exact sale</option>{sales.map(s=><option key={s.id} value={s.id}>{s.id} · {s.customer} · {s.date} · ₹{s.total} / paid ₹{s.paid}</option>)}</select>
          <select aria-label="Verified payment mode" value={mode} onChange={e=>setMode(e.target.value)}>{["Cash","UPI","Card","Bank transfer"].map(m=><option key={m}>{m}</option>)}</select>
          <button className="br-btn" disabled={busy||!visitId||!receipt.evidence.paymentLedger} onClick={()=>confirm("Approve this reusable bill/customer/payment-ledger mapping for future automatic receipts?", "linkReceipt",{evidenceId:receipt.id,visitId,mode})}>Approve reusable link</button>
          <button className="br-btn" disabled={busy||!visitId} onClick={()=>confirm("Apply this exact receipt to the selected sale now?", "applyReceipt",{evidenceId:receipt.id,visitId,revision:sales.find(s=>s.id===visitId)?.revision,mode})}>Apply verified receipt</button>
        </div>}
      </details>
      <details><summary>Export queue & failures</summary>{state.outbox.map(o=><p key={o.id}>{o.visit_id} · {o.status} {o.error}</p>)}{state.jobs.map(j=><div key={j.id}><p>{j.title} · {j.error_message||"Paused / needs reconciliation"}</p>
        {["timeout","interrupted","http_error","response_incomplete","response_too_large","reconciliation_not_found","reconciliation_lookup_unverified"].includes(j.error_code||"") && ["create_sale","create_purchase","create_return","create_settlement"].includes(j.operation) && <button className="br-btn" disabled={busy} onClick={()=>confirm("Read Tally by this write's stable Threadflo identity? This check will not resend the voucher.","syncJob",{jobId:j.id,action:"reconcile"})}>Reconcile in Tally</button>}
        {j.error_code==="reconciliation_not_found" && <button className="br-btn" disabled={busy} onClick={()=>confirm("The read-back found no matching Tally voucher. Explicitly retry this financial write?","syncJob",{jobId:j.id,action:"retry"})}>Retry verified-missing write</button>}
        {j.error_code==="reconciliation_conflict" && <strong> Stop: multiple or conflicting matches require review.</strong>}
      </div>)}<button className="br-btn" disabled={busy} onClick={()=>confirm("Recheck blocked exports after correcting mappings? This will not resend completed or uncertain ERP jobs.","retryBlocked",{})}>Recheck blocked exports</button></details>
    </>}
  </section>;
}


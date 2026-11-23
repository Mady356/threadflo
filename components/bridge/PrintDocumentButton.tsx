"use client";
import { useRef, useState } from "react";
export function PrintDocumentButton({ source, id, entity,receiptId,className='tf-button',label='Print with Bridge' }: {source:"sale"|"production_job"|"purchase"|"sales_receipt";id:string;entity?:string;receiptId?:string;className?:string;label?:string}) {
  const [busy,setBusy] = useState(false), [message,setMessage] = useState("");
  const key = useRef<string|null>(null);
  async function print() {
    if (busy) return;
    if (!key.current) key.current = crypto.randomUUID();
    setBusy(true);setMessage("");
    try {
      const r = await fetch("/api/bridge/documents",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({source,id,entity,receiptId,requestId:key.current})});
      const result = await r.json();
      if (!r.ok) throw Error(result.error || "Print request failed");
      setMessage("Queued in Bridge. Check the queue before requesting another copy.");
    } catch(e) { setMessage(e instanceof Error?e.message:"Print request failed"); }
    finally {setBusy(false);}
  }
  return <span><button type="button" className={className} disabled={busy} onClick={()=>void print()}>{busy?"Queueing…":label}</button>{message && <small role="status">{message}</small>}</span>;
}

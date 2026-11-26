"use client";

import { useCallback, useEffect, useState } from "react";
import type { IndependentReviewProvenance } from "@/lib/vision/independent-review";

// Human-facing history is an exposed read. The SQL wrapper records that fact before returning any judgment.
export function MotifReviewProvenance({ entityId,referenceId }: { entityId:string;referenceId:string }) {
 const [status,setStatus]=useState<IndependentReviewProvenance|null>(null);
 const [message,setMessage]=useState("");const [selected,setSelected]=useState("");const [reason,setReason]=useState("");const [saving,setSaving]=useState(false);const [key,setKey]=useState("");
 const load=useCallback(async()=>{
  try{
   const response=await fetch(`/api/vision/motif-identities/reviews?entity=${encodeURIComponent(entityId)}&reference=${encodeURIComponent(referenceId)}`);
   const data=await response.json();if(!response.ok){setMessage(data.error||"Review provenance could not be read.");return;}setStatus(data);
  }catch{setMessage("Review provenance could not be read. Reload and try again.");}
 },[entityId,referenceId]);
 useEffect(()=>{void load();},[load]);
 async function adjudicate(){
  if(!status)return;setSaving(true);
  try{
   const requestKey=key||crypto.randomUUID();setKey(requestKey);
   const response=await fetch("/api/vision/motif-identities/reviews",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action:"adjudicate",entityId,referenceId,selectedDecisionId:selected,decisionIds:status.decisionIds,rationale:reason,idempotencyKey:requestKey})});
   const data=await response.json();if(!response.ok){setMessage(data.error||"The disagreement could not be adjudicated.");if(response.status===409)await load();return;}
   setMessage("Adjudication recorded. Identity associations still require the existing human approval workflow.");setKey("");await load();
  }catch{setMessage("The disagreement could not be adjudicated. Check the connection and retry.");}finally{setSaving(false);}
 }
 return <section aria-labelledby="motif-independent-provenance">
  <h3 id="motif-independent-provenance">Independent review evidence</h3>
  <p className="gpc-note">Opening this history exposes prior judgments. A different reviewer should use the separate blinded review screen before consulting labels or suggestions.</p>
  {message?<p role="status" className="gpc-note">{message}</p>:null}
  {status?<>
   <p>Label eligibility: {status.eligible?"eligible independent evidence":"unavailable"}{status.reason?`. ${status.reason.replaceAll("_"," ")}.`:"."}</p>
   {status.disagreement?<p className="gpc-note" role="alert">Reviewer disagreement{status.adjudicationId?"; explicitly adjudicated.":" requires a different authorized human adjudicator."}</p>:null}
   {!status.decisions.length?<p>No independent review decision has been recorded. Historical independence remains unrecorded.</p>:<ul>{status.decisions.map(decision=><li key={decision.id}>
    <p>{decision.human_description}</p><p className="gpc-note">{decision.decision.replaceAll("_"," ")}; {decision.label_independence}. Reviewer {decision.reviewer_id}, {new Date(decision.created_at).toLocaleString()}. Model suggestions visible: {decision.model_suggestions_visible?"yes":"no"}. Prior label visible: {decision.prior_label_visible?"yes":"no"}.</p>
    {status.disagreement&&decision.label_independence==="independent"&&["identity","novel"].includes(decision.decision)?<label><input type="radio" name="adjudicated-decision" checked={selected===decision.id} disabled={saving} onChange={()=>{setSelected(decision.id);setKey("");}}/>Select this judgment for explicit adjudication</label>:null}
   </li>)}</ul>}
   {status.disagreement?<form onSubmit={event=>{event.preventDefault();void adjudicate();}}><label>Adjudication rationale <textarea value={reason} onChange={event=>{setReason(event.target.value);setKey("");}} required maxLength={500} disabled={saving}/></label><button type="submit" disabled={!selected||!reason.trim()||saving}>{saving?"Saving":"Record human adjudication"}</button></form>:null}
  </>:<p className="gpc-note">Loading recorded judgments.</p>}
 </section>;
}

"use client";

import { useState, type FormEvent } from "react";
import { CHECKS, feedbackTypes, researchTypes, type Check, type Concept } from "@/lib/intelligence/creative/director";
import type { ResearchRow } from "@/lib/intelligence/creative/director";

export type AdvertisingState = {
  brand:ResearchRow|null;
  strategies:{id:string;snapshot:{objective:string;planner:string;unknowns:string[];sources:ResearchRow[];concepts:Concept[]}}[];
};
const checkLabels:Record<Check,string> = {
  productFidelity:"The silhouette, brim, colour, seams and visible mark match across both outputs",
  claimAccuracy:"All copy is accurate and approved",
  brandCompliance:"Logo, colours, and text match the selected brand",
  creativeQuality:"The finished creative meets the objective",
  readability:"Text is readable throughout",
  technical:"Technical validation",
  permissions:"The sources and intended placement are authorised",
};
const shortDate = () => new Date().toISOString().slice(0,10);

export function AdvertisingProject({ advertising, busy, onAction }: {advertising:AdvertisingState;busy:boolean;onAction:(action:string,payload:Record<string,unknown>)=>void}) {
  const strategy=advertising.strategies[0];
  const brand=advertising.brand?.payload as {colours?:{background:string;ink:string;accent:string};font?:string;tone?:string;position?:string;restrictions?:string;preferences?:string;examples?:string}|undefined;
  function submit(action:string,event:FormEvent<HTMLFormElement>,extra:Record<string,unknown>={}) {
    event.preventDefault();
    onAction(action,{...Object.fromEntries(new FormData(event.currentTarget)),...extra});
  }
  return <section>
    <h2>Advertising strategy</h2>
    <form className="in-creative-form" onSubmit={event=>submit("research",event)}>
      <label>Business objective<textarea name="objective" maxLength={300} required placeholder="Introduce this cap to people seeing it for the first time" /></label>
      <button disabled={busy} type="submit">Develop concepts</button>
    </form>
    {strategy && <>
      <p>Keyless fixture strategy. Audience hypotheses need validation.</p>
      <details><summary>Evidence and open questions</summary>
        <ul>{strategy.snapshot.unknowns.map(item=><li key={item}>{item}</li>)}</ul>
        {strategy.snapshot.sources.map(row=><p key={row.id}>{String(row.payload.summary)} · {String(row.payload.authority)} · {String(row.payload.source)} · {String(row.payload.observedAt)}</p>)}
      </details>
      {strategy.snapshot.concepts.map(concept=><article key={concept.id}>
        <h3>{concept.name}</h3><p>{concept.audience} · hypothesis</p><p>{concept.visual}</p>
        <p>{concept.headline} · {concept.caption}</p>
        <p>{concept.method==="compose" ? "Original asset composition" : concept.method==="background" ? "Simulated background with original product photography" : "Original photography plus a simulated supporting clip"} · Estimated provider cost 0 (fixture)</p>
        <details><summary>Production plan</summary>
          <p>{concept.rationale}</p><ul>{concept.scenes.map(scene=><li key={scene}>{scene}</li>)}</ul>
          {concept.evidence.length>0 && <p>Sources {concept.evidence.map(id=>String(strategy.snapshot.sources.find(row=>row.id===id)?.payload.source??id)).join(", ")}</p>}
        </details>
        <form onSubmit={event=>submit("selectConcept",event,{strategy:strategy.id,concept:concept.id})}>
          <label>Caption<select name="caption">{(concept.copyChoices??[concept.caption]).map(copy=><option key={copy}>{copy}</option>)}</select></label>
          <button type="submit" disabled={busy}>Select {concept.name}</button>
        </form>
      </article>)}
    </>}
    <details><summary>Brand, research, and feedback</summary>
      <form className="in-creative-form" key={advertising.brand?.id} onSubmit={event=>submit("brand",event,{reviewed:true})}>
        <h3>Reviewed brand settings</h3>
        <div className="in-creative-grid">
          <label>Background<input name="background" type="color" defaultValue={brand?.colours?.background??"#f6efdf"} /></label>
          <label>Text colour<input name="ink" type="color" defaultValue={brand?.colours?.ink??"#18291e"} /></label>
        </div>
        <label>Accent colour<input name="accent" type="color" defaultValue={brand?.colours?.accent??"#dedac6"} /></label>
        <label>Typeface<select name="font" defaultValue={brand?.font??"sans-serif"}><option>sans-serif</option><option>serif</option><option>monospace</option></select></label>
        <label>Tone<input name="tone" maxLength={150} defaultValue={brand?.tone} /></label>
        <label>Positioning<input name="position" maxLength={200} defaultValue={brand?.position} /></label>
        <label>Restrictions<input name="restrictions" maxLength={500} defaultValue={brand?.restrictions} /></label>
        <label>Preferences<input name="preferences" maxLength={250} defaultValue={brand?.preferences} /></label>
        <label>Approved examples<input name="examples" maxLength={500} defaultValue={brand?.examples} /></label>
        <label className="in-creative-check"><input type="checkbox" required /> I reviewed these settings and the uploaded mark.</label>
        <button disabled={busy}>Save brand version</button>
      </form>
      <form className="in-creative-form" onSubmit={event=>submit("observation",event,{reviewed:true})}>
        <h3>Reviewed source</h3>
        <label>Source type<select name="kind">{researchTypes.map(kind=><option key={kind}>{kind}</option>)}</select></label>
        <label>Evidence type<select name="authority"><option value="observed">Observed</option><option value="merchant_statement">Merchant statement</option><option value="hypothesis">Hypothesis</option></select></label>
        <label>Observed on<input name="observedAt" type="date" required defaultValue={shortDate()} /></label>
        <label>Source reference<input name="source" maxLength={160} required /></label>
        <label>Reviewed summary<textarea name="summary" maxLength={500} required /></label>
        <label className="in-creative-check"><input type="checkbox" required /> I reviewed this summary and cleared it for this project.</label>
        <button disabled={busy}>Save source</button>
      </form>
      <form className="in-creative-form" onSubmit={event=>submit("feedback",event,{reviewed:true})}>
        <h3>Reviewed feedback</h3>
        <label>Feedback type<select name="type">{feedbackTypes.filter(type=>type!=="approve_output"&&type!=="accept_concept").map(type=>
          <option key={type} value={type}>{type.replaceAll("_"," ")}</option>)}</select></label>
        <label>Direction<select name="concept"><option value="">General</option>{(strategy?.snapshot.concepts??[]).map(concept=><option key={concept.id} value={concept.id}>{concept.name}</option>)}</select></label>
        <label>Reason<input name="note" maxLength={500} required /></label>
        <button disabled={busy}>Save feedback</button>
      </form>
    </details>
  </section>;
}

export function FinishedCreativeReview({busy,onDecision,failures}: {busy:boolean;onDecision:(decision:string,checks:Record<string,boolean>,note:string)=>void;failures:string[]}) {
  const [checks,setChecks]=useState<Record<string,boolean>>({});
  const [note,setNote]=useState("");
  function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const button=(event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement|null;
    if (button?.value) onDecision(button.value,checks,note);
  }
  return <form className="in-creative-form" onSubmit={submit}>
    <h3>Review the finished image and video</h3>
    {failures.length>0 && <ul>{failures.map(failure=><li key={failure}>{failure}</li>)}</ul>}
    {CHECKS.filter(check=>check!=="technical").map(check=><label className="in-creative-check" key={check}><input type="checkbox" checked={!!checks[check]} onChange={event=>setChecks(previous=>({...previous,[check]:event.target.checked}))} />{checkLabels[check]}</label>)}
    <label>Review note<input maxLength={500} value={note} onChange={event=>setNote(event.target.value)} /></label>
    <div className="in-actions"><button value="approved" disabled={busy || failures.length>0 || CHECKS.some(check=>check!=="technical"&&!checks[check])}>Approve finished exports</button>
      <button value="rejected" disabled={busy || !note.trim()}>Reject finished exports</button></div>
  </form>;
}

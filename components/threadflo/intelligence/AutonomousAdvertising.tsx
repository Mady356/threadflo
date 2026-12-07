"use client";

import { useState } from "react";
import type { Concept, Source, Synthesis } from "@/lib/intelligence/creative/autonomous-plan";

export type AdRun = {id:string;kind:"research"|"production";status:string;error?:string|null;revision:number|null;
  input:{concept?:Concept;objective:string};result?:{synthesis?:Synthesis;sources?:Source[];reviewedLearning?:string[];visual?:{decision:string;flags:{frame:number;feature:string}[]}}};
const active=(run:AdRun)=>["queued","running","waiting"].includes(run.status);

export function AutonomousAdvertising({runs,busy,onAction}:{runs:AdRun[];busy:boolean;onAction:(action:string,payload:Record<string,unknown>)=>void}) {
  const [selected,setSelected]=useState("");
  const research=runs.find(run=>run.kind==="research"&&run.status==="completed");
  const production=runs.find(run=>run.kind==="production"&&run.status==="completed");
  const pending=runs.find(active);
  const chosen=research?.result?.synthesis?.concepts.find(concept=>concept.id===selected);
  return <section>
    <h2>Advertising research</h2>
    <form className="in-creative-form" onSubmit={event=>{
      event.preventDefault();
      setSelected("");
      onAction("researchAd",Object.fromEntries(new FormData(event.currentTarget)));
    }}>
      <label>Advertising objective<input name="objective" required maxLength={300} /></label>
      <label>Constraints (optional)<input name="constraints" maxLength={350} /></label>
      <button className="in-primary" disabled={busy||Boolean(pending)}>Research and propose concepts</button>
    </form>
    {pending && <p role="status">{pending.kind==="research"?"Research":"Production"} {pending.status} <button disabled={busy}
      onClick={()=>onAction("cancelAdRun",{run:pending.id})}>Cancel run</button></p>}
    {runs[0]?.error && <p role="alert">{runs[0].error}</p>}
    {research?.result?.synthesis && <div>
      <h3>Creative concepts</h3>
      <p>{research.result.synthesis.interpretation}</p>
      <p>{research.result.synthesis.recommendation}</p>
      <details><summary>Research evidence and open questions</summary>
        {research.result.sources?.map(source=><p key={source.id}><strong>{source.identity}</strong> {source.summary} {source.limitation}</p>)}
        {research.result.synthesis.unknowns.map(value=><p key={value}>{value}</p>)}
        {!!research.result.reviewedLearning?.length && <p>{research.result.reviewedLearning.length} earlier reviews informed this run.</p>}
      </details>
      {research.result.synthesis.concepts.map(concept=><article key={concept.id}>
        <h4>{concept.name}{concept.id===research.result?.synthesis?.recommended?" · Recommended":""}</h4>
        <p>{concept.thesis}</p>
        <p>{concept.headline} · {concept.caption}</p>
        <details><summary>Scenes, evidence and cost</summary>
          <ol>{concept.scenes.map((scene,index)=><li key={index}>{scene.description} {scene.method.replaceAll("_"," ")}.{scene.prompt && <small> {scene.prompt}</small>}</li>)}</ol>
          <p>{concept.comparison.fidelity}.</p>
          <p>{concept.comparison.requirements.length} simulated media operations · {concept.scenes.length} visual evaluations · 0 provider charge in this workspace.</p>
          <p>{concept.experiment}</p>
        </details>
        <button type="button" disabled={busy||Boolean(pending)} onClick={()=>setSelected(concept.id)}>Choose {concept.name}</button>
      </article>)}
      {chosen && <form key={chosen.id} className="in-creative-form" onSubmit={event=>{
        event.preventDefault();
        onAction("selectAdConcept",{run:research.id,concept:chosen.id,headline:chosen.headline,caption:chosen.caption,reviewed:true,
          reason:new FormData(event.currentTarget).get("reason")});
      }}>
        <label>Selection note (optional)<input name="reason" maxLength={350} /></label>
        <label className="in-creative-check"><input type="checkbox" required /> I approve the exact headline and caption for this concept.</label>
        <button disabled={busy||Boolean(pending)}>Produce PNG and MP4</button>
      </form>}
    </div>}
    {production?.result?.visual && <details><summary>Scene evaluation and revisions</summary>
      <p>{production.result.visual.decision==="reject"?"Product differences require revision.":production.result.visual.decision==="abstain"?"Some features need a closer manual check.":"Review the samples and the complete video."}</p>
      {production.result.visual.flags.map(flag=><p key={flag.frame+":"+flag.feature}>Scene {flag.frame+1} · {flag.feature}</p>)}
      <form className="in-creative-form" onSubmit={event=>{
        event.preventDefault();
        onAction("regenerateAdScene",{run:production.id,...Object.fromEntries(new FormData(event.currentTarget))});
      }}>
        <label>Scene to replace<select name="scene">{production.input.concept?.scenes.map((scene,index)=><option key={index} value={index}>Scene {index+1} · {scene.method.replaceAll("_"," ")}</option>)}</select></label>
        <label>Replacement<select name="method"><option value="photo_motion">Animate approved photo</option><option value="photo">Approved photo composition</option></select></label>
        <label>Revision reason<input name="reason" maxLength={350} required /></label>
        <button disabled={busy||Boolean(pending)}>Replace selected scene</button>
      </form>
    </details>}
  </section>;
}

"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { ProductEvidence } from "@/lib/intelligence/product-evidence";
import type { Recipe } from "@/lib/intelligence/creative/recipe";
import { pilotAmount, type PilotEstimateView } from "./PilotEstimate";
import { AutonomousAdvertising, type AdRun } from "./AutonomousAdvertising";
import { AdvertisingProject, FinishedCreativeReview, type AdvertisingState } from "./AdvertisingProject";
import "./intelligence.css";
import "./creative.css";

type Task = { id: string; revision: number; kind: "candidate" | "export"; status: string; recipe: Recipe; review: string | null; review_note: string | null; error: string | null };
type Details = { project: { id: string; evidence: ProductEvidence; fixture:boolean }; tasks: Task[]; artifacts: { id: string; kind: string; task: string | null; sha256: string }[];
  autonomous?:{runs:AdRun[];estimates?:PilotEstimateView[];totals?:{currency:string;reported:number;rejected:number;unresolved:number;approved:number}[]}; advertising:AdvertisingState; finishedReviews:{task:string;decision:string}[]; evaluations:{task:string;results:{hardFailures:string[]}}[];
  mediaJobs:{task:string;status:string}[]; charges:{currency:string;allowance_version:string;reserved:string;reported:string;unresolved:string;accepted:string;rejected:string}[] };

export default function CreativeProject({ branch, product, profile, initial }: { branch: string; product: string; profile?: string; initial?: string }) {
  const [id,setId] = useState(initial ?? "");
  const [detail,setDetail] = useState<Details>();
  const [evidence,setEvidence] = useState<ProductEvidence>();
  const [projects,setProjects] = useState<{id:string;created_at:string}[]>([]);
  const [initialObjective,setInitialObjective] = useState("");
  const [pilotIntake,setPilotIntake] = useState(false);
  const [pilotDraft,setPilotDraft] = useState(false);
  const [savedLogo,setSavedLogo] = useState(false);
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const requestId = useRef<string>(undefined);
  const read = useCallback(async (query: Record<string,string>, init?: RequestInit) => {
    const response = await fetch(`/api/intelligence/creative?${new URLSearchParams({branch,...query})}`, { cache: "no-store", ...init });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Creative project unavailable.");
    return data;
  },[branch]);
  const pending = detail?.tasks.some(task => task.status === "queued" || task.status === "running") ||
    detail?.autonomous?.runs.some(run=>["queued","running","waiting"].includes(run.status)) || detail?.autonomous?.estimates?.some(estimate=>estimate.approved_at&&!estimate.run);
  useEffect(() => {
    let active = true;
    async function refresh() {
      try {
        if (id) {
          const result = await read({project:id});
          if (active) setDetail(result);
        } else if (product) {
          const result = await read({product,...(profile ? { profile } : {})});
          if (active) { setEvidence(result.evidence); setSavedLogo(Boolean(result.brand?.payload.logo)); setPilotIntake(Boolean(result.pilotIntake)); }
        } else if (branch) {
          const result = await read({});
          if (active) setProjects(result.projects);
        }
      } catch (cause) { if (active) setError((cause as Error).message); }
    }
    void refresh();
    const timer = id && pending ? setInterval(() => void refresh(),1600) : undefined;
    return () => { active = false; clearInterval(timer); };
  },[read,id,product,profile,branch,pending]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    form.set("id",requestId.current ??= crypto.randomUUID());
    form.set("branch",branch);
    form.set("product",product);
    if (profile) form.set("profile",profile);
    setBusy(true); setError("");
    try {
      const result = await read({}, {method:"POST",body:form});
      setId(result.id);
      history.replaceState(null,"",`/intelligence/creative?${new URLSearchParams({branch,project:result.id})}`);
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  }
  async function act(action: string, task: Task, extra: Record<string,unknown> = {}) {
    setBusy(true); setError("");
    try {
      const result = await read({}, {method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({action,branch,project:id,revision:task.revision,kind:task.kind,...extra})});
      setDetail(result);
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  }

  const current = detail?.tasks.filter(task => task.kind === "candidate").at(-1);
  const runs=detail?.autonomous?.runs??[];
  const pilot=detail?.project.fixture===false;
  const exportTask = detail?.tasks.filter(task=>task.kind==="export" && (task.recipe.production?.version===3 || task.revision===current?.revision)).at(-1);
  const finish = detail?.finishedReviews.find(review=>review.task===exportTask?.id);
  const evaluation = detail?.evaluations.find(result=>result.task===exportTask?.id);
  const outputs = detail?.artifacts.filter(asset=>asset.task===exportTask?.id&&(asset.kind==="image"||asset.kind==="video"))??[];
  const url = (artifact: string, download = false) => `/api/intelligence/creative?${new URLSearchParams({branch,project:id,artifact,...(download ? {download:"1"} : {})})}`;
  const snapshot = detail?.project.evidence ?? evidence;
  return <main className="in-workspace in-creative">
    <nav aria-label="Creative navigation"><Link href="/intelligence">Back to Intelligence</Link>{branch && (product || id) && <> · <Link href={`/intelligence/creative?${new URLSearchParams({branch})}`}>Recent projects</Link></>}</nav>
    <h1>Creative project</h1>
    <p className="in-muted">{pilot?"Isolated pilot workspace. Provider work requires a current estimate, spending approval and operator activation.":"Local fixture workspace. Image and video composition has no provider charge."}</p>
    {error && <div className="in-alert" role="alert">{error}</div>}
    {snapshot && <section>
      <h2>{snapshot.product.title}</h2>
      <details><summary>Product evidence</summary>
        {snapshot.profile && <p>Passport revision {snapshot.profile.revision} · {snapshot.profile.scope.scope}</p>}
        <ul>{snapshot.fields.filter(field => field.reviewed?.value && !field.conflictCount).slice(0,8).map(field =>
          <li key={field.reviewed!.id}>{field.attribute} · {field.reviewed!.value} · {field.target.component_id}{field.target.region_id ? ` / ${field.target.region_id}` : ""}</li>)}</ul>
        {snapshot.missing.map(item => <p key={item}>{item}</p>)}
        <Link href={`/more/products/${snapshot.product.id}`}>Open product passport</Link>
      </details>
    </section>}
    {!id && evidence && <form onSubmit={submit} className="in-creative-form">
      <h2>Plan and references</h2>
      <label>Advertising objective<input name="objective" maxLength={300} value={initialObjective} onChange={event=>setInitialObjective(event.target.value)} /></label>
      {pilotIntake && initialObjective.trim() && <label className="in-creative-check"><input name="pilot" type="checkbox" checked={pilotDraft} onChange={event=>setPilotDraft(event.target.checked)} /> Register an operator-controlled pilot draft</label>}
      {initialObjective.trim() ? <label>Constraints (optional)<input name="constraints" maxLength={350} /></label> : <>
        <label>Headline<input name="title" maxLength={48} /></label>
        <label>Caption<input name="caption" maxLength={72} /></label>
        <label>Intended use<input name="use" maxLength={100} placeholder="Product introduction" /></label>
      </>}
      <label>Product images<input name="photos" type="file" accept="image/png,image/jpeg,image/webp" required multiple /></label>
      <label>Logo<input name="logo" type="file" accept="image/png,image/jpeg,image/webp" /></label>
      {savedLogo && <label className="in-creative-check"><input type="checkbox" name="reuseLogo" defaultChecked /> Reuse the reviewed brand mark</label>}
      <label>Approved footage (optional MP4)<input name="clip" type="file" accept="video/mp4" /></label>
      <label>Approved audio (optional WAV)<input name="audio" type="file" accept="audio/wav,.wav" /></label>
      <div className="in-creative-grid">
        <label>Format<select name="preset" defaultValue="portrait"><option value="portrait">Portrait 720 × 900</option><option value="square">Square 720 × 720</option><option value="vertical">Vertical 720 × 1280</option></select></label>
        <label>Video seconds<input name="seconds" type="number" defaultValue={6} min={4} max={12} required /></label>
      </div>
      <details><summary>Brand and audience context</summary>
        <label>Brand instructions<textarea name="brand" maxLength={800} /></label>
        <label>Approved claims<textarea name="approvedClaims" maxLength={800} /></label>
        <label>Customer evidence or source reference<textarea name="customerEvidence" maxLength={600} /></label>
        <label>Audience hypothesis<textarea name="audienceHypothesis" maxLength={600} /></label>
        <label>Prior creative result or reference<textarea name="priorOutcome" maxLength={600} /></label>
      </details>
      <label className="in-creative-check"><input type="checkbox" name="approved" required /> {initialObjective.trim()?"I have approval to use these images and logo.":"I have approval to use these images, logo and exact copy."}</label>
      <button type="submit" className="in-primary" disabled={busy}>{initialObjective.trim()?(pilotDraft?"Register pilot draft":"Start advertising research"):"Create candidate"}</button>
    </form>}
    {!product && !id && <section><h2>Recent projects</h2>{projects.length ? <ul>{projects.map(project =>
      <li key={project.id}><Link href={`/intelligence/creative?${new URLSearchParams({branch,project:project.id})}`}>Project from {new Date(project.created_at).toLocaleString()}</Link></li>)}</ul> : <p>Open a product in Ask to start a creative project.</p>}</section>}
    {detail && current && <AutonomousAdvertising runs={runs} estimates={detail.autonomous?.estimates} pilot={pilot} initialObjective={pilot?initialObjective:""} busy={busy} onAction={(action,payload)=>void act(action,current,payload)} />}
    {detail && current && !pilot && !runs.length && <AdvertisingProject advertising={detail.advertising} busy={busy} onAction={(action,payload)=>void act(action,current,payload)} />}
    {current && <section>
      <h2>Revision {exportTask?.recipe.production?.version===3?exportTask.revision:current.revision}</h2>
      {!pilot && !runs.length && <>
      <p role="status">Candidate {current.status}{current.review && ` · ${current.review}`}{exportTask && ` · Export ${exportTask.status}`}</p>
      {detail?.mediaJobs.some(job=>job.task===current.id&&job.status==="waiting") && <p>Waiting for the simulated supporting clip.</p>}
      {current.error && <p>{current.error}</p>}{exportTask?.error && <p>{exportTask.error}</p>}
      {detail?.artifacts.filter(asset => asset.task === current.id && asset.kind==="candidate").map(asset =>
        // Authenticated, same-origin image. Browser sends its normal session for the source.
        // eslint-disable-next-line @next/next/no-img-element
        <img className="in-creative-preview" key={asset.id} src={url(asset.id)} alt="Candidate composition" />)}
      {current.status === "completed" && !current.review && <form onSubmit={event => {
        event.preventDefault();
        const decision = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
        void act(decision?.value === "reject" ? "reject" : "approve",current,{note:new FormData(event.currentTarget).get("note")});
      }} className="in-creative-form">
        <label>Review note<input name="note" maxLength={600} /></label>
        <div className="in-actions"><button value="approve" disabled={busy}>Approve candidate</button><button value="reject" disabled={busy}>Reject candidate</button></div>
      </form>}
      {current.review_note && <p>{current.review_note}</p>}
      {current.review === "approved" && !exportTask && <button className="in-primary" disabled={busy} onClick={() => void act("export",current)}>Render PNG and MP4</button>}
      {[current, ...(exportTask ? [exportTask] : [])].map(task =>
        ["queued","running","failed","cancelled"].includes(task.status) && <button key={task.id} disabled={busy} onClick={() =>
          void act(["queued","running"].includes(task.status) ? "cancel" : "retry",task)}>
          {["queued","running"].includes(task.status) ? "Cancel" : "Retry"} {task.kind}</button>)}
      {!current.recipe.production && (current.review || ["failed","cancelled"].includes(current.status)) && <form key={current.id} className="in-creative-form" onSubmit={event => {
        event.preventDefault(); void act("revise",current,Object.fromEntries(new FormData(event.currentTarget)));
      }}>
        <label>Revised headline<input name="title" maxLength={48} required defaultValue={current.recipe.title} /></label>
        <label>Revised caption<input name="caption" maxLength={72} defaultValue={current.recipe.caption} /></label>
        <button disabled={busy}>Create revision</button>
      </form>}
      </>}
      {exportTask?.recipe.production && outputs.length===2 && <>
        {outputs.map(asset=>asset.kind==="video"
          ? <video key={asset.id} className="in-creative-preview" controls preload="metadata" src={url(asset.id)} aria-label="Finished MP4 preview" />
          // eslint-disable-next-line @next/next/no-img-element
          : <img key={asset.id} className="in-creative-preview" src={url(asset.id)} alt="Finished PNG preview" />)}
        {finish ? <p>Finished outputs {finish.decision}</p> : <FinishedCreativeReview key={exportTask.id} busy={busy} failures={evaluation?.results.hardFailures??[]}
          onDecision={(decision,checks,note)=>void act("reviewFinished",exportTask,{task:exportTask.id,decision,checks,note,artifacts:outputs.map(({id,sha256})=>({id,sha256}))})} />}
      </>}
      <details><summary>Production costs</summary>{!pilot && <p>Keyless composition and simulated generation cost 0. Paid providers are unavailable in this workspace.</p>}
        {detail?.charges.map(charge=><p key={`${charge.currency}-${charge.allowance_version}`}>{charge.currency} minor units · {charge.reserved} reserved · {charge.reported} reported · {charge.unresolved} unresolved
          <br />Candidate costs · {charge.accepted} accepted · {charge.rejected} rejected
          <br />Cost per approved output set · {Number(charge.unresolved)>0 ? "unresolved" : detail.finishedReviews.some(review=>review.decision==="approved")
            ? `${charge.reported} ÷ ${detail.finishedReviews.filter(review=>review.decision==="approved").length} minor units` : "pending finished review"}</p>)}
        {detail?.autonomous?.totals?.map(total=><p key={total.currency}>
          {total.currency} · reported project expenditure {pilotAmount(total.reported,total.currency)} · rejected or abandoned work {pilotAmount(total.rejected,total.currency)}
          <br />Cost per approved advertisement including research and rejected work {total.unresolved?"unresolved":total.approved
            ?pilotAmount(total.reported/total.approved,total.currency):"pending approved export"}
        </p>)}
      </details>
      <ul>{detail?.artifacts.filter(asset => asset.kind === "image" || asset.kind === "video").map(asset => {
        const task=detail.tasks.find(item=>item.id===asset.task);
        if (task?.recipe.production && !detail.finishedReviews.some(review=>review.task===task.id&&review.decision==="approved")) return null;
        const rev = task?.revision;
        return <li key={asset.id}><a href={url(asset.id,true)}>Download {asset.kind === "image" ? "PNG" : "MP4"} · Revision {rev}</a></li>;
      })}</ul>
      <details><summary>Review history</summary><ul>{detail?.tasks.filter(task => task.kind === "candidate").map(task =>
        <li key={task.id}>Revision {task.revision} · {task.review || task.status}{task.review_note ? ` · ${task.review_note}` : ""}</li>)}</ul></details>
    </section>}
  </main>;
}

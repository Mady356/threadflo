"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
const GeneralStorefront = dynamic(() => import("./GeneralStorefront").then(module => module.GeneralStorefront));
import type { EntryPoint, EvidenceSource, InvestigationPlan, VerificationReport } from "@/lib/intelligence/storefront/types";
import "./storefront.css";
import "./storefront-general.css";

type InvestigationSummary = { id: string; pageId: string; objective: string; status: string; revision: number; updatedAt: string };
type PageChoice = { id: string; label: string; kind: "product" | "collection"; description?: string; suggestedObjective?: string };
type Choices = { pages: PageChoice[]; investigations: InvestigationSummary[]; localOnly: boolean };
type InvestigationDetail = {
  id: string; entity: string; pageId: string; revision: number; status: string; plan: InvestigationPlan;
  verification: VerificationReport | null; history: Array<{ revision: number; event: string; recordedAt: string; reason?: string; actor: string }>;
  createdAt: string; updatedAt: string; stale: boolean; readOnly?: boolean; sources?: EvidenceSource[];
};
type ReviewDecision = "accept" | "reject" | "revise" | "restore";
const entryPoints: Array<[EntryPoint, string]> = [["shopping_task", "Shopping task"], ["merchant_problem", "Merchant observation"], ["customer_feedback", "Customer question or feedback"], ["selected_page", "Selected page"], ["advertising_destination", "Advertising destination"]];
const statusLabels: Record<string, string> = { investigating: "Investigating", ready: "Ready for review", accepted: "Preview accepted", rejected: "Preview rejected", revision_requested: "Revision requested", restored: "Original restored", blocked: "More evidence needed", failed: "Could not finish" };
const observationLabels: Record<string, string> = { observed_fact: "Observed", merchant_statement: "Merchant statement", model_interpretation: "Interpretation", inferred_cause: "Possible cause", verified_test: "Checked in the browser" };
const date = (value: string) => Number.isNaN(Date.parse(value)) ? value : new Date(value).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });

async function storefrontAPI<T>(entity: string, query: Record<string, string> = {}, body?: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`/api/intelligence/storefront?${new URLSearchParams({ entity, ...query })}`, {
    cache: "no-store", method: body ? "POST" : "GET", headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify({ entity, ...body }) : undefined, signal: signal ?? AbortSignal.timeout(180000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "The storefront investigation could not be completed.");
  return data as T;
}

function Preview({ entity, detail, version, mobile }: { entity: string; detail: InvestigationDetail; version: "original" | "proposed"; mobile: boolean }) {
  const document = version === "proposed" ? detail.plan.proposed : detail.plan.original;
  const src = `/api/intelligence/storefront/preview?${new URLSearchParams({ entity, id: detail.id, version })}`;
  return <section className={`sf-browser ${mobile ? "sf-browser-mobile" : ""}`} aria-label={`${version === "original" ? "Original" : "Proposed"} interactive experience`}>
    <header><span className="sf-browser-dots" aria-hidden="true">● ● ●</span><span>{version === "original" ? "Original" : "Proposed"}</span><small>Local preview</small></header>
    <iframe key={`${detail.id}:${detail.revision}:${version}`} title={`${version === "original" ? "Original" : "Proposed"} storefront preview`} src={src} sandbox="allow-scripts" referrerPolicy="no-referrer" />
    <footer>Page version <code>{document?.version}</code> · Test cart only</footer>
  </section>;
}

function Verification({ report }: { report: VerificationReport | null }) {
  if (!report) return <p className="in-muted">Browser checks have not completed. A preview cannot be accepted yet.</p>;
  return <>
    <p className={`sf-verification-state ${report.passed ? "sf-pass" : "sf-fail"}`}>{report.passed ? "The independent checks passed." : "The independent checks found an issue."}</p>
    <div className="sf-table-scroll"><table className="sf-checks"><thead><tr><th>Check</th><th>Result</th><th>Evidence</th></tr></thead><tbody>{report.checks.map(check => <tr key={check.key}><td>{check.label}</td><td>{check.passed ? "Passed" : "Needs attention"}</td><td>{check.detail}</td></tr>)}</tbody></table></div>
    <div className="sf-table-scroll"><table className="sf-checks"><thead><tr><th>Experience</th><th>Screen</th><th>Task completed</th><th>Interactions</th><th>Browser time</th></tr></thead><tbody>{[...report.original, ...report.proposed].map((run, i) => <tr key={`${run.version}:${run.viewport}:${i}`}><td>{run.version === "original" ? "Original" : "Proposed"}</td><td>{run.viewport}</td><td>{run.taskCompleted ? "Yes" : "No"}</td><td>{run.interactions}</td><td>{(run.durationMs / 1000).toFixed(1)} s</td></tr>)}</tbody></table></div>
    <details><summary>Browser actions and resulting page states</summary>{[...report.original, ...report.proposed].map((run, i) => <section className="sf-run-evidence" key={`${run.version}:${run.viewport}:${i}`}><h4>{run.version} · {run.viewport}</h4>{run.error ? <p>{run.error}</p> : null}<ol>{run.actions.map((action, index) => <li key={index}><strong>{action.action}</strong> · {action.target}<p>{action.visibleText}</p><small>{action.pageState} · {action.success ? "Succeeded" : "Not completed"}</small></li>)}</ol></section>)}</details>
    <p className="sf-disclaimer">These checks measure a synthetic shopping task. Customer behaviour, conversion, revenue and margin have not been measured.</p>
  </>;
}

function LocalStorefront({ entity, canReview, initialPreviewId }: { entity: string; canReview: boolean; initialPreviewId?: string }) {
  const [choices, setChoices] = useState<Choices | null>(null);
  const [pageId, setPageId] = useState("");
  const [objective, setObjective] = useState("");
  const [entryPoint, setEntryPoint] = useState<EntryPoint>("shopping_task");
  const [readOnly, setReadOnly] = useState(false);
  const [detail, setDetail] = useState<InvestigationDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState<"original" | "proposed" | "compare">("proposed");
  const [mobile, setMobile] = useState(false);
  const mounted = useRef(true), commandLock = useRef(false);
  const pending = useRef<{ key: string; id: string } | null>(null);
  const loadChoices = useCallback(async (signal?: AbortSignal) => {
    const next = await storefrontAPI<Choices>(entity, {}, undefined, signal);
    if (!mounted.current || signal?.aborted) return;
    setChoices(next);
    setPageId(current => current || next.pages[0]?.id || "");
    setObjective(current => current || next.pages[0]?.suggestedObjective || "");
  }, [entity]);
  useEffect(() => {
    mounted.current = true;
    const controller = new AbortController();
    void loadChoices(controller.signal).catch(error => { if (!controller.signal.aborted) setError(error.message); });
    return () => { mounted.current = false; controller.abort(); };
  }, [loadChoices]);
  useEffect(() => {
    if (!initialPreviewId) return;
    const controller = new AbortController();
    void storefrontAPI<InvestigationDetail>(entity, { id: initialPreviewId }, undefined, controller.signal).then(next => {
      if (controller.signal.aborted) return;
      setDetail(next); setPageId(next.pageId); setObjective(next.plan.request.objective); setPreview(next.plan.proposed ? "proposed" : "original");
    }).catch(error => { if (!controller.signal.aborted) setError(error.message); });
    return () => controller.abort();
  }, [entity, initialPreviewId]);
  useEffect(() => {
    if (detail?.status !== "investigating") return;
    const controller = new AbortController();
    const timer = setInterval(() => { void storefrontAPI<InvestigationDetail>(entity, { id: detail.id }, undefined, controller.signal).then(next => { if (!controller.signal.aborted) setDetail(next); }).catch(error => { if (!controller.signal.aborted) setError(error.message); }); }, 1800);
    return () => { controller.abort(); clearInterval(timer); };
  }, [entity, detail?.id, detail?.status]);

  async function command(body: Record<string, unknown>, success: string) {
    if (commandLock.current) return;
    commandLock.current = true; setBusy(true); setError(""); setNotice("");
    const key = JSON.stringify({ entity, ...body });
    if (pending.current?.key !== key) pending.current = { key, id: crypto.randomUUID() };
    try {
      const next = await storefrontAPI<InvestigationDetail>(entity, {}, { ...body, requestId: pending.current.id });
      if (!mounted.current) return;
      setDetail(next); setReason(""); setNotice(success); setPreview(next.plan.proposed && !["restored", "rejected"].includes(next.status) ? "proposed" : "original"); pending.current = null;
      await loadChoices();
    } catch (error) {
      if (mounted.current) setError(error instanceof Error ? error.message : "The investigation could not be completed. Reopen its history before retrying.");
    } finally { commandLock.current = false; if (mounted.current) setBusy(false); }
  }
  async function reopen(id: string) {
    if (commandLock.current) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const next = await storefrontAPI<InvestigationDetail>(entity, { id });
      if (!mounted.current) return;
      setDetail(next); setPageId(next.pageId); setObjective(next.plan.request.objective); setEntryPoint(next.plan.request.entryPoint); setReadOnly(Boolean(next.readOnly)); setPreview(next.plan.proposed && !["restored", "rejected"].includes(next.status) ? "proposed" : "original"); setReason("");
    } catch (error) { if (mounted.current) setError(error instanceof Error ? error.message : "This investigation is unavailable."); }
    finally { if (mounted.current) setBusy(false); }
  }
  function review(decision: ReviewDecision) {
    if (!detail) return;
    if (decision === "revise" && !reason.trim()) { setError("Add a review note describing what should change."); return; }
    void command({ action: "review", id: detail.id, revision: detail.revision, decision, reason: reason.trim() || undefined }, decision === "restore" ? "The original local experience has been restored." : decision === "accept" ? "The local preview is accepted. Your live store has not changed." : "Your review decision has been recorded.");
  }
  const hasProposal = Boolean(detail?.plan.proposed && !detail.readOnly);
  const actionable = detail && ["ready", "revision_requested"].includes(detail.status);
  const acceptanceAllowed = Boolean(canReview && detail?.status === "ready" && hasProposal && detail?.verification?.passed && !detail.stale);
  const visiblePreview = !hasProposal && preview !== "original" ? "original" : preview;

  return <section className="sf-workspace" aria-labelledby="sf-title">
    <header className="sf-intro"><div><p className="sf-eyebrow">STOREFRONT & CONVERSION</p><h1 id="sf-title">Make the shopping task easier.</h1><p>Investigate the experience, check the product facts and try a working improvement.</p></div><span className="sf-local-label">Local demonstration</span></header>
    <form className="sf-task-form" onSubmit={event => { event.preventDefault(); if (objective.trim()) void command({ action: "investigate", pageId, objective: objective.trim(), entryPoint, readOnly }, readOnly ? "The read-only investigation is ready." : "The investigation and browser checks are ready for review."); }}>
      <div className="sf-task-settings"><label>Product or collection<select aria-label="Product or collection" value={pageId} disabled={busy || !choices} onChange={event => { setPageId(event.target.value); const chosen = choices?.pages.find(page => page.id === event.target.value); if (chosen?.suggestedObjective) setObjective(chosen.suggestedObjective); }}>{!choices?.pages.length ? <option value="">{choices ? "No storefront pages available" : "Loading pages…"}</option> : choices.pages.map(page => <option key={page.id} value={page.id}>{page.label}</option>)}</select></label><label>Starting point<select aria-label="Starting point" value={entryPoint} disabled={busy} onChange={event => setEntryPoint(event.target.value as EntryPoint)}>{entryPoints.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label></div>
      <label className="sf-objective">Shopping objective<textarea aria-label="Shopping objective" value={objective} onChange={event => setObjective(event.target.value)} disabled={busy} maxLength={1000} rows={2} placeholder="Describe what a shopper should be able to find out or do." /></label>
      <div className="sf-form-footer"><label className="sf-read-only"><input type="checkbox" checked={readOnly} onChange={event => setReadOnly(event.target.checked)} disabled={busy} />Inspect only — do not create changes</label><button type="submit" className="sf-primary" disabled={busy || !pageId || !objective.trim()}>{busy ? "Investigating…" : readOnly ? "Inspect storefront" : "Run investigation"}</button></div>
      <p className="sf-helper">Fictional products and a test cart. This does not edit Shopify, place orders or measure real conversion.</p>
    </form>
    {busy ? <p role="status" className="sf-progress">Checking the experience and product evidence. Browser verification can take a moment…</p> : null}
    {error ? <p role="alert" className="in-alert">{error}</p> : null}{notice ? <p role="status" className="sf-notice">{notice}</p> : null}
    {detail ? <article className="sf-investigation" aria-label="Storefront investigation" data-investigation-id={detail.id} data-investigation-status={detail.status}>
      <header className="sf-result-heading"><div><p className="sf-eyebrow">YOUR INVESTIGATION</p><h2>{detail.plan.summary}</h2><p>{detail.plan.objective.text}</p></div><span className={`sf-status sf-status-${detail.status}`}>{statusLabels[detail.status] || detail.status}</span></header>
      {detail.pageId.startsWith("v2-local-") ? <p className="sf-warning">Reconstructed local demonstration. This tests a supported change with scoped merchant facts; it does not reproduce the inspected storefront theme.</p> : null}
      {detail.readOnly ? <p className="sf-notice">Read-only investigation. No changes or approval action were created.</p> : null}
      {detail.stale ? <p className="sf-warning" role="status">Product evidence changed after this preview was generated. Revalidate it before acceptance.</p> : null}
      <section className="sf-preview-section" aria-labelledby="sf-preview-title"><div className="sf-preview-toolbar"><h3 id="sf-preview-title">Try the experience</h3><div className="sf-segment" aria-label="Preview version"><button type="button" aria-pressed={visiblePreview === "original"} onClick={() => setPreview("original")}>Original</button><button type="button" disabled={!hasProposal} aria-pressed={visiblePreview === "proposed"} onClick={() => setPreview("proposed")}>Proposed</button><button type="button" disabled={!hasProposal} aria-pressed={visiblePreview === "compare"} onClick={() => setPreview("compare")}>Compare</button></div><div className="sf-segment" aria-label="Preview screen size"><button type="button" aria-pressed={!mobile} onClick={() => setMobile(false)}>Desktop</button><button type="button" aria-pressed={mobile} onClick={() => setMobile(true)}>Mobile</button></div></div><p className="sf-helper">Select a colourway, explore the information and add an item to the test cart.</p><div className={`sf-preview-grid ${visiblePreview === "compare" ? "sf-preview-compare" : ""}`}>{visiblePreview === "compare" ? <><Preview entity={entity} detail={detail} version="original" mobile={mobile} /><Preview entity={entity} detail={detail} version="proposed" mobile={mobile} /></> : <Preview entity={entity} detail={detail} version={visiblePreview} mobile={mobile} />}</div></section>
      <div className="sf-detail-grid"><section className="sf-panel"><h3>What the agent found</h3><ul className="sf-observations">{detail.plan.observations.map((observation, index) => <li key={index}><span>{observationLabels[observation.kind] || observation.kind}</span><p>{observation.text}</p>{observation.sourceIds.length ? <small>Evidence: {observation.sourceIds.join(", ")}</small> : null}</li>)}</ul>{detail.plan.hypotheses.length ? <><h4>What may help</h4><ul>{detail.plan.hypotheses.map((hypothesis, index) => <li key={index}>{hypothesis}</li>)}</ul></> : null}<p className="sf-disclaimer">A walkthrough finding is not proof that real customers experienced it or that it caused lost sales.</p></section>
      <section className="sf-panel"><h3>Independent verification</h3><Verification report={detail.verification} /><button type="button" className="sf-secondary" disabled={busy || ["accepted", "rejected", "restored"].includes(detail.status)} onClick={() => void command({ action: "verify", id: detail.id, revision: detail.revision }, "The current evidence and preview have been checked again.")}>Revalidate preview</button></section></div>
      {detail.plan.missingInformation.length ? <section className="sf-panel sf-evidence-needed"><h3>Needed from you</h3>{detail.plan.missingInformation.map((missing, index) => <div key={index}><strong>{missing.question}</strong><p>{missing.reason}</p>{missing.variantId ? <small>Colourway reference: {missing.variantId}</small> : null}</div>)}</section> : null}
      <details className="sf-panel" id="sf-source-evidence"><summary>Product evidence and change details</summary>{detail.sources?.length ? <ul className="sf-source-list">{detail.sources.map(source => <li key={source.id}><strong>{source.label}</strong><p>{source.reference}</p><small>{source.verified ? "Verified source" : "Unverified source"} · Recorded {date(source.recordedAt)} · Valid until {date(source.validUntil)}</small><code>{source.id}{source.variantId ? ` · Colourway ${source.variantId}` : ""}</code></li>)}</ul> : <p>Source references are shown beside each observation and in the preview.</p>}<h4>Proposed operations</h4>{detail.plan.operations.length ? detail.plan.operations.map((operation, index) => <p key={index}>{operation.type === "add_product_information" ? "Place verified product information before the purchase control." : "Add a working filter for verified product attributes and availability."}</p>) : <p>No page changes proposed.</p>}<p className="sf-helper">Original: {detail.plan.original.version} · Proposed: {detail.plan.proposed?.version || "None"} · Evidence fingerprint: <code>{detail.plan.evidenceFingerprint}</code></p></details>
      <section className="sf-panel sf-review" aria-labelledby="sf-review-title"><h3 id="sf-review-title">Your decision</h3><p>{detail.status === "accepted" ? "This local preview is accepted. Publication to a live store is a separate future workflow." : "Accepting keeps the local preview for review. Your live store stays unchanged."}</p>{canReview ? <><label>Review note<textarea aria-label="Review note" value={reason} onChange={event => setReason(event.target.value)} maxLength={1000} rows={2} placeholder="Add feedback, or describe what should be revised." disabled={busy} /></label><div className="sf-review-actions"><button type="button" className="sf-primary" disabled={busy || !acceptanceAllowed} onClick={() => review("accept")}>Accept local preview</button><button type="button" className="sf-secondary" disabled={busy || !actionable || !hasProposal} onClick={() => review("revise")}>Request revision</button><button type="button" className="sf-secondary" disabled={busy || !actionable || !hasProposal} onClick={() => review("reject")}>Reject preview</button><button type="button" className="sf-secondary" disabled={busy || !hasProposal || detail.status !== "accepted"} onClick={() => review("restore")}>Restore original</button></div></> : <p className="sf-helper">Your role can inspect evidence. Preview review needs the store&apos;s existing approval permission.</p>}</section>
      <details className="sf-panel"><summary>What should be measured afterward</summary><p><strong>Hypothesis:</strong> {detail.plan.measurement.hypothesis}</p><p><strong>Primary outcome:</strong> {detail.plan.measurement.primaryMetric}</p><p><strong>Other signals:</strong> {detail.plan.measurement.secondaryMetrics.join("; ")}</p><p><strong>Possible adverse effects:</strong> {detail.plan.measurement.possibleAdverseEffects.join("; ")}</p><p><strong>Evidence needed:</strong> {detail.plan.measurement.requiredInstrumentation.join("; ")}</p><p>Baseline: {detail.plan.measurement.baselinePeriod || "Not established"} · Comparison: {detail.plan.measurement.comparisonPeriod || "Not established"}</p><ul>{detail.plan.measurement.uncertainty.map((uncertainty, index) => <li key={index}>{uncertainty}</li>)}</ul><p>No commercial outcome or uplift has been observed.</p></details>
      <details className="sf-panel"><summary>Investigation history</summary><ol>{detail.history.map((event, index) => <li key={`${event.revision}:${index}`}><strong>{event.event.replaceAll("_", " ")}</strong> · Revision {event.revision} · {date(event.recordedAt)}{event.reason ? <p>{event.reason}</p> : null}</li>)}</ol><p className="sf-helper">Reasoning: {detail.plan.modelUsage.mode === "deterministic_local" ? "Deterministic local rules" : detail.plan.modelUsage.mode} · {detail.plan.modelUsage.modelCalls} model calls · {detail.plan.modelUsage.provider}</p></details>
    </article> : <section className="sf-empty"><span aria-hidden="true">↗</span><h2>Start with a shopper&apos;s objective.</h2><p>The agent will inspect the current journey, show what is known and let you try a supported improvement.</p></section>}
    <section className="sf-history" aria-labelledby="sf-history-title"><h2 id="sf-history-title">Earlier investigations</h2>{choices?.investigations.length ? <ul>{choices.investigations.map(investigation => <li key={investigation.id}><button type="button" data-investigation-id={investigation.id} disabled={busy} aria-current={detail?.id === investigation.id ? "true" : undefined} onClick={() => void reopen(investigation.id)}><span>{investigation.objective}</span><small>{statusLabels[investigation.status] || investigation.status} · {date(investigation.updatedAt)}</small></button></li>)}</ul> : <p className="in-muted">Investigations will be saved here so you can return to their evidence and review history.</p>}</section>
  </section>;
}

export function Storefront({ entity, canReview }: { entity: string; canReview: boolean }) {
  const [area, setArea] = useState<"local" | "general">("local");
  const [previewId, setPreviewId] = useState<string>();
  return <div><nav className="sg-area-nav" aria-label="Storefront tools"><button type="button" aria-pressed={area === "general"} onClick={() => setArea("general")}>General investigations</button><button type="button" aria-pressed={area === "local"} onClick={() => setArea("local")}>Local previews</button></nav>{area === "general" ? <GeneralStorefront entity={entity} canReview={canReview} onPreview={id => { setPreviewId(id); setArea("local"); }} /> : <LocalStorefront entity={entity} canReview={canReview} initialPreviewId={previewId} />}</div>;
}

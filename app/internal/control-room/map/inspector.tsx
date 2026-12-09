"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { assembleComponentSession, mapHref, brainEngineering, containsOrigin, type Component } from "@/lib/living-map/component-workspace";
import type { ComponentGoal } from "@/lib/living-map/component-workspace-server";
import type { MetricResult } from "@/lib/living-map/metrics";
import { evidenceHref, formatRate, formatTime, label } from "../control-room-model";
import { FollowUpEvidence, originHref, type FollowUp } from "../linked-engineering";
import { goalHref, intakeHref } from "../goals/workspace-location";
import { activeGoal, areaName, implementationLabel, verificationLabel, type Inspector, type MapSnapshot } from "./map-model";
import { decisionStatusLabel } from "@/lib/living-map/scoped-session";
import { ComponentNotes } from "./notes";
import { SessionIndex, sessionHref, useSessionIndex } from "./scoped-sessions";
import styles from "./workspace.module.css";

export const inspectorTabs: readonly { id: Inspector; name: string }[] = [
  { id: "overview", name: "Overview" }, { id: "work", name: "Work" },
  { id: "notes", name: "Notes & decisions" }, { id: "evidence", name: "Evidence" },
];

export function Reference({ reference, revision, children }: { reference: string; revision: string | null; children?: ReactNode }) {
  const href = evidenceHref(reference, revision);
  return href ? <a href={href} target="_blank" rel="noreferrer">{children ?? reference}</a> : <span>{children ?? reference}</span>;
}

export function ComponentInspector({ component, active, setTab, snapshot, goals, select, browseAll, browseMembers }: {
  component: Component; active: Inspector; setTab: (tab: Inspector) => void; snapshot: MapSnapshot;
  goals: ComponentGoal[]; select: (component: string) => void; browseAll: () => void; browseMembers: () => void;
}) {
  const { registry } = snapshot;
  const { data: knowledge, failed } = useSessionIndex(component.id, snapshot.notesAllowed && active === "overview");
  const focus = knowledge?.decisions.find(item => item.status === "approved" && item.authority && item.components.includes(component.id))
    ?? knowledge?.indexed.find(item => item.authority && item.components.includes(component.id));
  const names = new Map(registry.components.map(node => [node.id, node.name]));
  const outgoing = registry.edges.filter(edge => edge.from === component.id);
  const parent = outgoing.find(edge => edge.kind === "belongs_to");
  const members = registry.edges.filter(edge => edge.to === component.id && edge.kind === "belongs_to");
  const dependencies = outgoing.filter(edge => edge.kind === "depends_on");
  const related = outgoing.filter(edge => edge.kind !== "depends_on" && edge.kind !== "belongs_to");
  const findings = registry.findings.filter(finding => component.findings.includes(finding.id));
  const investigations = registry.investigations.filter(item => component.investigations.includes(item.id));
  const latest = goals.reduce<ComponentGoal | null>((last, item) => !last || (item.updatedAt ?? 0) > (last.updatedAt ?? 0) ? item : last, null);
  const pending = goals.filter(goal => activeGoal(goal) || ["blocked", "paused"].includes(goal.status));
  const target = (id: string) => <button className={styles.textButton} onClick={() => select(id)}>{names.get(id) ?? id}</button>;
  return <aside className={styles.inspector} aria-label="Component inspector" id="component-inspector">
    <button type="button" className={styles.mobileBack} onClick={browseAll}>‹ &nbsp;All areas</button>
    <span className={styles.eyebrow}>{component.kind === "module" ? "Product area" : label(component.kind)}</span>
    <h2>{areaName(component)}</h2>
    <p className={styles.bodyText}>{component.id === "module:production" ? "Job work, issuing and receiving pieces." : component.summary}</p>
    {parent && <p className={styles.meta}>Part of {target(parent.to)}</p>}
    <nav aria-label="Inspector sections" className={styles.tabs}>
      <button type="button" aria-current={active === "overview" ? "page" : undefined} onClick={() => setTab("overview")}>Overview</button>
      <button type="button" onClick={() => setTab("notes")}>Notes &amp; decisions</button>
    </nav>
    {active === "overview" && <>
      <section className={styles.focusSection}>
        <h3 className={styles.eyebrow}>Current focus</h3>
        {focus && !failed ? <>
          <p className={styles.inspectorLead}>{focus.text}</p>
          <span className={styles.pill}>{focus.authority?.mode === "fixture" ? "Test fixture · Verified wording" : "Direction approved"}</span>
        </> : <p>{failed ? "Decision records are unavailable." : !knowledge && snapshot.notesAllowed
          ? "Checking for approved direction…" : "No verified direction is recorded for this area."}</p>}
      </section>
      <section className={styles.relatedSection}>
        <h3 className={styles.eyebrow}>Related work</h3>
        {latest ? <><Link className={styles.inspectorLead} href={goalHref(latest.id, component.id)} prefetch={false}>{latest.objective}</Link>
          <p>{label(latest.status)}</p></>
          : findings.length ? <><Link className={styles.inspectorLead} href={originHref({ kind: "finding", id: findings[0].id })}>{findings[0].summary}</Link>
            <p>{findings.length} {findings.length === 1 ? "registered finding" : "registered findings"}</p></>
            : <p>No linked engineering work is recorded.</p>}
      </section>
      <section>
        <h3 className={styles.eyebrow}>Next action</h3>
        <div className={styles.inspectorActions}>
          {snapshot.notesAllowed && <Link className={styles.primary} href={sessionHref(component.id, "new")} prefetch={false}>Start session</Link>}
          <button type="button" onClick={() => setTab("notes")}>Notes &amp; decisions</button>
        </div>
        {knowledge?.sessions.some(item => item.status !== "archived") && <details>
          <summary>Resume a session</summary><ul>{knowledge.sessions.filter(item => item.status !== "archived").map(item =>
            <li key={item.id}><Link href={sessionHref(component.id, item.id)} prefetch={false}>{item.title}</Link></li>)}</ul>
        </details>}
      </section>
      <div className={styles.secondaryActions}>
        <button type="button" className={styles.textButton} onClick={() => setTab("evidence")}>View verification, deployment and source evidence</button>
        <details>
          <summary>More area details</summary>
          <div className={styles.areaLinks}>
            <button type="button" className={styles.textButton} onClick={() => setTab("work")}>View related work</button>
            {members.length > 0 && <button type="button" className={styles.textButton} onClick={browseMembers}>Browse workflows and components</button>}
          </div>
          {outgoing.length > 0 && <details><summary>Component relationships</summary><ul>
            {[...dependencies, ...related].map(edge => <li key={edge.kind + edge.to}>{label(edge.kind)} {target(edge.to)}{edge.note && <small> · {edge.note}</small>}</li>)}
          </ul></details>}
        </details>
      </div>
    </>}
    {active === "work" && <>
      <h3>Related work</h3>
      {snapshot.notesAllowed && <SessionIndex key={component.id} component={component.id} area="map" />}
      {!snapshot.work.available && <p role="status">{snapshot.notesAllowed ? "Local engineering work is unavailable." : "Local founder access is required for linked goals."}</p>}
      {snapshot.work.available && <>
        <section><h3>Active and blocked work</h3>
          {pending.map(goal => <GoalCard key={goal.id} goal={goal} component={component.id} />)}
          {!pending.length && <p>No active or blocked linked goals in the recent ledger.</p>}
        </section>
        <section><h3>Recently completed and other work</h3>
          {goals.filter(goal => !pending.includes(goal)).map(goal => <GoalCard key={goal.id} goal={goal} component={component.id} receipts />)}
          {snapshot.work.more && <p>Showing the 35 newest linked goals. Open an originating record for additional work.</p>}
        </section>
      </>}
      <section><h3>Findings and investigations</h3>
        {findings.map(finding => <div className={styles.entry} key={finding.id}>
          <Link href={originHref({ kind: "finding", id: finding.id })}>{finding.id} · {finding.status}</Link>
          <p>{finding.summary}</p><small>{finding.action}</small>
        </div>)}
        {investigations.map(item => <div className={styles.entry} key={item.id}>
          <Link href={originHref({ kind: "investigation", id: item.id })}>{item.id} · {item.title}</Link><small>{label(item.status)}</small>
        </div>)}
        {!findings.length && !investigations.length && <p>No related finding or investigation is registered.</p>}
      </section>
      <SessionContext component={component} snapshot={snapshot} goals={goals} />
    </>}
    {active === "notes" && <section><h3>Shared context</h3>
      <p>Working notes stay with this component. Approved decisions link to the Brain.</p>
      <p><Reference reference={brainEngineering} revision={null}>Threadflo Brain engineering boundary</Reference></p>
      <button type="button" className={styles.primary} onClick={() => setTab("work")}>Prepare scoped work</button>
      <p className={styles.meta}>Execution requires separate goal approval.</p>
    </section>}
    {active === "evidence" && <>
      <section><h3>Development</h3>
        <dl className={styles.facts}>
          <div><dt>Implementation</dt><dd>{implementationLabel(component)}</dd></div>
          <div><dt>Verification</dt><dd>{verificationLabel[component.state]}</dd></div>
          <div><dt>Deployment</dt><dd>{component.deployments.length ? "Confirmed for a recorded revision" : "Not confirmed"}</dd></div>
          <div><dt>Owner</dt><dd>{[...new Set(component.capabilities.map(item => item.owner))].join(", ") || "Unrecorded"}</dd></div>
        </dl>
        {component.gap && <p>{component.gap}</p>}
        {component.capabilities.map(item => item.coverage && <p key={item.id} className={styles.meta}>{label(item.id)} · {item.coverage} graph coverage</p>)}
      </section>
      <section><h3>Source and contracts</h3>
        <p className={styles.meta}>Registry revision {registry.revision ?? "unavailable"}</p>
        {Object.entries(component.evidence).map(([kind, files]) => <details key={kind} open={kind === "code"}>
          <summary>{label(kind)} · {files.length}</summary>
          <ul>{files.map(file => <li key={file}><Reference reference={file} revision={registry.revision} /></li>)}</ul>
        </details>)}
        {component.capabilities.map(capability => <details key={capability.id}><summary>{label(capability.id)} capability contract</summary>
          <ul>{capability.requirements.map(item => <li key={item.reference + item.summary}>
            <Reference reference={item.reference} revision={item.revision}>{item.summary}</Reference>
          </li>)}</ul>
          {capability.tests.map((test, index) => <p key={index}><code>{"script" in test ? test.script : test.command}</code></p>)}
          {capability.limitations.map(item => <p key={item}>{item}</p>)}
        </details>)}
      </section>
      <section><h3>Verification and release</h3>
        {component.verification.length === 0 && <p>No revision-bound verification is recorded for this component.</p>}
        {component.verification.map(record => <details key={record.id}>
          <summary>{record.result === "pass" ? "Passed" : "Failed"} · {label(record.id)}</summary>
          <p>{label(record.method)} · {record.scope}</p>
          <p><Reference reference={record.reference} revision={record.revision}>{record.revision}</Reference></p>
          <p>{record.freshness.state === "current" ? "Watched files checked against the selected source revision." :
            record.freshness.state === "stale" ? "Watched files changed since this verification." : "Source comparison is unavailable."}</p>
          {record.freshness.state === "stale" && <ul>{record.freshness.changedPaths.map(path => <li key={path}>{path}</li>)}</ul>}
        </details>)}
        {component.deployments.map(record => <p key={record.id}>
          <Reference reference={record.reference} revision={record.revision}>{record.environment} · {record.revision}</Reference> · {formatTime(record.observedAt)}
        </p>)}
        <details><summary>Recorded release verification</summary>
          <p><Reference reference={registry.release.reference} revision={registry.release.revision}>{registry.release.revision}</Reference> · {registry.release.result}</p>
          <p>{registry.release.scope}</p>
          <p>{registry.release.revision === registry.revision ? "Recorded at the current source revision." : "Recorded at a different source revision."}</p>
        </details>
        <p><Reference reference={brainEngineering} revision={null}>Threadflo Brain engineering boundary</Reference></p>
      </section>
      <OperationalObservations key={component.id} id={component.id} />
      {goals.some(goal => goal.followUp) && <section><h3>Engineering receipts</h3>
        {goals.filter(goal => goal.followUp).map(goal => <GoalCard key={goal.id} goal={goal} component={component.id} receipts />)}
      </section>}
    </>}
  </aside>;
}

export function ComponentKnowledge({ component, snapshot, goals }: {
  component: Component; snapshot: MapSnapshot; goals: ComponentGoal[];
}) {
  const { data, failed } = useSessionIndex(component.id, snapshot.notesAllowed);
  const approved = data?.decisions.filter(item => item.status === "approved" && item.authority && item.components.includes(component.id)) ?? [];
  const indexed = data?.indexed.filter(item => item.authority && item.components.includes(component.id)) ?? [];
  const pending = data?.decisions.filter(item => !["approved", "superseded"].includes(item.status)
    && item.components.includes(component.id)) ?? [];
  return <div className={styles.notesColumns}>
    <section className={styles.canvas} aria-label="Notes and decisions">
      <Link className={styles.backLink} href={mapHref(component.id)} prefetch={false}>‹ &nbsp;Back to {areaName(component)}</Link>
      <h2>The reasoning stays with the component.</h2>
      <section aria-label="Accepted decisions" className={styles.knowledge}>
        {approved.map(decision => <article className={styles.card} key={decision.id}>
          <span className={styles.pill}>{decision.authority?.mode === "fixture" ? "Test fixture decision" : "Approved decision"}</span>
          <h3>{decision.text}</h3>
          <p className={styles.meta}>Verified wording revision available in decision history.</p>
          <Link className={styles.button} href={sessionHref(component.id, decision.sessionId) + "#decision-" + decision.id} prefetch={false}>View decision history</Link>
        </article>)}
        {indexed.map(decision => <article className={styles.card} key={decision.id}>
          <span className={styles.pill}>Verified Brain snapshot</span>
          <h3>{decision.text}</h3>
          <p className={styles.meta}>{decision.rationale}</p>
          {decision.authority?.reference && <Reference reference={decision.authority.reference} revision={null}>View Brain evidence</Reference>}
          <details><summary>Exact wording revision</summary><code>{decision.authority?.revision}</code></details>
        </article>)}
        {!approved.length && !indexed.length && <article className={styles.card}>
          <h3>Accepted decisions</h3><p>{failed ? "Decision records are unavailable." : !data && snapshot.notesAllowed
            ? "Checking saved decisions…" : "No verified decision is recorded for this area."}</p>
        </article>}
      </section>
      {pending.length > 0 && <details className={styles.cardDisclosure}>
        <summary>Pending decisions</summary>
        <ul>{pending.map(decision => <li key={decision.id}>
          <Link href={sessionHref(component.id, decision.sessionId) + "#decision-" + decision.id} prefetch={false}>{decision.text}</Link>
          <small>{decisionStatusLabel(decision)}</small>
        </li>)}</ul>
      </details>}
      {snapshot.author ? <ComponentNotes key={component.id} component={component} author={snapshot.author} goals={goals} />
        : <p>Local founder access is required to read or edit working notes.</p>}
    </section>
    <aside className={styles.inspector} aria-label="Shared context">
      <h2>Shared context</h2>
      <p>Notes help us think. Decisions record the approved direction.</p>
      <section><h3 className={styles.eyebrow}>Visible to the next session</h3>
        <p className={styles.inspectorLead}>Approved decisions</p><p>Working notes · clearly labelled</p><p>Source evidence and linked goals</p>
      </section>
      <section><h3 className={styles.eyebrow}>When we agree</h3>
        <p className={styles.inspectorLead}>Draft → review → approve → synchronize</p><p>Each action has a separate authority check.</p>
        {snapshot.notesAllowed && <Link href={sessionHref(component.id, "new")} prefetch={false}>Start a session</Link>}
      </section>
      <section><h3 className={styles.eyebrow}>Engineering authority</h3><p>Code execution requires a separate approval.</p></section>
    </aside>
  </div>;
}

export function GoalCard({ goal, component, receipts }: { goal: ComponentGoal; component: string; receipts?: boolean }) {
  return <article className={styles.card}>
    <h4><Link href={goalHref(goal.id, component)} prefetch={false}>{goal.objective}</Link></h4>
    <p className={styles.meta}>{goal.origin.id} · {label(goal.status)}{goal.review && " · Review " + label(goal.review)}</p>
    {goal.blockedBy && <p>Blocked by {goal.blockedBy}</p>}
    {goal.status !== "completed" && goal.reason && <p>{label(goal.reason)}</p>}
    {goal.followUp?.state === "verified" && <p className={styles.signal}>Integrated and verified</p>}
    {receipts && goal.followUp && <details className={styles.receipt}><summary>Verification and integration evidence</summary>
      <FollowUpEvidence record={goal.followUp as FollowUp} />
    </details>}
  </article>;
}

function SessionContext({ component, snapshot, goals }: { component: Component; snapshot: MapSnapshot; goals: ComponentGoal[] }) {
  const [goal, setGoal] = useState("");
  const [context, setContext] = useState<ReturnType<typeof assembleComponentSession> | null>(null);
  const origins = snapshot.origins.filter(origin => containsOrigin(component, origin));
  return <section aria-label="Scoped engineering work">
    <h3>Prepare scoped work</h3>
    {origins.length === 0 ? <p>No supported engineering origin is registered for this component.</p> :
      <ul>{origins.map(origin => <li key={origin.id}>
        <Link href={intakeHref(origin, component.id)} prefetch={false}>{origin.executable ? "Open scoped intake" : "Open handoff intake"} · {origin.id}</Link>
      </li>)}</ul>}
    {origins.length > 0 && !origins.some(origin => origin.executable) && <p>Current execution policy does not cover this component. Its existing intake can save a non-runnable handoff.</p>}
    <details><summary>Preview session context</summary>
      <form onSubmit={event => {
        event.preventDefault();
        setContext(assembleComponentSession({ sessionId: crypto.randomUUID(), goal, componentIds: [component.id] }, {
          revision: snapshot.registry.revision, writable: snapshot.notesAllowed, linkedWork: goals, registry: snapshot.registry,
        }));
      }}>
        <label>Session goal<input value={goal} required maxLength={850} onChange={event => { setGoal(event.target.value); setContext(null); }} /></label>
        <button type="submit" disabled={!goal.trim()}>Prepare context</button>
      </form>
      {context && <div className={styles.notice}>
        <p>Knowledge read · {component.name}, related work and Brain references</p>
        <p>Knowledge write · {context.knowledgeWrite ? "Component notes" : "No write access"}</p>
        <p>Source revision · {context.pinned.repository ?? "Unavailable"}</p>
        <p>Execution authority requires separate goal approval.</p>
        <details><summary>Session context JSON</summary><pre>{JSON.stringify(context, null, 2)}</pre></details>
      </div>}
    </details>
  </section>;
}

function OperationalObservations({ id }: { id: string }) {
  const [metrics, setMetrics] = useState<MetricResult[] | null>(null);
  const [status, setStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  async function read() {
    setStatus("loading");
    try {
      const response = await fetch("/api/internal/living-map/nodes/" + encodeURIComponent(id) + "/metrics?days=7", { cache: "no-store" });
      if (!response.ok) throw new Error();
      const data = await response.json();
      setMetrics(data.metrics);
      setStatus("ready");
    } catch { setStatus("error"); }
  }
  return <section><h3>Operational observations</h3>
    <button type="button" disabled={status === "loading"} onClick={() => void read()}>Read 7-day observations</button>
    {status === "idle" && <p>No operational read in this view.</p>}
    {status === "loading" && <p role="status">Reading observations…</p>}
    {status === "error" && <p role="status">{metrics ? "Refresh failed. The displayed observations are stale." : "Operational observations are unavailable."}</p>}
    {metrics?.length === 0 && <p>No operational metric is defined for this component.</p>}
    {metrics?.map(metric => <details key={metric.id}><summary>{metric.title} · {metric.state === "ok" && status !== "error" ? "Observed" : status === "error" ? "Stale" : label(metric.state)}</summary>
      <p>{metric.value !== null && metric.state === "ok" ? metric.kind === "rate" ? formatRate(metric.value) : metric.value : "Value unavailable"}
        {" · Sample " + metric.sampleSize}</p>
      <p className={styles.meta}>{formatTime(metric.window.from)} to {formatTime(metric.window.to)}</p>
      <p className={styles.meta}>Operator aggregate · {metric.coverage.businesses} businesses</p>
      <p>Coverage sources · {metric.coverage.sources.map(item =>
        item.table + " (" + item.rowsLoaded + " read" + (item.truncated ? ", clipped" : "") + ")").join(", ") || "unavailable"}</p>
      {metric.reason && <p>{label(metric.reason)}</p>}
    </details>)}
  </section>;
}

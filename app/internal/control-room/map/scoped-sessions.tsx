"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { mapHref, type Component } from "@/lib/living-map/component-workspace";
import { decisionLabels, type BrainReadStatus, type Decision, type ProvenDecision, type TransitionPreview, type ScopedSession, type SessionView } from "@/lib/living-map/scoped-session";
import { goalHref } from "../goals/workspace-location";
import { formatTime, label } from "../control-room-model";
import styles from "./workspace.module.css";

const endpoint = "/api/internal/living-map/sessions";
const statusMessage: Record<string, string> = {
  not_found: "This session is unavailable for your account.",
  session_conflict: "The session changed in another client. Reload before saving your changes.",
  note_conflict: "The observation changed in another client. Review the saved version before editing again.",
  decision_changed: "The Brain could not verify the pinned wording. Review the authority before preparing a handoff.",
  decision_conflict: "The decision or the proposed revision has changed. Reload before continuing.",
  revalidation_required: "Review the pinned context before preparing an engineering handoff.",
  baseline_configuration_required: "An approved repository baseline is required to prepare a handoff.",
  scope_denied: "Your access does not cover this action or component.",
  invalid_command: "Check the entered details.",
  scope_unsupported: "This handoff has no approved engineering scope for the selected finding.",
  brain_connector_unconfigured: "A live Brain connection is unavailable. Saved context remains visible.",
  brain_sign_in_required: "The Brain connection expired. Renew the authorized read credential.",
  brain_permission_denied: "The Brain account does not have access to Chapter 08.",
  brain_temporarily_unavailable: "The Brain is temporarily unavailable. Saved context remains visible.",
  brain_refresh_conflict: "The Brain index just changed. Refresh to see the latest checked revision.",
};
const sessionLabels = { active: "Active", paused: "Paused", archived: "Archived" };
const activityLabels: Record<string, string> = {
  "session.created": "Session created", "decision.synchronized": "Authority revision verified", "decision.sync_failed": "Brain synchronization failed",
  "decision.superseded": "Decision superseded", note: "Observation saved", propose: "Decision drafted or proposed",
  submit_decision: "Submitted for founder approval", approve: "Founder approval recorded", pin: "Context reviewed",
  status: "Session status changed", attach_note: "Observation attached", attach_goal: "Goal attached", attach_finding: "Finding attached",
  edit: "Session updated", "engineering.handoff": "Scoped engineering handoff prepared",
  "engineering.transition": "Separate engineering goal approved", authorize_brain_write: "Exact Brain write authorized",
};

export const sessionHref = (component: string, session: string) => mapHref(component, "map", "work") + "&session=" + encodeURIComponent(session);

type Index = {
  brain: BrainReadStatus; indexed: ProvenDecision[];
  sessions: Pick<ScopedSession, "id" | "title" | "status" | "updated" | "components">[];
  decisions: Pick<Decision, "id" | "sessionId" | "status" | "text" | "components" | "authority">[];
};

function BrainStatus({ status }: { status: BrainReadStatus }) {
  const message = status.connection === "direct" ? "Brain read verified"
    : status.connection === "connector_capture" ? "Verified Brain snapshot" : "Brain connection unavailable";
  return <p className={styles.meta}>{message}{status.checkedAt && " · Checked " + formatTime(status.checkedAt)}
    {status.connection !== "unavailable" && !status.sectionReady && " · Write section unavailable"}
    {status.unavailable.length > 0 && " · Some source records require review"}</p>;
}

function IndexedDecision({ item }: { item: ProvenDecision }) {
  return <details><summary>{item.indexed?.title ?? item.id}</summary>
    <p>{item.text}</p><p>{item.rationale}</p>
    {item.indexed && <p className={styles.meta}>{item.indexed.approval}</p>}
    {item.authority?.reference && <a href={item.authority.reference} target="_blank" rel="noreferrer">Open Brain evidence</a>}
    <p className={styles.meta}>Wording revision <code>{item.authority?.revision}</code></p>
  </details>;
}

export function SessionIndex({ component, area }: { component?: string; area: "map" | "improvements" | "history" }) {
  const [data, setData] = useState<Index | null>(null);
  const [failed, setFailed] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [failedRefresh, setFailedRefresh] = useState(false);
  async function checkBrain() {
    setRefreshing(true);
    setFailedRefresh(false);
    try {
      const result = await fetch(endpoint, { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "refresh_brain", key: crypto.randomUUID() }) });
      if (!result.ok) throw new Error();
      setRefresh(value => value + 1);
    } catch { setFailedRefresh(true); }
    finally { setRefreshing(false); }
  }
  useEffect(() => {
    const request = new AbortController();
    fetch(endpoint + (component ? "?component=" + encodeURIComponent(component) : ""), { cache: "no-store", signal: request.signal })
      .then(async response => {
        if (!response.ok) throw new Error();
        setData(await response.json());
        setFailed(false);
      }).catch(() => { if (!request.signal.aborted) setFailed(true); });
    return () => request.abort();
  }, [component, refresh]);
  const sessions = data?.sessions.filter(item => area !== "map" || item.status !== "archived") ?? [];
  const decisions = data?.decisions.filter(item => area !== "improvements" || !["approved", "superseded"].includes(item.status)) ?? [];
  return <section aria-label={area === "history" ? "Decision history" : "Scoped sessions"}>
    <h3>{area === "history" ? "Decision history" : area === "improvements" ? "Pending decisions and sessions" : "Scoped sessions"}</h3>
    {component && area === "map" && <Link href={sessionHref(component, "new")} prefetch={false}>Create session</Link>}
    {failed && <p role="status">The session ledger is unavailable.</p>}
    {data && area !== "improvements" && <>
      <BrainStatus status={data.brain} />
      {data.brain.refreshAvailable && <button type="button" disabled={refreshing} onClick={checkBrain}>Check Brain</button>}
      {failedRefresh && <p role="status">The Brain could not be reached. Displaying the last verified record.</p>}
      {data.indexed.map(item => <IndexedDecision key={item.id} item={item} />)}
    </>}
    {data && !sessions.length && <p className={styles.meta}>No sessions in this view.</p>}
    {sessions.length > 0 && <ul>{sessions.map(item => <li key={item.id}>
      <Link href={sessionHref(component ?? item.components[0], item.id)} prefetch={false}>{item.title}</Link> · {sessionLabels[item.status]}
    </li>)}</ul>}
    {decisions.length > 0 && <ul>{decisions.map(decision => <li key={decision.id}>
      <Link href={sessionHref(component ?? decision.components[0], decision.sessionId) + "#decision-" + decision.id} prefetch={false}>{decision.text}</Link>
      <small> · {decision.authority?.mode === "fixture" ? "Test fixture · " : ""}{decisionLabels[decision.status]}</small>
    </li>)}</ul>}
  </section>;
}

export function ScopedSessionPanel({ selection, selected, components }: {
  selection: string; selected: Component; components: Component[];
}) {
  const [view, setView] = useState<SessionView | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [transition, setTransition] = useState<TransitionPreview | null>(null);
  const [openedGoal, setOpenedGoal] = useState<string | null>(null);
  const newNote = useRef<string | null>(null);
  const newDecision = useRef<string | null>(null);
  const last = useRef<{ signature: string; key: string } | null>(null);
  const creating = selection === "new";
  useEffect(() => {
    if (creating) return;
    const request = new AbortController();
    fetch(endpoint + "?session=" + encodeURIComponent(selection), { cache: "no-store", signal: request.signal }).then(async response => {
      if (!response.ok) throw new Error(response.status === 404 ? "not_found" : "unavailable");
      setView(await response.json());
    }).catch(error => { if (!request.signal.aborted) setMessage(statusMessage[error.message] ?? "The session could not be loaded."); });
    return () => request.abort();
  }, [creating, selection, refresh]);

  async function command(action: string, input: object = {}) {
    if (busy) return;
    const signature = JSON.stringify({ action, input, session: selection, version: view?.session.version });
    if (last.current?.signature !== signature) last.current = { signature, key: crypto.randomUUID() };
    const key = last.current.key;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(endpoint, { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, input, key, session: creating ? key : selection, version: view?.session.version }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      last.current = null;
      if (data.transition) setTransition(data.transition);
      else if (data.goalId) {
        setTransition(null);
        setOpenedGoal(data.goalId);
        setRefresh(value => value + 1);
      } else {
        setView(data);
        if (creating) window.history.replaceState(null, "", sessionHref(selected.id, data.session.id));
      }
    } catch (error) {
      setMessage(statusMessage[error instanceof Error ? error.message : ""] ?? "The request failed. Try again or refresh the session.");
      throw error;
    } finally { setBusy(false); }
  }

  const run = (action: string, input?: object) => { void command(action, input).catch(() => undefined); };
  async function submit(event: FormEvent<HTMLFormElement>, action: string, input: (data: FormData) => object, reset = false) {
    event.preventDefault();
    const form = event.currentTarget;
    try {
      await command(action, input(new FormData(form)));
      if (reset) form.reset();
      if (action === "note") newNote.current = null;
      if (action === "propose") {
        newDecision.current = null;
        form.closest("details")?.removeAttribute("open");
      }
    } catch { /* The command surfaces the failure. */ }
  }

  if (creating) return <div className={styles.columns}>
    <section className={styles.canvas}>
      <Link href={mapHref(selected.id, "map", "work")} prefetch={false}>Back to {selected.name}</Link>
      <article className={styles.card}>
        <h2>Create a scoped session</h2>
        <form onSubmit={event => submit(event, "create", data => ({
          title: data.get("title"), objective: data.get("objective"), components: data.getAll("components"),
          writable: data.get("canWrite") ? data.getAll("components") : [],
        }))}>
          <label>Session title<input name="title" required maxLength={100} /></label>
          <label>Objective<textarea name="objective" required maxLength={850} rows={3} /></label>
          <fieldset className={styles.scopeOptions}><legend>Selected areas</legend>
            {components.filter(item => item.kind === "module" || item.id === selected.id).map(item => <label key={item.id}>
              <input type="checkbox" name="components" value={item.id} defaultChecked={item.id === selected.id} />{item.name}
            </label>)}
          </fieldset>
          <label className={styles.choice}><input type="checkbox" name="canWrite" defaultChecked /> Allow notes and draft decisions in selected areas</label>
          <button type="submit" className={styles.primary} disabled={busy}>Save session</button>
        </form>
      </article>
      {message && <p role="alert" className={styles.notice}>{message}</p>}
    </section>
    <aside className={styles.inspector}><h2>Session context</h2><p>Selected areas determine the knowledge available in this session. Engineering execution requires separate approval.</p></aside>
  </div>;
  if (!view) return <p role="status" className={styles.status}>{message || "Loading session…"}</p>;
  const { session } = view;
  const active = session.status === "active";
  const canWrite = active && view.write.length > 0;
  const pin = (ids: string[]) => run("pin", { decisions: view.available.flatMap(item => ids.includes(item.id) && item.authority
    ? [{ id: item.id, revision: item.authority.revision }] : []) });
  const needsApproval = view.decisions.find(item => item.status === "awaiting_approval");
  const hasPending = view.decisions.some(item => ["sync_failed", "sync_pending"].includes(item.status));
  const next = needsApproval ? "Founder approval required" : hasPending ? "Brain synchronization needs attention"
    : view.changed.length ? "Review updated context" : "Ready for review";
  return <div className={styles.columns}>
    <section className={styles.canvas} aria-label="Scoped session">
      <div className={styles.controls}>
        <Link href={mapHref(selected.id, "map", "work")} prefetch={false}>Back to {selected.name}</Link>
        <button type="button" onClick={() => setRefresh(value => value + 1)}>Refresh session</button>
        {view.founder && session.status !== "archived" && <>
          <button disabled={busy} type="button" onClick={() => run("status", { status: active ? "paused" : "active" })}>{active ? "Pause" : "Resume"}</button>
          <button disabled={busy} type="button" onClick={() => run("status", { status: "archived" })}>Archive</button>
        </>}
      </div>
      {message && <p role="alert" className={styles.notice}>{message}</p>}
      <article className={styles.card}>
        <div className={styles.chips}><span>{sessionLabels[session.status]}</span><span>{next}</span></div>
        <h2>{session.title}</h2><p>{session.objective}</p>
        <p className={styles.meta}>{view.components.map(item => item.name).join(", ")} · Last activity {formatTime(view.activity[0]?.at ?? session.updated)}</p>
        {view.founder && active && <details><summary>Edit objective and access</summary>
          <form key={session.version} onSubmit={event => submit(event, "edit", data => ({
            title: data.get("title"), objective: data.get("objective"),
            components: data.getAll("components"), writable: data.getAll("writable"),
            participants: String(data.get("participants")).split(/[,\s]+/).filter(Boolean),
          }))}>
            <label>Session title<input name="title" defaultValue={session.title} required maxLength={100} /></label>
            <label>Objective<textarea name="objective" defaultValue={session.objective} required maxLength={850} /></label>
            <fieldset className={styles.scopeOptions}><legend>Selected areas</legend>
              {components.filter(item => item.kind === "module" || session.components.includes(item.id)).map(item => <label key={item.id}>
                <input type="checkbox" name="components" value={item.id} defaultChecked={session.components.includes(item.id)} />{item.name}
              </label>)}</fieldset>
            <fieldset className={styles.scopeOptions}><legend>Knowledge write access</legend>
              {components.filter(item => item.kind === "module" || session.components.includes(item.id)).map(item => <label key={item.id}>
                <input type="checkbox" name="writable" value={item.id} defaultChecked={session.writable.includes(item.id)} />{item.name}
              </label>)}</fieldset>
            <label>Authorized principals<input name="participants" defaultValue={session.participants.join(", ")} /></label>
            <button disabled={busy}>Save changes</button>
          </form>
        </details>}
      </article>
      <h2>Working notes</h2>
      {view.notes.map(note => <article key={note.id} id={"note-" + note.id} className={styles.card}><p className={styles.noteText}>{note.text}</p>
        <p className={styles.meta}>Observation · {formatTime(note.updatedAt)}</p>
        {view.write.includes(note.component) && <details><summary>Edit observation</summary>
          <form key={note.version} onSubmit={event => submit(event, "note", data => ({
            id: note.id, component: note.component, expectedVersion: note.version, text: data.get("text"), status: note.status,
          }))}>
            <label>Observation<textarea name="text" required maxLength={2000} defaultValue={note.text} /></label>
            <button disabled={busy}>Save observation</button>
          </form>
        </details>}
      </article>)}
      {!view.notes.length && <p className={styles.meta}>No observations saved yet.</p>}
      {canWrite && <article className={styles.card}><form onSubmit={event => submit(event, "note", data => ({
        id: (newNote.current ??= crypto.randomUUID()), component: data.get("component"), expectedVersion: 0, text: data.get("text"),
      }), true)}>
        <label>Add note<textarea name="text" required maxLength={2000} rows={2} /></label>
        <label>Component<select name="component" defaultValue={view.write.includes(selected.id) ? selected.id : view.write[0]}>
          {view.components.filter(item => view.write.includes(item.id)).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>
        <button type="submit" disabled={busy}>Save note</button>
      </form></article>}
      <h2>Decisions</h2>
      {view.decisions.map(decision => <article key={decision.id} id={"decision-" + decision.id} className={styles.card}>
        <div className={styles.chips}><span>{decision.authority?.mode === "fixture" ? "Test fixture · " : ""}{decisionLabels[decision.status]}</span></div>
        <h3>{decision.text}</h3><p>{decision.rationale}</p>
        {decision.previous && <p className={styles.meta}>Supersedes an earlier decision revision.</p>}
        {decision.status === "awaiting_approval" && !decision.previous &&
          view.available.some(item => item.components.some(component => decision.components.includes(component))) &&
          <p className={styles.meta}>Other approved decisions cover this area. Review their wording before approval.</p>}
        {decision.syncError && <p role="status">The Brain did not confirm this revision. The approval and wording are saved.</p>}
        {decision.approval && <p className={styles.meta}>Founder approval recorded {formatTime(decision.approval.at)}.</p>}
        {(decision.authority || decision.criteria.length > 0 || decision.evidence.length > 0 || decision.discussion.length > 0) &&
          <details><summary>Approval and source evidence</summary>
            {decision.authority && <>
              {decision.authority.reference && <a href={decision.authority.reference} target="_blank" rel="noreferrer">Open Brain source</a>}
              <p>Verified revision <code>{decision.authority.revision}</code></p>
            </>}
            {(decision.sources ?? []).map(source => <p key={source.id}><a href={"#note-" + source.id}>Source observation</a> · Version {source.version}</p>)}
            {decision.criteria.length > 0 && <ul>{decision.criteria.map(item => <li key={item}>{item}</li>)}</ul>}
            {[...new Set([...decision.evidence, ...decision.discussion])].map(item =>
              <p key={item}><a href={item} rel="noreferrer" target="_blank">{item}</a></p>)}
          </details>}
        <div className={styles.controls}>
          {active && (decision.status === "proposed" || decision.status === "draft") &&
            <button disabled={busy} onClick={() => run("submit_decision", { id: decision.id, version: decision.version })}>Submit for approval</button>}
          {active && view.founder && decision.status === "awaiting_approval" &&
            <details><summary>Review exact wording for approval</summary>
              <p>{decision.text}</p>
              <button type="button" className={styles.primary} disabled={busy}
                onClick={() => run("approve", { id: decision.id, version: decision.version })}>Approve exact revision</button>
            </details>}
          {active && view.founder && ["sync_pending", "sync_failed"].includes(decision.status) && decision.approval?.authority === "brain" &&
            !decision.writeAuthorization && <details><summary>Review exact Brain write</summary>
              <p>{decision.text}</p>
              <p>Confirm UPD-01 review of the affected Brain records before authorizing this exact revision in Chapter 08.</p>
              <button disabled={busy} onClick={() => run("authorize_brain_write", { id: decision.id, version: decision.version })}>Authorize exact Brain write</button>
            </details>}
          {active && view.founder && ["sync_pending", "sync_failed"].includes(decision.status) &&
            (decision.approval?.authority === "fixture" || decision.writeAuthorization) &&
            <button disabled={busy} onClick={() => run("sync", { id: decision.id })}>Retry Brain synchronization</button>}
          {active && view.founder && decision.status === "approved" && !session.decisions.some(ref => ref.id === decision.id) &&
            <button disabled={busy} onClick={() => pin([...session.decisions.map(ref => ref.id), decision.id])}>Attach approved revision</button>}
        </div>
      </article>)}
      {canWrite && <article className={styles.card}><details><summary>Propose decision</summary>
        <form onSubmit={event => submit(event, "propose", data => {
          const previous = view.available.find(item => item.id === data.get("previous"));
          return { id: (newDecision.current ??= crypto.randomUUID()), text: data.get("wording"), rationale: data.get("rationale"),
            criteria: String(data.get("criteria")).split("\n").map(value => value.trim()).filter(Boolean),
            components: previous?.components ?? [data.get("component")],
            ...(previous?.authority ? { previous: { id: previous.id, revision: previous.authority.revision } } : {}),
            discussion: data.get("discussion") ? [data.get("discussion")] : [], evidence: data.get("evidence") ? [data.get("evidence")] : [],
            notes: data.getAll("notes"), draft: Boolean(data.get("draft")) };
        }, true)}>
          <label>Proposed wording<textarea name="wording" required maxLength={1500} /></label>
          <label>Rationale<textarea name="rationale" required maxLength={900} /></label>
          <label>Acceptance criteria (one per line)<textarea name="criteria" maxLength={2800} /></label>
          <label>Component<select name="component">{view.components.filter(item => view.write.includes(item.id)).map(item =>
            <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          <label>Supporting evidence link<input type="url" name="evidence" maxLength={500} /></label>
          <label>Discussion link<input type="url" name="discussion" maxLength={500} /></label>
          {view.available.some(item => !item.indexed) && <label>Supersede approved decision<select name="previous"><option value="">New decision</option>
            {view.available.filter(item => !item.indexed).map(item => <option key={item.id} value={item.id}>{item.text}</option>)}</select></label>}
          {view.notes.length > 0 && <fieldset className={styles.scopeOptions}><legend>Source observations</legend>
            {view.notes.map(note => <label key={note.id}><input type="checkbox" name="notes" value={note.id} />{note.text.slice(0, 100)}</label>)}
          </fieldset>}
          <label className={styles.choice}><input name="draft" type="checkbox" /> Save as draft</label>
          <button disabled={busy}>Save proposed decision</button>
        </form>
      </details></article>}
      <h2>Linked engineering goals</h2>
      {!view.goals.length && <p className={styles.meta}>No goals linked.</p>}
      {openedGoal && <p role="status">Engineering handoff saved. Execution remains locked.</p>}
      {view.goals.map(goal => <article key={goal.id} className={styles.card}>
        <h3><Link href={goalHref(goal.id, selected.id)} prefetch={false}>{goal.title}</Link></h3>
        <p>{goal.promotedFrom ? "Separately approved engineering goal" : goal.context ? "Scoped engineering handoff" : label(goal.status)}</p>
        {active && view.founder && goal.stage === "handoff" && goal.status === "paused" && view.findings.length > 0 &&
          !view.goals.some(item => item.promotedFrom === goal.id) && <details><summary>Review engineering transition</summary>
            <form onSubmit={event => submit(event, "preview_transition", data => ({ handoff: goal.id, finding: data.get("finding") }))}>
              <label>Attached engineering finding<select name="finding">{view.findings.map(item =>
                <option key={item.id} value={item.id}>{item.id} · {item.title}</option>)}</select></label>
              <button disabled={busy || view.changed.length > 0}>Check engineering scope</button>
            </form>
            {transition?.handoff === goal.id && <>
              <p>Existing engineering scope and required verification</p>
              <ul>{transition.paths.map(path => <li key={path}><code>{path}</code></li>)}</ul>
              <p>Checks {transition.checks.join(", ")}</p>
              <details><summary>Baseline evidence</summary><code>{transition.baseline}</code></details>
              <button type="button" disabled={busy || view.changed.length > 0}
                onClick={() => run("approve_transition", { handoff: goal.id, finding: transition.finding, digest: transition.digest })}>
                Approve separate engineering goal
              </button>
            </>}
          </details>}
        {goal.context && <details><summary>Planning context</summary>
          <p>Baseline <code>{goal.context.repository}</code></p>
          <ul>{goal.context.decisions.map(item => <li key={item.id}>{item.text} <code>{item.authority?.revision}</code></li>)}</ul>
        </details>}
        {goal.candidate && <p>Candidate <code>{goal.candidate}</code> · {label(goal.verification ?? "Verification unavailable")}</p>}
        {goal.integrated && <p>Integrated revision <code>{goal.integrated}</code></p>}
      </article>)}
      {view.founder && active && <details><summary>Attach a finding, goal or component observation</summary>
        <form onSubmit={event => submit(event, "attach_finding", data => ({ id: data.get("reference") }), true)}>
          <label>Finding ID<input name="reference" placeholder="TF-…" required /></label><button disabled={busy}>Attach finding</button>
        </form>
        <form onSubmit={event => submit(event, "attach_goal", data => ({ id: data.get("reference") }), true)}>
          <label>Existing goal ID<input name="reference" required /></label><button disabled={busy}>Attach goal</button>
        </form>
        <form onSubmit={event => submit(event, "attach_note", data => ({ id: data.get("reference"), component: data.get("component") }), true)}>
          <label>Existing observation ID<input name="reference" required /></label>
          <label>Component<select name="component">{view.components.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          <button disabled={busy}>Attach observation</button>
        </form>
      </details>}
      <h2>Recent activity</h2>
      <ol aria-label="Session activity">{view.activity.map((item, index) => <li key={item.at + item.action + index}>
        {activityLabels[item.action] ?? label(item.action)} <small>· {formatTime(item.at)}</small>
      </li>)}</ol>
      <p><Link href={mapHref(selected.id, "history")} prefetch={false}>Return to History</Link></p>
    </section>
    <aside aria-label="Session context" className={styles.inspector}>
      <h2>Session context</h2>
      <section><h3>Next action</h3>
        <p>{view.changed.length ? "Review the changed context before preparing engineering work."
          : view.decisions.some(item => item.status === "awaiting_approval") ? "Review the exact proposal wording."
          : view.decisions.some(item => item.status === "sync_pending" || item.status === "sync_failed")
            ? "Review Brain synchronization for the approved decision."
            : view.decisions.some(item => item.status === "approved" && !session.decisions.some(ref => ref.id === item.id))
              ? "Attach the approved revision to this session."
              : view.goals.length ? "Review the saved engineering scope and authorization."
                : "Save an observation or prepare a scoped handoff."}</p>
      </section>
      <section><h3>Brain connection</h3>
        <BrainStatus status={view.brain} />
        {view.founder && view.brain.refreshAvailable && <button disabled={busy} onClick={() => run("refresh_brain")}>Check Brain</button>}
        {view.available.filter(item => item.indexed).map(item => <IndexedDecision key={item.id} item={item} />)}
      </section>
      <section><h3>Can read</h3><div className={styles.chips}>{view.components.map(item => <span key={item.id}>{item.name}</span>)}</div></section>
      <section><h3>Can edit in this session</h3><p>{view.write.length
        ? "Observations and proposed decisions in " + view.components.filter(item => view.write.includes(item.id)).map(item => item.name).join(", ")
        : "Read only"}</p></section>
      <section><h3>Engineering authority</h3><p>No execution authority. Code changes require a separate approved engineering plan.</p></section>
      <section><h3>Pinned context</h3>
        <p>{session.pinned.decisions.length ? session.pinned.decisions.length + " accepted revision(s)" : "No accepted decision revisions attached."}</p>
        {session.pinned.decisions.map(item => <p key={item.id}>{item.text}</p>)}
        <details><summary>Repository and verification evidence</summary>
          <p>{session.pinned.repository ? <code>{session.pinned.repository}</code> : "Repository revision unavailable"}</p>
          {session.pinned.evidence.length > 0
            ? <ul>{session.pinned.evidence.map((item, index) => <li key={item.id + index}>{item.id} · {item.result} · {item.freshness} <code>{item.revision}</code></li>)}</ul>
            : <p>No revision-bound verification recorded for these components.</p>}
          {session.pinned.verification.length > 0 && <ul>{session.pinned.verification.map((item, index) => <li key={index}>{item}</li>)}</ul>}
        </details>
        {view.findings.map(item => <p key={item.id}>{item.id} · {item.title}</p>)}
      </section>
      {view.changed.length > 0 && <div className={styles.contextWarning}>
        <strong>Context update available</strong><ul>{view.changed.map(item => <li key={item.id}>{item.reason}</li>)}</ul>
      </div>}
      {view.founder && active && (view.available.length > 0 || view.changed.length > 0) &&
        <details><summary>Review and pin context</summary>
          <form key={session.version} onSubmit={event => {
            event.preventDefault();
            pin(new FormData(event.currentTarget).getAll("accepted").map(String));
          }}>
            {view.available.map(item => <label key={item.id} className={styles.choice}>
              <input type="checkbox" name="accepted" value={item.id} defaultChecked={session.decisions.some(ref => ref.id === item.id)} />{item.text}
            </label>)}
            <button disabled={busy}>Pin reviewed context</button>
          </form>
        </details>}
      {view.sync === "unconfigured" && <p className={styles.notice}>The Brain connector is unavailable. Founder approval can be recorded and verified after synchronization is restored.</p>}
      {view.sync === "fixture" && <p className={styles.notice}>Test fixture authority. The live Threadflo Brain is disconnected.</p>}
      {view.founder && active && <>
        <button type="button" className={styles.primary} onClick={() => run("handoff")} disabled={busy || view.changed.length > 0}>Prepare engineering handoff</button>
        <p className={styles.meta}>Creates a goal record for review. Model calls are disabled.</p>
      </>}
    </aside>
  </div>;
}

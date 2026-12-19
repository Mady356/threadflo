"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { mapHref, type Component, type ComponentNote } from "@/lib/living-map/component-workspace";
import { sessionDraft } from "@/lib/living-map/work-queue";
import { journeyByComponent } from "@/lib/living-map/journeys";
import { decisionStatusLabel, type BrainReadStatus, type Decision, type DecisionHistory, type DecisionSummary, type ProvenDecision, type TransitionPreview, type ScopedSession, type SessionView } from "@/lib/living-map/scoped-session";
import { MapDialog } from "./map-dialog";
import { itemType } from "./directory-model";
import { areaName } from "./map-model";
import { goalHref } from "../goals/workspace-location";
import { formatTime, label } from "../control-room-model";
import styles from "./workspace.module.css";
import side from "./sidebar-notes.module.css";

const endpoint = "/api/internal/living-map/sessions";
const statusMessage: Record<string, string> = {
  not_found: "This session is unavailable for your account.",
  session_conflict: "The session changed in another client. Reload before saving your changes.",
  note_conflict: "The observation changed in another client. Review the saved version before editing again.",
  decision_changed: "The wording changed or could not be verified. Refresh and review the current record before continuing.",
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
  assign: "Agent assignment changed", "session.created": "Session created", "decision.synchronized": "Authority revision verified", "decision.sync_failed": "Brain synchronization failed",
  "decision.superseded": "Decision superseded", note: "Observation saved", propose: "Decision drafted or proposed",
  submit_decision: "Submitted for founder approval", approve: "Founder approval recorded", pin: "Context reviewed",
  status: "Session status changed", attach_note: "Observation attached", attach_goal: "Goal attached", attach_finding: "Finding attached",
  edit: "Session updated", record_output: "Output saved", propose_goal_change: "Goal wording proposed", "engineering.handoff": "Scoped engineering handoff prepared",
  "engineering.transition": "Separate engineering goal approved", authorize_brain_write: "Exact Brain write authorized",
};

export const sessionHref = (component: string, session: string) => mapHref(component, "map", "work") + "&session=" + encodeURIComponent(session);
export type SessionFocus = "goal" | "assessment" | "audit";
const criteriaFrom = (value: FormDataEntryValue | null) => String(value ?? "").split("\n").map(line => line.trim()).filter(Boolean);

type Index = {
  brain: BrainReadStatus; indexed: ProvenDecision[];
  sessions: (Pick<ScopedSession, "id" | "title" | "objective" | "status" | "updated" | "components"> & { writable?: string[] })[];
  outputs?: NonNullable<ScopedSession["outputs"]>;
  decisions: DecisionSummary[];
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

export function useSessionIndex(component: string | undefined, enabled: boolean, refresh: number | string = 0) {
  const [data, setData] = useState<Index | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    const request = new AbortController();
    fetch(endpoint + (component ? "?component=" + encodeURIComponent(component) : ""), { cache: "no-store", signal: request.signal })
      .then(async response => {
        if (!response.ok) throw new Error();
        const result = await response.json();
        if (!request.signal.aborted) { setData(result); setFailed(false); }
      }).catch(() => { if (!request.signal.aborted) setFailed(true); });
    return () => request.abort();
  }, [component, enabled, refresh]);
  return { data, failed };
}

type HistoryState = DecisionHistory & { component: string; pending: boolean; failed: boolean };

export function useDecisionHistory(component: string, enabled: boolean) {
  const [state, setState] = useState<HistoryState | null>(null);
  const inFlight = useRef<AbortController | null>(null);
  const load = useCallback(async (cursor: string | null = null) => {
    if (!enabled || (cursor && inFlight.current)) return;
    const request = new AbortController();
    inFlight.current?.abort();
    inFlight.current = request;
    setState(previous => ({ component, next: cursor, pending: true, failed: false,
      decisions: cursor && previous?.component === component ? previous.decisions : [] }));
    const query = new URLSearchParams({ history: cursor ?? "first" });
    if (component) query.set("component", component);
    try {
      const response = await fetch(endpoint + "?" + query, { cache: "no-store", signal: request.signal });
      if (!response.ok) throw new Error();
      const page: DecisionHistory = await response.json();
      if (!request.signal.aborted) setState(previous => ({
        component, next: page.next, pending: false, failed: false,
        decisions: cursor && previous?.component === component
          ? [...new Map([...previous.decisions, ...page.decisions].map(item => [item.id, item])).values()] : page.decisions,
      }));
    } catch {
      if (!request.signal.aborted) setState(previous => previous && { ...previous, pending: false, failed: true });
    } finally {
      if (inFlight.current === request) inFlight.current = null;
    }
  }, [component, enabled]);

  useEffect(() => {
    void load();
    return () => inFlight.current?.abort();
  }, [load]);

  const current = enabled && state?.component === component ? state : null;
  return { decisions: current?.decisions ?? [], next: current?.next, failed: current?.failed,
    pending: current?.pending, loadMore: () => load(current?.next) };
}

export function SessionIndex({ component, area }: { component?: string; area: "map" | "improvements" | "history" }) {
  const [refresh, setRefresh] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [failedRefresh, setFailedRefresh] = useState(false);
  const { data, failed } = useSessionIndex(component, true, refresh);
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
      <small> · {decisionStatusLabel(decision)}</small>
    </li>)}</ul>}
  </section>;
}

function DiscussionPrompt({ session, component }: { session: string; component: string }) {
  const [copied, setCopied] = useState("");
  const prompt = [
    "For this discussion only, use the scoped Living Map connection to read session " + session + ".",
    "Check its objective and permissions. Limit capture to " + component + ".",
    "If the connection offers add_note and this component is explicitly writable, save new observations, ideas and questions as short typed notes. Reuse existing notes.",
    "Ask before proposing a goal or rating. Show me the exact decision wording and wait for me to request founder review.",
    "For a new confirmed decision use capture_for_review if available. For an existing draft use submit_for_founder_approval with its ID. Never duplicate an existing proposal.",
    "Link relevant notes. Read the session back and report the saved ID and status. Never approve, publish or execute.",
    "If the connection is read-only, unavailable or outside scope, leave the suggested wording in chat and do not write.",
  ].join(" ");
  return <details>
    <summary>Continue this discussion in ChatGPT</summary>
    <p>With a writable connection, ChatGPT can send a decision to Overview after you confirm the wording. Read-only HQ can suggest wording in chat.</p>
    <label>Discussion prompt<textarea readOnly rows={4} value={prompt} onFocus={event => event.target.select()} /></label>
    <button type="button" onClick={async () => {
      try { await navigator.clipboard.writeText(prompt); setCopied("Prompt copied."); }
      catch { setCopied("Select the prompt above to copy it manually."); }
    }}>Copy prompt</button>
    <p role="status">{copied}</p>
  </details>;
}

type NoteChoice = { id: string; component: string; expectedVersion: number };

function SessionNotes({ component, choices, change, busy }: {
  component: string; choices: NoteChoice[]; change: (choices: NoteChoice[]) => void; busy: boolean;
}) {
  const [version, reload] = useState(0);
  const [page, setPage] = useState<{ notes: ComponentNote[]; more: boolean } | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const request = new AbortController();
    fetch("/api/internal/living-map/notes?component=" + encodeURIComponent(component), { signal: request.signal, cache: "no-store" })
      .then(async response => {
        if (!response.ok) throw new Error();
        const { notes, more }: { notes: ComponentNote[]; more: boolean } = await response.json();
        if (!request.signal.aborted) setPage({ notes: notes.filter(n => n.component === component && n.status === "open"), more });
      }).catch(() => { if (!request.signal.aborted) setFailed(true); });
    return () => request.abort();
  }, [component, version]);

  return <details className={side.picker}>
    <summary>Include notes {choices.length ? "(" + choices.length + " selected)" : "(optional)"}</summary>
    {failed ? <p role="status">Notes are unavailable. You can still start a session without them.</p>
      : !page ? <p role="status">Loading notes…</p>
      : !page.notes.length ? <p>{page.more ? "No open notes among the newest 50." : "No open notes yet."}</p> : <>
        <p>Session participants can read the notes you select, including later edits.</p>
        {page.more && <p>Showing open notes from the newest 50.</p>}
        {page.notes.map(({ id, version, text }) => {
          const checked = choices.some(choice => choice.id === id);
          return <label key={id} className={side.choice}>
            <input type="checkbox" checked={checked} disabled={busy || (!checked && choices.length >= 40)}
              onChange={() => change(checked ? choices.filter(choice => choice.id !== id)
                : [...choices, { id, component, expectedVersion: version }])} />
            <span>{text}</span>
          </label>;
        })}
        {choices.length >= 40 && <p role="status">You can select up to 40 notes.</p>}
      </>}
    {(page || failed) && <button type="button" className={side.reload} disabled={busy} onClick={() => {
      change([]); setPage(null); setFailed(false); reload(value => value + 1);
    }}>Reload notes{choices.length > 0 && " and clear selection"}</button>}
  </details>;
}

export function ScopedSessionPanel({ agents = [], revised, selection, selected, components, close, focus, backToMap }: {
  agents?: string[]; revised?: boolean; selection: string; selected: Component; components: Component[]; close?: () => void; focus?: SessionFocus; backToMap?: boolean;
}) {
  const [view, setView] = useState<SessionView | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [transition, setTransition] = useState<TransitionPreview | null>(null);
  const [openedGoal, setOpenedGoal] = useState<string | null>(null);
  const newNote = useRef<string | null>(null);
  const newDecision = useRef<string | null>(null);
  const newAssessment = useRef<string | null>(null);
  const newGoalChange = useRef<string | null>(null);
  const newOutput = useRef<string | null>(null);
  const [score, setScore] = useState(1);
  const last = useRef<{ signature: string; key: string } | null>(null);
  const settings = useRef<HTMLDetailsElement>(null);
  const editor = useRef<HTMLDetailsElement>(null);
  const creating = selection === "new";
  const draft = creating && focus === "audit" ? sessionDraft(selected.id) : undefined;
  const fromBrief = creating && backToMap && Boolean(draft || journeyByComponent[selected.id]);
  const [assignee, setAssignee] = useState("");
  const displayName = (backToMap && journeyByComponent[selected.id]?.name) || areaName(selected);
  const [choices, setChoices] = useState<NoteChoice[]>([]);
  const [objective, setObjective] = useState(draft?.objective ?? (focus === "goal" ? "Review the goal for " + displayName : ""));
  const focused = useRef(false);
  useEffect(() => {
    if (!view) return;
    if (/^#(?:decision|output)-/.test(location.hash)) {
      document.getElementById(location.hash.slice(1))?.scrollIntoView({ block: "nearest" });
    } else if (focus && !focused.current) {
      document.getElementById("session-focus-" + focus)?.scrollIntoView({ block: "nearest" });
      focused.current = true;
    }
  }, [view, focus]);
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
        if (creating) window.history.replaceState(null, "", sessionHref(selected.id, data.session.id) + (backToMap ? "&explore=1" : "") + (focus ? "&focus=" + focus : ""));
      }
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      if ((action === "assign" || (action === "create" && assignee)) && code === "scope_denied") {
        setMessage("Check the agent’s current access and any selected notes. Nothing was assigned.");
      } else if (action === "create" && choices.length && code === "note_conflict") {
        setMessage("A selected note changed or closed. Reload notes and select again.");
      } else if (action === "create" && choices.length && code === "scope_denied") {
        setMessage("A note may contain private information or be outside this session. Deselect it and try again.");
      } else setMessage(statusMessage[code] ?? "The request failed. Try again or refresh the session.");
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
      if (action === "record_output") {
        newOutput.current = null;
        form.closest("details")?.removeAttribute("open");
      }
      if (action === "propose_goal_change") {
        newGoalChange.current = null;
        form.closest("details")?.removeAttribute("open");
      }
      if (action === "propose_assessment") {
        newAssessment.current = null;
        setScore(1);
        form.closest("details")?.removeAttribute("open");
      }
      if (action === "propose") {
        newDecision.current = null;
        form.closest("details")?.removeAttribute("open");
      }
    } catch { /* The command surfaces the failure. */ }
  }

  if (creating) return <MapDialog label="Start session" close={close ?? (() => undefined)}>
    <span className={styles.eyebrow}>Scoped session</span>
    <h2>Start session</h2>
    <div className={styles.sessionScope}>
      <span className={styles.eyebrow}>Selected scope</span>
      <p>{itemType(selected)} / {displayName}</p>
    </div>
    <form className={styles.sessionDraft} onSubmit={event => {
      event.preventDefault();
      const goal = objective.trim();
      const completionCriteria = criteriaFrom(new FormData(event.currentTarget).get("completionCriteria"));
      if (goal) run("create", { title: goal.slice(0, 100), objective: goal, completionCriteria, components: [selected.id], writable: [selected.id],
        ...(assignee && { assignee }),
        ...(fromBrief && choices.length > 0 && { notes: choices }) });
    }}>
      {draft && <p role="note">Draft from the 12 Dec audit. {revised && "The approved goal has changed. "}Check the current goal and evidence before saving.</p>}
      <label><span className={styles.eyebrow}>Session goal</span>
        <textarea required maxLength={850} placeholder="What would you like to verify?" value={objective}
          onChange={event => setObjective(event.target.value)} />
      </label>
      <label><span className={styles.eyebrow}>Completion criteria</span>
        <textarea name="completionCriteria" defaultValue={draft?.criteria.join("\n")} maxLength={2807} placeholder="What must the final output show? One criterion per line." rows={2} />
      </label>
      <label>Assign an agent
        <select value={assignee} disabled={busy} onChange={e => setAssignee(e.target.value)}>
          <option value="">Unassigned</option>
          {agents.map(agent => <option key={agent} value={agent}>{agent.slice(7)}</option>)}
          {assignee && !agents.includes(assignee) && <option disabled value={assignee}>Access unavailable</option>}
        </select>
      </label>
      <p className={styles.meta}>{assignee ? "Saving shares the session, selected notes and later edits with this agent. No run starts."
        : agents.length ? "Only agents with write access to this component are listed." : "No eligible agent is configured. You can save this session unassigned."}</p>
      {fromBrief && <SessionNotes key={selected.id} component={selected.id} choices={choices} busy={busy}
        change={next => { setChoices(next); setMessage(""); }} />}
      {message && <p role="alert">{message}</p>}
      <div className={styles.dialogActions}>
        <button type="button" onClick={close}>Cancel</button>
        <button type="submit" className={styles.primary} disabled={busy || !objective.trim() || Boolean(assignee && !agents.includes(assignee))}>Save session</button>
      </div>
    </form>
  </MapDialog>;
  if (!view) return <p role="status" className={styles.status}>{message || "Loading session…"}</p>;
  const { session } = view;
  const active = session.status === "active";
  const canWrite = active && view.write.length > 0;
  const selectedContext = view.components.find(item => item.id === selected.id);
  const assessmentGoal = selectedContext?.goal;
  const assessmentGoalRevision = selectedContext?.goalRevision;
  const canAssess = canWrite && view.write.includes(selected.id) && assessmentGoal;
  const pin = (ids: string[]) => run("pin", { decisions: view.available.flatMap(item => ids.includes(item.id) && item.authority
    ? [{ id: item.id, revision: item.authority.revision }] : []) });
  const needsApproval = view.decisions.find(item => item.status === "awaiting_approval");
  const hasPending = view.decisions.some(item => ["sync_failed", "sync_pending"].includes(item.status));
  const next = needsApproval ? "Founder approval required" : hasPending ? "Brain synchronization needs attention"
    : view.changed.length ? "Review updated context" : "Ready for review";
  return <div className={styles.columns}>
    <section className={styles.canvas} aria-label="Scoped session">
      <div className={styles.sessionBar}>
        <Link className={styles.backLink} href={mapHref(selected.id) + (backToMap ? "&explore=1" : "")} prefetch={false}>‹ &nbsp;Back to {backToMap ? displayName : selected.name}</Link>
        <span className={styles.pill}>{sessionLabels[session.status]} · {next}</span>
      </div>
      {message && <p role="alert" className={styles.notice}>{message}</p>}
      <article className={styles.card + " " + styles.sessionTitle}>
        <h2>{session.title}</h2><p>{session.objective}</p>
        {session.assignee && <p className={styles.meta}>Assigned to {session.assignee.slice(7)}
          {view.eligibleAgents && !view.eligibleAgents.includes(session.assignee) && " · Access unavailable"}</p>}
        {view.founder && active && view.eligibleAgents && (!!view.eligibleAgents.length || session.assignee) &&
          <details><summary>Manage assignment</summary>
            <form key={session.version} onSubmit={e => {
              e.preventDefault();
              const agent = String(new FormData(e.currentTarget).get("agent") || "");
              if (agent !== (session.assignee ?? "")) run("assign", { assignee: agent || null });
            }}>
              <label>Agent<select name="agent" defaultValue={session.assignee ?? ""}>
                <option value="">Unassigned</option>
                {session.assignee && !view.eligibleAgents.includes(session.assignee) &&
                  <option value={session.assignee}>Access unavailable</option>}
                {view.eligibleAgents.map(id => <option key={id} value={id}>{id.slice(7)}</option>)}
              </select></label>
              <p>Changing the assignment removes the previous agent from this session. The new agent can read the session history, linked notes and later edits. No run starts.</p>
              <button type="submit" disabled={busy}>Save assignment</button>
            </form>
          </details>}
        {active && view.write.includes(selected.id) && <DiscussionPrompt key={selected.id + session.id} session={session.id} component={selected.id} />}
        {Boolean(session.completionCriteria?.length) && <div>
          <h3>Completion criteria</h3><ul>{session.completionCriteria?.map(criterion => <li key={criterion}>{criterion}</li>)}</ul>
        </div>}
      </article>
      <section className={styles.card} aria-label="Session output">
        <h3>Output</h3>
        {!session.outputs?.length && <p>No output saved yet.</p>}
        {session.outputs?.map(output => <article key={output.id} id={"output-" + output.id} className={styles.hqOutput}>
          <h4>{output.title}</h4><p>{output.summary}</p>
          <p className={styles.meta}>Saved for review · {formatTime(output.recordedAt)}</p>
          {output.source && <a href={output.source} target="_blank" rel="noreferrer">Open source artifact</a>}
          <details><summary>Context at capture</summary>
            <p>Session goal · {output.target.objective}</p>
            {output.target.completionCriteria.length > 0 && <ul>{output.target.completionCriteria.map(criterion => <li key={criterion}>{criterion}</li>)}</ul>}
            {output.goal && <p>Item goal · {output.goal.text}</p>}
            {output.goal?.revision && <p>Goal revision <code>{output.goal.revision}</code></p>}
            {output.repository && <p>Source revision <code>{output.repository}</code></p>}
          </details>
        </article>)}
        {canWrite && view.write.includes(selected.id) && <details><summary className={styles.button}>Save session output</summary>
          <form onSubmit={event => submit(event, "record_output", data => ({
            id: (newOutput.current ??= crypto.randomUUID()), component: selected.id, title: data.get("title"),
            summary: data.get("summary"), source: data.get("source") || null,
          }), true)}>
            <label>Output title<input name="title" maxLength={100} required /></label>
            <label>Result to review<textarea name="summary" maxLength={900} required /></label>
            <label>Artifact link<input type="url" name="source" maxLength={500} /></label>
            <button disabled={busy}>Save output</button>
          </form>
        </details>}
      </section>
      <section className={styles.card} aria-label="Working context">
        <p className={styles.meta}>What we know</p>
        <h3>Approved direction</h3>
        {session.pinned.decisions.length ? session.pinned.decisions.map(item => <p key={item.id}>{item.text}</p>)
          : <p>No approved decision is attached to this session.</p>}
        <div className={styles.divider} />
        <h3>Observations and open questions</h3>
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
        {canWrite && <details><summary className={styles.button}>Add observation</summary><form onSubmit={event => submit(event, "note", data => ({
          id: (newNote.current ??= crypto.randomUUID()), component: data.get("component"), expectedVersion: 0, text: data.get("text"),
        }), true)}>
          <label>Add note<textarea name="text" placeholder="What did you observe or want to investigate?" required maxLength={2000} rows={2} /></label>
          <label>Component<select name="component" defaultValue={view.write.includes(selected.id) ? selected.id : view.write[0]}>
            {view.components.filter(item => view.write.includes(item.id)).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select></label>
          <button type="submit" disabled={busy}>Save note</button>
        </form></details>}
      </section>
      <section className={styles.card} aria-label="Decision proposals">
        <p className={styles.meta}>Decision proposal</p>
        {!view.decisions.length && <h3>No new decision is pending approval.</h3>}
        {view.decisions.map(decision => <article key={decision.id} id={"decision-" + decision.id} className={styles.card}>
          <div className={styles.chips}><span>{decisionStatusLabel(decision)}</span></div>
          <h3>{decision.text}</h3><p>{decision.rationale}</p>
          {decision.assessment && <div>
            <p>Goal · {decision.assessment.goal}</p>
            <p>{decision.assessment.milestone ? "Next milestone · " + decision.assessment.milestone : "Goal met."}</p>
          </div>}
          {decision.goalChange && <p>Current wording at proposal · {decision.goalChange.previousGoal.text}</p>}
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
              <details><summary>{decision.assessment ? "Review exact assessment for approval" :
                decision.goalChange ? "Review exact goal wording for approval" : "Review exact wording for approval"}</summary>
                <p>{decision.text}</p>
                {decision.goalChange && <p>{decision.rationale}</p>}
                {decision.assessment && <>
                  <p>Goal · {decision.assessment.goal}</p><p>{decision.rationale}</p>
                  <ul>{decision.evidence.map(url => <li key={url}><a href={url} target="_blank" rel="noreferrer">{url}</a></li>)}</ul>
                  <p>{decision.assessment.milestone ? "Next milestone · " + decision.assessment.milestone : "Goal met."}</p>
                </>}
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
            {active && view.founder && decision.status === "approved" && !decision.goalChange && !session.decisions.some(ref => ref.id === decision.id) &&
              <button disabled={busy} onClick={() => pin([...session.decisions.map(ref => ref.id), decision.id])}>Attach approved revision</button>}
          </div>
        </article>)}
        {canAssess && <details id="session-focus-goal" open={focus === "goal" ? true : undefined}><summary className={styles.button}>Suggest goal edit</summary>
          <form onSubmit={event => submit(event, "propose_goal_change", data => ({
            id: (newGoalChange.current ??= crypto.randomUUID()), item: selected.id, goal: assessmentGoal,
            goalRevision: assessmentGoalRevision, wording: data.get("wording"), rationale: data.get("rationale"),
            evidence: data.get("source") ? [data.get("source")] : [],
          }), true)}>
            <p>Current goal · {assessmentGoal}</p>
            <label>Suggested wording<textarea name="wording" maxLength={850} required defaultValue={assessmentGoal} /></label>
            <label>Why change the goal?<textarea name="rationale" maxLength={900} required /></label>
            <label>Supporting source<input type="url" name="source" maxLength={500} /></label>
            <button disabled={busy}>Save goal proposal</button>
          </form>
        </details>}
        {canAssess && <details id="session-focus-assessment" open={focus === "assessment" ? true : undefined}><summary className={styles.button}>Propose a goal assessment</summary>
          <form onSubmit={event => submit(event, "propose_assessment", data => ({
            id: (newAssessment.current ??= crypto.randomUUID()), item: selected.id, goal: assessmentGoal, goalRevision: assessmentGoalRevision, score,
            rationale: data.get("rationale"), evidence: String(data.get("evidence")).split("\n").map(url => url.trim()).filter(Boolean),
            milestone: score === 5 ? null : data.get("milestone"),
          }), true)}>
            <p>{areaName(selected)} · {assessmentGoal}</p>
            <label>Goal progress<select name="score" value={score} onChange={event => setScore(Number(event.target.value))}>
              <option value={1}>1 / 5 · Goal defined</option><option value={2}>2 / 5 · Early progress</option>
              <option value={3}>3 / 5 · Core path works</option><option value={4}>4 / 5 · Close to goal</option>
              <option value={5}>5 / 5 · Goal met</option>
            </select></label>
            <label>How does the evidence support this rating?<textarea name="rationale" required maxLength={900} /></label>
            <label>Evidence links (one HTTPS URL per line)<textarea name="evidence" required maxLength={4007} /></label>
            {score !== 5 && <label>Next milestone<textarea name="milestone" required maxLength={350} /></label>}
            <button disabled={busy}>Save assessment proposal</button>
          </form>
        </details>}
        {canWrite && <details><summary className={styles.button}>Propose decision</summary>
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
            {view.available.some(item => !item.indexed && !item.assessment) && <label>Supersede approved decision<select name="previous"><option value="">New decision</option>
              {view.available.filter(item => !item.indexed && !item.assessment).map(item => <option key={item.id} value={item.id}>{item.text}</option>)}</select></label>}
            {view.notes.length > 0 && <fieldset className={styles.scopeOptions}><legend>Source observations</legend>
              {view.notes.map(note => <label key={note.id}><input type="checkbox" name="notes" value={note.id} />{note.text.slice(0, 100)}</label>)}
            </fieldset>}
            <label className={styles.choice}><input name="draft" type="checkbox" /> Save as draft</label>
            <button disabled={busy}>Save proposed decision</button>
          </form>
        </details>}
      </section>
      {openedGoal && <p role="status" className={styles.notice}>Engineering handoff saved. Execution remains locked.</p>}
      <div className={styles.sessionActions}>
        {view.founder && active && <button className={styles.primary} type="button" onClick={() => {
          if (settings.current) settings.current.open = true;
          if (editor.current) editor.current.open = true;
          editor.current?.querySelector("input")?.focus();
        }}>Edit session</button>}
        {view.founder && session.status === "paused" &&
          <button className={styles.primary} disabled={busy} type="button" onClick={() => run("status", { status: "active" })}>Resume</button>}
        <Link className={styles.button} href={mapHref(selected.id, "history")} prefetch={false}>View history</Link>
      </div>
      <details className={styles.cardDisclosure} open={openedGoal ? true : undefined}><summary>Linked engineering goals</summary>
        {!view.goals.length && <p className={styles.meta}>No goals linked.</p>}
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
            {Boolean(goal.context.completionCriteria?.length) && <><h4>Completion criteria</h4>
              <ul>{goal.context.completionCriteria?.map(criterion => <li key={criterion}>{criterion}</li>)}</ul></>}
            <ul>{goal.context.decisions.map(item => <li key={item.id}>{item.assessment ?
              <Link href={sessionHref(item.assessment.assessment.item, item.assessment.sessionId) + "#decision-" + item.id}
                prefetch={false}>Open pinned assessment</Link> : item.text} <code>{item.authority?.revision}</code></li>)}</ul>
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
      </details>
      <details className={styles.cardDisclosure} ref={settings}><summary>Session history and settings</summary>
          <p className={styles.meta}>{view.components.map(item => item.name).join(", ")} · Last activity {formatTime(view.activity[0]?.at ?? session.updated)}</p>
          {view.founder && active && <details ref={editor}><summary>Edit objective and access</summary>
            <form key={session.version} onSubmit={event => submit(event, "edit", data => ({
              title: data.get("title"), objective: data.get("objective"), completionCriteria: criteriaFrom(data.get("completionCriteria")),
              components: data.getAll("components"), writable: data.getAll("writable"),
              participants: String(data.get("participants")).split(/[,\s]+/).filter(Boolean),
            }))}>
              <label>Session title<input name="title" defaultValue={session.title} required maxLength={100} /></label>
              <label>Objective<textarea name="objective" defaultValue={session.objective} required maxLength={850} /></label>
              <label>Completion criteria<textarea name="completionCriteria" defaultValue={session.completionCriteria?.join("\n")} maxLength={2807} /></label>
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
        <ol aria-label="Session activity">{view.activity.map((item, index) => <li key={item.at + item.action + index}>
          {activityLabels[item.action] ?? label(item.action)} <small>· {formatTime(item.at)}</small>
        </li>)}</ol>
        <button type="button" onClick={() => setRefresh(value => value + 1)}>Refresh session</button>
        {view.founder && active && <button disabled={busy} type="button" onClick={() => run("status", { status: "paused" })}>Pause</button>}
        {view.founder && session.status !== "archived" &&
          <button disabled={busy} type="button" onClick={() => run("status", { status: "archived" })}>Archive</button>}
      </details>
    </section>
    <aside aria-label="Session context" className={styles.inspector}>
      <h2>Context used</h2>
      {Object.entries(session.pinned.itemGoals ?? {}).map(([id, goal]) => <section key={id}>
        <h3>{view.components.find(item => item.id === id)?.name ?? id} goal</h3><p>{goal.text}</p>
        {goal.revision && <p className={styles.meta}>Pinned revision <code>{goal.revision}</code></p>}
      </section>)}
      <section><h3 className={styles.eyebrow}>Can read</h3><div className={styles.chips}>{view.components.map(item => <span key={item.id}>{item.name}</span>)}</div></section>
      <section><h3 className={styles.eyebrow}>Can write</h3><p>{view.write.length
        ? "Observations and proposed decisions in " + view.components.filter(item => view.write.includes(item.id)).map(item => item.name).join(", ")
        : "Read only"}</p></section>
      <section><h3 className={styles.eyebrow}>Pinned context</h3>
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
      <section><h3 className={styles.eyebrow}>Connections</h3>
        <BrainStatus status={view.brain} />
        <p>ChatGPT connection unverified.</p>
        {view.founder && view.brain.refreshAvailable && <button disabled={busy} onClick={() => run("refresh_brain")}>Check Brain</button>}
        {view.available.filter(item => item.indexed).map(item => <IndexedDecision key={item.id} item={item} />)}
      </section>
      {view.sync === "unconfigured" && <p className={styles.notice}>The Brain connector is unavailable. Founder approval can be recorded and verified after synchronization is restored.</p>}
      {view.sync === "fixture" && <p className={styles.notice}>Test fixture authority. The live Threadflo Brain is disconnected.</p>}
      {view.founder && active && <>
        <button type="button" className={styles.button} onClick={() => run("handoff")} disabled={busy || view.changed.length > 0}>Prepare engineering handoff</button>
        <p className={styles.meta}>Code changes require a separately approved engineering plan.</p>
      </>}
    </aside>
  </div>;
}

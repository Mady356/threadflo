"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { formatTime } from "../control-room-model";
import common from "../control-room.module.css";
import styles from "./workspace.module.css";

type Draft = { objective: string; profile: string; requirements: string[] };
type Profile = { id: string; title: string; path: string; name: string; baseline: string; task: string;
  criteria: [string, string][]; invariant: string; verification: string;
  budget: { turns: number; wallMs: number; reportedTokens: number } };
type Check = { id: string; passed: boolean; checked: number; total: number };
type Event = { id: number; kind: string; at: number; attempt: number | null;
  detail: { checks?: Check[]; input?: number; output?: number } | null };
type Goal = Draft & { id: string; status: string; digest: string; revision: number; fence: number; reason: string | null;
  control: string | null; policy: Profile; events: Event[]; artifact: { sha256: string } | null };
type State = { goals: { id: string; status: string; objective: string }[]; selected: Goal | null;
  profiles: Profile[]; worker: { online: boolean; isolated: boolean } };

const endpoint = "/api/internal/engineering/goals";
const live = ["queued", "planning", "executing", "verifying"];
const empty: Draft = { objective: "", profile: "evidence-time", requirements: [] };
const label = (text: string) => text.replaceAll(".", " ").replaceAll("_", " ").replaceAll("-", " ");
const commandError: Record<string, string> = {
  stale_goal: "This goal advanced. Review the refreshed revision and try again.",
  invalid_transition: "That action is unavailable in the current state.",
  invalid_goal: "Write an objective and choose a reviewed execution profile.",
  not_found: "Engineering Goals are unavailable for this account.",
};

function Policy({ profile }: { profile: Profile }) {
  return <dl>
    <div><dt>Writable function</dt><dd><code>{profile.path} · {profile.name}</code></dd></div>
    <div><dt>Baseline</dt><dd><code>{profile.baseline}</code></dd></div>
    <div><dt>Engineering context</dt><dd>{profile.task} · {profile.invariant}</dd></div>
    <div><dt>Required checks</dt><dd><ul>{profile.criteria.map(([id, text]) => <li key={id}>{text}</li>)}</ul></dd></div>
    <div><dt>Limits</dt><dd>{profile.budget.turns} turns · {profile.budget.wallMs / 60_000} min · {profile.budget.reportedTokens.toLocaleString()} reported tokens</dd></div>
  </dl>;
}

export function EngineeringGoals() {
  const [selected, setSelected] = useState<string | null>(null);
  const [state, setState] = useState<State | null>(null);
  const [draft, setDraft] = useState<Draft>(empty);
  const [editing, setEditing] = useState(false);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [patch, setPatch] = useState("");
  const generation = useRef(0);
  const retry = useRef<{ fingerprint: string; key: string } | null>(null);
  const goal = state?.selected?.id === selected ? state.selected : null;
  const liveRun = Boolean(goal && live.includes(goal.status));
  const invalidate = useCallback(() => { generation.current++; }, []);

  const load = useCallback(async (id: string | null) => {
    const request = ++generation.current;
    try {
      const res = await fetch(id ? `${endpoint}?id=${encodeURIComponent(id)}` : endpoint, { cache: "no-store" });
      if (request !== generation.current) return;
      if (res.status === 401 || res.status === 403 || res.status === 404) {
        setState(null);
        setPatch("");
        setMessage(commandError.not_found);
        return;
      }
      if (!res.ok) throw new Error();
      const next = await res.json();
      if (request !== generation.current) return;
      setState(next);
      setMessage(previous => previous === "Connection interrupted. The last update is shown." ? "" : previous);
    } catch {
      if (request === generation.current) setMessage("Connection interrupted. The last update is shown.");
    }
  }, []);

  useEffect(() => {
    void load(selected);
    return invalidate;
  }, [invalidate, load, selected]);
  useEffect(() => {
    if (!liveRun || busy) return;
    const timer = setInterval(() => { void load(selected); }, 1800);
    return () => clearInterval(timer);
  }, [busy, liveRun, load, selected]);

  function select(id: string | null) {
    setSelected(id);
    setEditing(false);
    setPatch("");
    setMessage("");
    if (!id) setDraft(empty);
  }

  async function send(action: string) {
    if (busy) return;
    const body = { action,
      ...(action !== "create" && goal ? { id: goal.id, expected: { revision: goal.revision, fence: goal.fence, digest: goal.digest } } : {}),
      ...(["create", "edit"].includes(action) ? { draft: { ...draft, requirements: draft.requirements.filter(note => note.trim()) } } : {}),
    };
    const fingerprint = JSON.stringify(body);
    const key = retry.current?.fingerprint === fingerprint ? retry.current.key : crypto.randomUUID();
    retry.current = { fingerprint, key };
    setBusy(true);
    setMessage("");
    generation.current++;
    try {
      const res = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, key }) });
      const result = await res.json();
      retry.current = null;
      if (!res.ok) {
        if ([401, 403, 404].includes(res.status)) { setState(null); setPatch(""); }
        setMessage(commandError[result.error] ?? "The command could not be accepted.");
        await load(selected);
        return;
      }
      setEditing(false);
      setSelected(result.id);
      if (result.id === selected) await load(result.id);
    } catch { setMessage("The command result is unknown. Retry the same action to reuse its request key."); }
    finally { setBusy(false); }
  }

  async function showPatch() {
    if (!goal) return;
    const request = generation.current;
    try {
      const res = await fetch(`${endpoint}?id=${goal.id}&artifact=preview`, { cache: "no-store" });
      const payload = await res.json();
      if (generation.current !== request) return;
      if (!res.ok) throw new Error();
      setPatch(payload.patch);
    } catch { setMessage("The verified patch could not be loaded."); }
  }

  const profile = state?.profiles.find(item => item.id === draft.profile);
  const action = (name: string, title: string) => <button type="button" className={common.close} disabled={busy} onClick={() => void send(name)}>{title}</button>;
  return <main className={common.room}>
    <div className={common.frame}>
      <div className={common.masthead}><strong>Threadflo / Internal Tools</strong><span><Link href="/internal/control-room/goals/plans" prefetch={false}>Policy goals</Link>{" · "}<Link href="/internal/control-room" prefetch={false}>Control Room</Link></span></div>
      <header className={common.header}>
        <div><h1>Engineering Goals</h1>
          <p className={common.meta}>{state?.worker.online && state.worker.isolated ? "Local worker online · isolated verifier ready" : "Local worker unavailable"}</p></div>
        <div className={common.controls}>
          <button type="button" className={common.close} disabled={busy} onClick={() => void load(selected)}>Refresh</button>
          <button type="button" className={common.primary} disabled={busy} onClick={() => select(null)}>New goal</button>
        </div>
      </header>
      {message && <p role="status" className={common.message}>{message}</p>}
      <div className={common.columns}>
        <section className={common.worklist} aria-label="Goal workspace">
          {state && (!selected || editing) && <form className={common.notice} onSubmit={event => { event.preventDefault(); void send(editing ? "edit" : "create"); }}>
            <h2>{editing ? "Edit draft" : "New goal"}</h2>
            <label className={styles.field}>Execution profile
              <select value={draft.profile} onChange={event => setDraft({ ...draft, profile: event.target.value })}>
                {state.profiles.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
              </select>
            </label>
            <label className={styles.field}>Objective
              <textarea required maxLength={500} rows={2} value={draft.objective} onChange={event => setDraft({ ...draft, objective: event.target.value })} />
            </label>
            <label className={styles.field}>Founder notes
              <textarea rows={3} maxLength={1000} value={draft.requirements.join("\n")} onChange={event => setDraft({ ...draft, requirements: event.target.value.split("\n") })} />
            </label>
            {profile && <Policy profile={profile} />}
            <button type="submit" className={common.primary} disabled={busy}>Save draft</button>
          </form>}
          {goal && !editing && <section className={common.notice} aria-labelledby="goal-heading">
            <div className={common.controls}><span className={common.status}>{label(goal.status)}</span><small>Revision {goal.revision}</small></div>
            <h2 id="goal-heading">{goal.objective}</h2>
            {goal.requirements.length > 0 && <ul className={styles.notes}>{goal.requirements.map((note, index) => <li key={index}>{note}</li>)}</ul>}
            <Policy profile={goal.policy} />
            <p><strong>Approval digest</strong><br /><code>{goal.digest}</code></p>
            {goal.reason && <p role="status">Outcome · {label(goal.reason)}</p>}
            {goal.control && <p role="status">{label(goal.control)} requested</p>}
            <div className={common.controls}>
              {goal.status === "draft" && <>
                <button type="button" className={common.close} disabled={busy} onClick={() => {
                  setDraft({ objective: goal.objective, profile: goal.profile, requirements: goal.requirements }); setEditing(true);
                }}>Edit draft</button>
                {action("approve", "Approve this revision")}
              </>}
              {goal.status === "approved" && action("start", "Start run")}
              {goal.status === "paused" && action("resume", "Resume")}
              {live.includes(goal.status) && action("pause", "Pause")}
              {["approved", "paused", ...live].includes(goal.status) && action("cancel", "Cancel")}
              {goal.artifact && <>
                <button type="button" className={common.close} onClick={() => void showPatch()}>View patch</button>
                <a href={`${endpoint}?id=${goal.id}&artifact=download`}>Download verified patch</a>
              </>}
            </div>
            {patch && <pre className={styles.patch}>{patch}</pre>}
          </section>}
          {goal && <section className={common.worklist} aria-label="Execution evidence">
            <h2>Execution evidence</h2>
            <ol className={styles.timeline}>
              {[...goal.events].reverse().map(event => <li key={event.id}>
                <strong>{label(event.kind)}</strong>
                <small className={common.muted}>{formatTime(new Date(event.at).toISOString())}</small>
                {event.detail?.checks?.map(check => <p key={check.id}>{label(check.id)} · {check.passed ? "passed" : "failed"} · {check.checked}/{check.total} cases</p>)}
                {event.detail?.input !== undefined && <p>{event.detail.input.toLocaleString()} input · {event.detail.output?.toLocaleString()} output tokens</p>}
              </li>)}
            </ol>
          </section>}
        </section>
        <aside className={common.notice} aria-label="Goals">
          <h2>Goals</h2>
          {state?.goals.length === 0 && <p className={common.muted}>Create an objective using a reviewed execution profile.</p>}
          <ul className={common.rows}>{state?.goals.map(item => <li key={item.id}><button type="button" aria-pressed={selected === item.id}
            disabled={busy} onClick={() => select(item.id)} className={common.row}>
            <strong>{item.objective}</strong><span className={common.status}>{label(item.status)}</span>
          </button></li>)}</ul>
        </aside>
      </div>
    </div>
  </main>;
}

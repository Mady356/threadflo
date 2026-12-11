"use client";

import Link from "next/link";
import { useEffect, useState, useRef, useCallback } from "react";
import type { FormEvent } from "react";
import { formatTime } from "../../control-room-model";
import common from "../../control-room.module.css";
import styles from "../workspace.module.css";
import plans from "./plans.module.css";

type Budget = { turns: number; wallMs: number; reportedTokens: number };
type Case = { index: number; file: string; name: string; passed: boolean; observed: string };
type Activity = { kind: string; at: number; attempt: number | null; details: { stage?: string; input?: number; output?: number; cases?: Case[] } };
type Goal = {
  id: string; status: string; stage: string; fence: number; source: string; digest: string; reason: string | null; artifact: string | null;
  objective: string; policy: string; policyVersion: number; paths: string[]; invariants: string[]; checks: unknown[]; notes: string[];
  plan: { summary: string; files: string[]; risks: string[]; verification: string } | null; planDigest: string | null; approved: string | null;
  budget: Budget; attemptCount: number; budgetTokens: number; review: { recommendation: string; finding: string; patch: string } | null;
  evidence: { passed: boolean; paths: string[]; cases: Case[] }[]; events: Activity[];
};
type Overview = { goals: Pick<Goal, "id" | "status" | "objective">[]; selected: Goal | null;
  policies: { id: string; label: string; version: number; writes: number; purpose: string }[] };

const endpoint = "/api/internal/engineering/plans";
const active = ["queued", "planning", "executing", "verifying"];
const label = (text: string) => text.replace(/[._]/g, " ");
const getUrl = (id: string | null) => id ? endpoint + "?id=" + encodeURIComponent(id) : endpoint;
const errors: Record<string, string> = {
  stale_goal: "The goal advanced. Review the refreshed plan before retrying.",
  invalid_goal: "Check the objective, reviewable paths, required test cases and policy.",
  invalid_check: "Each acceptance case needs an authorized file, export, argument array and expected JSON value.",
  not_found: "This workspace is unavailable for this account.",
};

export function EngineeringPlans() {
  const [id, setId] = useState<string | null>(null);
  const [state, setState] = useState<Overview | null>(null);
  const [note, setNote] = useState("");
  const [message, setMessage] = useState("");
  const [patch, setPatch] = useState("");
  const [busy, setBusy] = useState(false);
  const request = useRef(0);
  const retry = useRef<{ fingerprint: string; key: string } | null>(null);
  const goal = state?.selected?.id === id ? state.selected : null;
  const polling = Boolean(goal && active.includes(goal.status));
  const invalidate = useCallback(() => { request.current++; }, []);

  const load = useCallback(async (goalId: string | null) => {
    const sequence = ++request.current;
    try {
      const res = await fetch(getUrl(goalId), { cache: "no-store" });
      if (!res.ok) throw new Error(res.status === 404 ? "not_found" : "read_failed");
      const data = await res.json();
      if (sequence === request.current) setState(data);
    } catch (err) {
      if (sequence === request.current) {
        if (err instanceof Error && err.message === "not_found") {
          setState(null);
          setPatch("");
          setMessage(errors.not_found);
        } else setMessage("Could not refresh. The last update is shown.");
      }
    }
  }, []);

  useEffect(() => {
    void load(id);
    return invalidate;
  }, [id, invalidate, load]);

  useEffect(() => {
    if (!polling || busy) return;
    const timer = setInterval(() => { if (document.visibilityState === "visible") void load(id); }, 4000);
    return () => clearInterval(timer);
  }, [busy, id, load, polling]);

  function select(next: string | null) {
    setId(next);
    setMessage("");
    setNote("");
    setPatch("");
  }

  async function send(action: string, extra: Record<string, unknown> = {}) {
    if (busy || (action !== "create" && !goal)) return;
    const body = { action, ...extra, ...(action !== "create" && goal ?
      { id: goal.id, digest: goal.digest, fence: goal.fence, planDigest: goal.planDigest } : {}) };
    const fingerprint = JSON.stringify(body);
    const key = retry.current?.fingerprint === fingerprint ? retry.current.key : crypto.randomUUID();
    retry.current = { fingerprint, key };
    setBusy(true);
    setMessage("");
    invalidate();
    try {
      const result = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, key }) });
      const outcome = await result.json();
      retry.current = null;
      if (!result.ok) {
        await load(id);
        setMessage(errors[outcome.error] ?? "The command could not be accepted.");
        return;
      }
      if (goal?.id === outcome.id) await load(outcome.id);
      else select(outcome.id);
      setNote("");
    } catch { setMessage("Command result unknown. Retry the same action to reuse its request key."); }
    finally { setBusy(false); }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const lines = (name: string) => String(form.get(name) ?? "").split("\n").map(value => value.trim()).filter(Boolean);
    try {
      const checks = JSON.parse(String(form.get("checks") || "[]"));
      void send("create", { spec: { policy: form.get("policy"), objective: form.get("objective"), paths: lines("paths"), instructions: lines("instructions"), checks } });
    } catch { setMessage("Acceptance cases must be a valid JSON array."); }
  }

  async function preview() {
    if (!goal?.artifact) return;
    const sequence = request.current;
    try {
      const res = await fetch(getUrl(goal.id) + "&artifact=preview", { cache: "no-store" });
      if (!res.ok) throw new Error();
      const artifact = await res.json();
      if (request.current === sequence) setPatch(artifact.patch);
    } catch { if (request.current === sequence) setMessage("Could not read the verified patch."); }
  }

  const action = (name: string, text: string) => <button type="button" className={common.close} disabled={busy} onClick={() => void send(name)}>{text}</button>;
  return <main className={common.room + " " + plans.workspace}>
    <div className={common.frame}>
      <div className={common.masthead}><strong>Threadflo / Internal Tools</strong><Link href="/internal/control-room/goals" prefetch={false}>Engineering Goals</Link></div>
      <header className={common.header}>
        <div><h1>Policy goals</h1><p className={common.meta}>Local engineering discovery and verified proposals</p></div>
        <div className={common.controls}>
          <button className={common.close} type="button" onClick={() => void load(id)}>Refresh</button>
          <button className={common.primary} type="button" onClick={() => select(null)}>New goal</button>
        </div>
      </header>
      {message && <p role="status" className={common.message}>{message}</p>}
      <div className={common.columns}>
        <section className={common.worklist} aria-label="Policy goal workspace">
          {!id && state && <form className={common.notice} onSubmit={submit}>
            <h2>Start discovery</h2>
            <label className={styles.field}>Objective<textarea name="objective" required maxLength={700} rows={3} /></label>
            <label className={styles.field}>Execution policy<select name="policy">{state.policies.map(policy =>
              <option key={policy.id} value={policy.id}>{policy.label} · v{policy.version}</option>)}</select></label>
            <label className={styles.field}>Repository paths, one per line<textarea name="paths" required rows={3} /></label>
            <label className={styles.field}>Acceptance cases (JSON)<textarea name="checks" rows={4}
              placeholder='[{"file":"…","name":"…","args":[],"expected":"…"}]' /></label>
            <label className={styles.field}>Instructions, one per line<textarea name="instructions" rows={2} /></label>
            <button className={common.primary} disabled={busy}>Authorize read-only discovery</button>
          </form>}
          {goal && <article className={common.notice}>
            <h2>{goal.objective}</h2>
            <p role="status">{label(goal.status)}{goal.reason && " · " + label(goal.reason)}</p>
            <p><code>{goal.source}</code></p>
            <p>{state?.policies.find(policy => policy.id === goal.policy)?.label} · v{goal.policyVersion}
              {" · "}{goal.attemptCount}/{goal.budget.turns} turns · {goal.budgetTokens.toLocaleString()}/{goal.budget.reportedTokens.toLocaleString()} tokens used or reserved
              {" · "}{goal.budget.wallMs / 60_000} min</p>
            <details><summary>Authorized inputs and acceptance</summary>
              <ul>{[...goal.paths, ...goal.invariants].map(value => <li key={value}>{value}</li>)}</ul>
              <pre className={styles.patch}>{JSON.stringify(goal.checks, null, 2)}</pre>
            </details>
            {goal.plan && <div>
              <h3>Discovery and proposed scope</h3>
              <p>{goal.plan.summary}</p>
              <ul>{[...goal.plan.files, ...goal.plan.risks].map(value => <li key={value}>{value}</li>)}</ul>
              <p>{goal.plan.verification}</p>
              <p><code>{goal.planDigest}</code></p>
              {goal.status === "planned" && action("approve", "Approve this scope")}
            </div>}
            <div className={common.controls}>
              {active.includes(goal.status) && action("pause", "Pause")}
              {goal.status === "paused" && action("resume", "Resume")}
              {[...active, "planned", "paused"].includes(goal.status) && action("cancel", "Cancel")}
            </div>
            {[...active, "planned", "paused"].includes(goal.status) && <form onSubmit={event => { event.preventDefault(); void send("note", { note }); }}>
              <label className={styles.field}>Founder instruction<textarea maxLength={300} required value={note} onChange={event => setNote(event.target.value)} /></label>
              <button className={common.close} disabled={busy}>Add instruction</button>
            </form>}
            {goal.notes.length > 0 && <ul>{goal.notes.map((value, index) => <li key={index}>{value}</li>)}</ul>}
            {goal.review && <div><h3>Independent review</h3><p>{label(goal.review.recommendation)} · {goal.review.finding}</p></div>}
            {goal.artifact && <div>
              <h3>{goal.status === "completed" ? "Verified patch" : "Patch for human review"}</h3><p><code>{goal.artifact}</code></p>
              <button type="button" className={common.close} onClick={() => void preview()}>Preview patch</button>
              {" "}<a href={getUrl(goal.id) + "&artifact=download"}>Download patch</a>
              {patch && <pre className={styles.patch}>{patch}</pre>}
            </div>}
            {goal.events.length > 0 && <div>
              <h3>Execution history</h3>
              <ol>{goal.events.map((row, index) => <li key={index}>
                {formatTime(new Date(row.at).toISOString())} · {label(row.kind)}
                {row.details.stage && " · " + label(row.details.stage)}
                {row.details.input !== undefined && " · " + row.details.input + " input / " + row.details.output + " output tokens"}
                {row.details.cases && <ul>{row.details.cases.map(item => <li key={item.index}>
                  {item.passed ? "Pass" : "Fail"} · {item.name} · case {item.index}
                </li>)}</ul>}
              </li>)}</ol>
            </div>}
          </article>}
        </section>
        <aside className={common.notice}><h2>Goal history</h2>
          {state && !state.goals.length && <p>No goals yet.</p>}
          <ul>{state?.goals.map(item => <li key={item.id}><button type="button" className={common.close} aria-current={item.id === id}
            disabled={busy} onClick={() => select(item.id)}>{item.objective} · {label(item.status)}</button></li>)}</ul>
        </aside>
      </div>
    </div>
  </main>;
}

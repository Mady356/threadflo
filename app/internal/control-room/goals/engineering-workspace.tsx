"use client";

import Link from "next/link";
import { mapHref } from "@/lib/living-map/component-workspace";
import type { HandoffNote, SessionContext } from "@/lib/living-map/scoped-session";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import type { CapturedOrigin, RepositoryOrigin } from "@/lib/observability/engineering-origin";
import { FollowUpEvidence, OriginFacts, originHref, useLinkedEngineering, type FollowUp } from "../linked-engineering";
import common from "../control-room.module.css";
import styles from "./workspace.module.css";
import view from "./plans/plans.module.css";
import { goalHref, newGoalHref, workspaceLocation, workspaceRoute } from "./workspace-location";

const endpoint = "/api/internal/engineering/workspace";
const active = ["queued", "planning", "executing", "verifying", "blocked"];
const pretty = (value: string) => value.replace(/[._]/g, " ");
const url = (id: string | null) => id ? endpoint + "?id=" + encodeURIComponent(id) : endpoint;

type Task = { id: string; title: string; depends: string[]; writes: string[] };
type Plan = { required?: string[]; interpretation: string; systems: string[]; reads: string[]; tasks: Task[]; checks: string[]; acceptance: string[]; risks: string[]; requirements: string };
type Check = { check: string; lane: string; passed: boolean; source: string; verification: string; elapsedMs: number; summary?: string };
type Accounting = { activeMs: number; queueMs: number; approvalMs: number; modelReviewMs: number; humanReviewMs: number; deliveryMs: number;
  observed: { input: number; output: number }; reserved: number; cost: null; discoveryRetries: number };
type Activity = { kind: string; at: number; details: Record<string, string | number | boolean | undefined> };
type Goal = { id: string; digest: string; fence: number; objective: string; source: string; priority: string; status: string; reason: string | null;
  stage: string; origin: { captured: CapturedOrigin; reviewed: CapturedOrigin } | null;
  knowledge?: { session: string; pinned: SessionContext; notes: HandoffNote[]; transition?: { source: string; checks: string[] } };
  currentOrigin: RepositoryOrigin | null; followUp: FollowUp | null; correction: string | null;
  plan: Plan | null; planDigest: string | null; notes: string[]; tasks: { id: string; status: string; handoff?: { paths: string[]; digest: string } }[];
  budget: { turns: number; reportedTokens: number; wallMs: number }; attempts: number; usage: number;
  review: { finding: string; result: string; limitations?: string[] } | null;
  blockedBy: { objective: string; id: string; path: string } | null;
  baselineUpdate: { approved: string; current: string; ref: string } | null;
  latestChecks: { artifact: string; verification?: { key: string }; checks: Check[] } | null;
  candidates: { digest: string; source: string; review: { result: string } }[];
  accounting: Accounting; correctionRetry: boolean; checkRepairRetry: boolean; checkRepairVerificationOnly: boolean; destination: string | null; deliveryFailure: string | null;
  publication: { url: string; number: number } | null;
  ci: { state: string; failures: string[]; url: string } | null; artifact: string | null; deliveryApproved: boolean;
  delivery: { candidate: string; branch: string; destination: string } | null; events: Activity[];
};
type Overview = { baseline: string | null; selected: Goal | null; online: boolean; goals: { id: string; status: string; objective: string }[] };

type CommandResult = { response: Response; payload: { id: string; error?: string } };
type CommandAttempt = { key: string; pending: Promise<CommandResult> | null };

function sendCommand(commands: Map<string, CommandAttempt>, body: Record<string, unknown>) {
  const fingerprint = JSON.stringify(body);
  const command = commands.get(fingerprint) ?? { key: crypto.randomUUID(), pending: null };
  commands.set(fingerprint, command);
  command.pending ??= (async () => {
    const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...body, key: command.key }) });
    const payload = await response.json();
    if (response.status >= 500) throw new Error("command_outcome_uncertain");
    commands.delete(fingerprint);
    return { response, payload };
  })().finally(() => { command.pending = null; });
  return command.pending;
}

export function EngineeringWorkspace() {
  const location = workspaceLocation(useSearchParams());
  const [commands] = useState(() => new Map<string, CommandAttempt>());
  return <WorkspaceScreen key={location.href} location={location} commands={commands} />;
}

function WorkspaceScreen({ location, commands }: {
  location: ReturnType<typeof workspaceLocation>; commands: Map<string, CommandAttempt>;
}) {
  const { id, origin: initialOrigin, days: observationDays, component } = location;
  const linkedIntake = initialOrigin !== null;
  const linked = useLinkedEngineering(initialOrigin);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [message, setMessage] = useState("");
  const [patch, setPatch] = useState("");
  const [busy, setBusy] = useState(false);
  const [stale, setStale] = useState(false);
  const sending = useRef(false);
  const request = useRef(0);
  const goal = overview?.selected?.id === id ? overview.selected : null;
  const watching = Boolean(goal && (active.includes(goal.status) || (goal.deliveryApproved && !goal.delivery && !goal.deliveryFailure)));
  const originChanged = Boolean(goal?.origin && goal.currentOrigin && goal.origin.reviewed.digest !== goal.currentOrigin.digest);
  const originUnavailable = Boolean(goal?.origin && !goal.currentOrigin);
  const evidenceBlocked = originChanged || originUnavailable || stale;
  const invalidate = useCallback(() => { request.current++; }, []);

  const load = useCallback(async (selected: string | null) => {
    const sequence = ++request.current;
    try {
      const response = await fetch(url(selected), { cache: "no-store" });
      if (!response.ok) throw new Error(response.status === 404 ? "not_found" : "disconnected");
      const data = await response.json();
      if (sequence === request.current) {
        setOverview(data);
        setStale(false);
        setMessage(text => text === "Local workspace disconnected. Displayed goal status is stale." ? "" : text);
      }
    } catch (error) {
      if (sequence === request.current) {
        if (error instanceof Error && error.message === "not_found") { setOverview(null); setPatch(""); }
        setOverview(previous => previous ? { ...previous, online: false } : previous);
        setStale(true);
        setMessage("Local workspace disconnected. Displayed goal status is stale.");
      }
    }
  }, []);

  useEffect(() => { void load(id); return invalidate; }, [id, load, invalidate]);
  useEffect(() => {
    if (busy || !watching) return;
    const timer = setInterval(() => { if (document.visibilityState === "visible") void load(id); }, 5000);
    return () => clearInterval(timer);
  }, [id, watching, busy, load]);

  function select(next: string | null) {
    const href = next ? goalHref(next, component) : newGoalHref(component);
    if (href !== location.href) window.history.pushState(null, "", href);
  }

  function screenStillOpen() {
    return window.location.pathname === workspaceRoute &&
      workspaceLocation(new URLSearchParams(window.location.search)).href === location.href;
  }

  const canAct = (action: string) => !evidenceBlocked || ["pause", "cancel"].includes(action) ||
    (action === "revalidate_origin" && originChanged && !stale);

  async function send(action: string, values: Record<string, unknown> = {}) {
    if (sending.current || (action !== "submit" && (!goal || !canAct(action)))) return;
    sending.current = true;
    const body = { action, ...values, ...(action !== "submit" && goal
      ? { id: goal.id, digest: goal.digest, fence: goal.fence, planDigest: goal.planDigest, patch: goal.artifact } : {}) };
    invalidate();
    setBusy(true);
    setMessage("");
    try {
      const { response, payload } = await sendCommand(commands, body);
      if (!screenStillOpen()) return;
      if (!response.ok) {
        await load(id);
        if (action === "submit" && linkedIntake) void linked.refresh();
        setMessage(payload.error === "origin_changed" ? "The source record changed. Review the refreshed evidence before submitting again."
          : pretty(payload.error ?? "command_failed"));
        return;
      }
      if (id === payload.id) await load(id);
      else select(payload.id);
    } catch {
      if (screenStillOpen()) setMessage("Command result unknown. Retry the same action to reuse its request key.");
    }
    finally { sending.current = false; setBusy(false); }
  }

  function submit(event: FormEvent<HTMLFormElement>, action: string) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    void send(action, fields);
  }

  function submitLinked(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const current = linked.state === "ready" ? linked.value?.current : null;
    if (!current) return;
    const data = new FormData(event.currentTarget);
    void send("submit", { objective: data.get("objective"), priority: "normal",
      origin: { kind: current.kind, id: current.id, revision: current.revision, digest: current.digest,
        ...(data.get("observation") ? { observationDays } : {}) } });
  }

  async function preview() {
    if (!goal) return;
    const epoch = request.current;
    const response = await fetch(url(goal.id) + "&patch=1", { cache: "no-store" });
    if (epoch !== request.current) return;
    if (!response.ok) { setMessage("The patch is unavailable."); return; }
    const data = await response.json();
    if (epoch === request.current) setPatch(data.patch);
  }

  const button = (action: string, title: string, values?: Record<string, unknown>) =>
    <button type="button" className={common.close} disabled={busy || !canAct(action)} onClick={() => void send(action, values)}>{title}</button>;
  return <main className={common.room + " " + view.workspace}>
    <div className={common.frame}>
      <div className={common.masthead}><strong>Threadflo / Internal Tools</strong><span>
        {component && <><Link href={"/internal/control-room/map?" + new URLSearchParams({ component, inspector: "work" })}
          prefetch={false}>Back to component</Link>{" · "}</>}
        <Link href="/internal/control-room" prefetch={false}>Control Room</Link>{" · "}
        <Link href="/internal/control-room/goals?mode=restricted" prefetch={false}>Restricted profiles</Link>{" · "}
        <Link href="/internal/control-room/goals/plans" prefetch={false}>Policy history</Link>
      </span></div>
      <header className={common.header}>
        <div><h1>Engineering Goals</h1><p className={common.meta}>{overview?.online ? "Local supervisor connected" : "Local supervisor disconnected"}</p></div>
        <div className={common.controls}>
          <button type="button" className={common.close} onClick={() => { void load(id); if (linkedIntake) void linked.refresh(); }}>Refresh</button>
          <button type="button" className={common.primary} onClick={() => select(null)}>New goal</button>
        </div>
      </header>
      {message && <p role="status" className={common.message}>{message}</p>}
      <div className={common.columns}>
        <section className={common.worklist} aria-label="Engineering goal">
          {!id && linkedIntake && initialOrigin && <section className={common.notice} aria-label="Linked goal intake">
            <h2>Create a linked engineering goal</h2>
            <Link href={originHref(initialOrigin)} prefetch={false}>Back to {initialOrigin.id}</Link>
            {linked.state !== "ready" && <p role="status">{linked.state === "loading" ? "Reading source evidence…" :
              "Local engineering workspace unavailable. The source evidence remains in Control Room."}</p>}
            {linked.state === "ready" && !linked.value?.current && <p role="status">The current source record could not be read. Refresh before creating work.</p>}
            {linked.state === "ready" && linked.value?.current && (() => {
              const record = linked.value.current;
              const supported = record.paths.length > 0;
              return <>
                <OriginFacts record={record} />
                <p>Execution baseline <code>{linked.value.baseline}</code></p>
                {supported ? <details><summary>Supported implementation scope</summary><ul>
                  {record.paths.map(path => <li key={path}><code>{path}</code></li>)}
                </ul><p>Local internal code and isolated fixtures. Managed observations and changes outside these paths require separate approval.</p></details>
                  : <p>This work needs a policy and owner approval for its subsystem. You can save a linked handoff for review.</p>}
                {!linked.value.online && supported && <p role="status">Start the local supervisor before scheduling discovery.</p>}
                {linked.value.goals.length > 0 && <><h3>Existing linked work</h3><ul>{linked.value.goals.map(item => <li key={item.id}>
                  <Link href={goalHref(item.id, component)} prefetch={false}>{item.objective}</Link> · {pretty(item.status)}
                </li>)}</ul></>}
                <form key={record.digest} onSubmit={submitLinked}>
                  <label className={styles.field}>Objective<textarea name="objective" required maxLength={850} rows={4} defaultValue={record.suggestedObjective} /></label>
                  {record.canObserve && <label><input type="checkbox" name="observation" /> Include the current {observationDays}-day aggregate coverage from the operator view</label>}
                  <p><button className={common.primary} disabled={busy || (supported && !linked.value.online)}>
                    {supported ? "Start linked read-only discovery" : "Save linked handoff"}
                  </button></p>
                </form>
              </>;
            })()}
          </section>}
          {!id && !linkedIntake && overview && <form className={common.notice} onSubmit={event => submit(event, "submit")}>
            <h2>Describe the outcome</h2>{overview.baseline && <p>Source <code>{overview.baseline}</code></p>}
            <label className={styles.field}>Objective<textarea name="objective" required maxLength={850} rows={4} /></label>
            <label className={styles.field}>Priority<select name="priority"><option value="normal">Normal</option><option value="high">High</option></select></label>
            <button className={common.primary} disabled={busy}>Start read-only discovery</button>
          </form>}
          {goal && <article className={common.notice}>
            <h2>{goal.objective}</h2>
            <p role="status">{goal.status === "completed" ? "Verified" : pretty(goal.status)}{goal.reason && " · " + pretty(goal.reason)}</p>
            <p>Execution baseline <code>{goal.source}</code></p>
            {goal.origin && <section aria-label="Linked source">
              <p>Linked to <Link href={originHref(goal.origin.captured)} prefetch={false}>
                {goal.origin.captured.kind} {goal.origin.captured.id}
              </Link> · {goal.origin.captured.title}</p>
              {goal.stage === "handoff" && !goal.knowledge && <p>This handoff is available to the subsystem owner. Execution requires an approved policy for that subsystem.</p>}
              {goal.knowledge && <section aria-label="Pinned session context">
                <h3>Pinned session context</h3>
                {goal.knowledge.transition
                  ? <p>Discovery requires a verified included allowance. Changes require a separately approved plan.</p>
                  : <p>Execution paths are empty. This handoff requires a separately approved engineering scope and usage allowance.</p>}
                {goal.knowledge.transition && <p><Link href={goalHref(goal.knowledge.transition.source, component)}>Open source handoff</Link></p>}
                <p><Link href={mapHref(goal.knowledge.pinned.components[0], "map", "work") + "&session=" + goal.knowledge.session}>Open scoped session</Link></p>
                {goal.knowledge.pinned.decisions.length > 0 && <ul>{goal.knowledge.pinned.decisions.map(item =>
                  <li key={item.id}>{item.text} · {item.authority?.mode === "fixture" ? "Test fixture revision" : "Brain revision"}
                    <details><summary>Accepted revision and criteria</summary>
                      <p><code>{item.authority?.revision}</code></p>
                      {item.criteria.map(criterion => <p key={criterion}>{criterion}</p>)}
                    </details>
                  </li>)}</ul>}
                {goal.knowledge.notes.length > 0 && <details><summary>Supporting observations</summary>
                  {goal.knowledge.notes.map(note => <p key={note.id}>{note.text} · Version {note.version}</p>)}
                </details>}
              </section>}
              <details><summary>Original captured evidence</summary><OriginFacts record={goal.origin.captured} /></details>
              {originUnavailable && <p role="status">Current source evidence is unavailable. Review the captured evidence while restoring access.</p>}
              {originChanged && goal.currentOrigin && <div>
                <p role="status">The source record changed. Review it before proceeding with a new contract.</p>
                <details open><summary>Current source evidence</summary><OriginFacts record={goal.currentOrigin} /></details>
                {!active.includes(goal.status) && goal.status !== "cancelled" && goal.currentOrigin.paths.length > 0 &&
                  button("revalidate_origin", "Replan with updated origin", { originDigest: goal.currentOrigin.digest, originRevision: goal.currentOrigin.revision })}
              </div>}
              {goal.origin.reviewed.digest !== goal.origin.captured.digest &&
                <details><summary>Reviewed update to the source</summary><OriginFacts record={goal.origin.reviewed} /></details>}
              {!originChanged && goal.currentOrigin && goal.currentOrigin.revision !== goal.origin.reviewed.revision &&
                <p className={common.muted}>The current source matches the last reviewed record at <code>{goal.currentOrigin.revision.slice(0, 8)}</code>.</p>}
            </section>}
            {goal.blockedBy && <p>Waiting for <button type="button" className={common.close} onClick={() => select(goal.blockedBy!.id)}>{goal.blockedBy.objective}</button> on <code>{goal.blockedBy.path}</code>.</p>}
            {goal.baselineUpdate && goal.followUp?.state !== "verified" && <div><p>The approved integration source advanced to <code>{goal.baselineUpdate.current}</code>.</p>
              {!active.includes(goal.status) && !goal.delivery && button("replan", "Replan on current baseline")}</div>}
            {goal.accounting && <details><summary>Time and model usage</summary>
              <p>Execution {Math.round(goal.accounting.activeMs / 1000)}s · Queue {Math.round(goal.accounting.queueMs / 1000)}s · Approval {Math.round(goal.accounting.approvalMs / 1000)}s</p>
              <p>Model review {Math.round(goal.accounting.modelReviewMs / 1000)}s · Human review {Math.round(goal.accounting.humanReviewMs / 1000)}s · Delivery {Math.round(goal.accounting.deliveryMs / 1000)}s</p>
              <p>{goal.accounting.observed.input.toLocaleString()} input · {goal.accounting.observed.output.toLocaleString()} output · {goal.accounting.reserved.toLocaleString()} unaccounted reservations. Currency cost unavailable.</p>
            </details>}
            <p>{goal.attempts}/{goal.budget.turns} attempts · {goal.usage.toLocaleString()}/{goal.budget.reportedTokens.toLocaleString()} tokens used or reserved · {goal.budget.wallMs / 60_000} min</p>
            {goal.plan && <section>
              <h3>Executable goal contract</h3><p>{goal.plan.interpretation}</p><p>{goal.plan.requirements}</p>
              <details open><summary>Tasks and dependencies</summary><ol>{goal.plan.tasks.map(task => <li key={task.id}>
                <strong>{task.title}</strong> · {pretty(goal.tasks.find(item => item.id === task.id)?.status ?? "awaiting approval")}
                {goal.tasks.find(item => item.id === task.id)?.handoff && <p>Handoff recorded for {goal.tasks.find(item => item.id === task.id)?.handoff?.paths.join(", ")}</p>}
                {task.depends.length > 0 && <p>Requires {task.depends.join(", ")}</p>}
                <ul>{task.writes.map(path => <li key={path}><code>{path}</code></li>)}</ul>
              </li>)}</ol></details>
              <details><summary>Systems, read scope and risks</summary><ul>{[...goal.plan.systems, ...goal.plan.reads, ...goal.plan.risks].map(item => <li key={item}>{item}</li>)}</ul></details>
              <details open><summary>Acceptance and mandatory checks</summary><ul>{[...goal.plan.acceptance, ...goal.plan.checks].map(item => <li key={item}>{item}</li>)}</ul></details>
              <p><code>{goal.planDigest}</code></p>
              {goal.status === "planned" && !goal.baselineUpdate && !evidenceBlocked && <>
                {button("approve", "Approve exact contract")}
                <form onSubmit={event => submit(event, "revise")}>
                  <label className={styles.field}>Revised objective<textarea name="objective" maxLength={850} required defaultValue={goal.objective} /></label>
                  <button className={common.close} disabled={busy}>Request a revised plan</button>
                </form>
              </>}
            </section>}
            {goal.status === "failed" && goal.stage === "discovery" && <form onSubmit={event => submit(event, "revise")}>
              <label className={styles.field}>Revised objective<textarea name="objective" maxLength={850} required defaultValue={goal.objective} /></label>
              <button className={common.close} disabled={busy}>Retry discovery</button>
            </form>}
            {goal.status === "failed" && goal.stage === "correction" && <form onSubmit={event => submit(event, "replan")}>
              <label className={styles.field}>Objective requiring a revised scope<textarea name="objective" maxLength={850} required /></label>
              <button className={common.close} disabled={busy}>Propose a revised contract</button>
            </form>}
            <div className={common.controls}>
              {active.includes(goal.status) && button("pause", "Pause")}
              {goal.status === "paused" && goal.stage !== "handoff" && button("resume", goal.knowledge?.transition && goal.stage === "discovery" ? "Start read-only discovery" : "Resume")}
              {goal.correctionRetry && !goal.baselineUpdate && button("resume", "Retry requested correction")}
              {goal.checkRepairRetry && !goal.baselineUpdate && button("resume", goal.checkRepairVerificationOnly ? "Recheck saved candidate" : "Retry failed-check repair")}
              {goal.status === "failed" && !goal.checkRepairRetry && ["model_tool_denied", "model_protocol_rejected", "model_turn_incomplete", "workspace_execution_unavailable"].includes(goal.reason ?? "")
                && goal.tasks.length > 0 && goal.tasks.every(task => task.status === "complete") && button("resume", "Retry verification")}
              {[...active, "paused", "planned"].includes(goal.status) && button("cancel", "Cancel")}
            </div>
            {goal.stage !== "handoff" && [...active, "paused", "planned"].includes(goal.status) && <form key={goal.notes.length} onSubmit={event => submit(event, "note")}>
              <label className={styles.field}>Founder instruction<textarea name="text" maxLength={300} required /></label>
              <button className={common.close} disabled={busy}>Add instruction</button>
            </form>}
            {goal.notes.length > 0 && <ul>{goal.notes.map((note, index) => <li key={index}>{note}</li>)}</ul>}
            {goal.correction && <p role="status">{goal.correction}</p>}
            {goal.latestChecks && <details open><summary>Exact-candidate verification</summary>
              <p><code>{goal.latestChecks.artifact}</code></p>
              <ul>{goal.latestChecks.checks.map(check => <li key={check.check}>{pretty(check.check)} · {pretty(check.lane ?? "historical check")} · {check.passed ? "Passed" : "Failed"}
                {check.summary && <p>{check.summary}</p>}</li>)}</ul>
              {goal.latestChecks.verification && <p>Verifier <code>{goal.latestChecks.verification.key}</code></p>}
            </details>}
            {goal.review && <section><h3>Independent review</h3><p>{goal.review.finding}</p>
              {goal.review.limitations?.length ? <ul>{goal.review.limitations.map(limit => <li key={limit}>{limit}</li>)}</ul> : null}</section>}
            {goal.candidates.length > 1 && <details><summary>Prior candidates</summary><ul>{goal.candidates.map((item, index) => <li key={index}><code>{item.digest}</code> · {pretty(item.review.result)}</li>)}</ul></details>}
            {goal.artifact && <section><h3>Candidate changes</h3><p><code>{goal.artifact}</code></p>
              <button type="button" className={common.close} onClick={() => void preview().catch(() => setMessage("The patch is unavailable."))}>Preview patch</button>
              {patch && <pre className={styles.patch}>{patch}</pre>}
              {goal.status === "human_review" && <div className={common.controls}>
                {button("resolve", "Accept reviewed patch", { decision: "accept" })}{button("resolve", "Reject reviewed patch", { decision: "reject" })}
              </div>}
              {["human_review", "completed"].includes(goal.status) && !goal.baselineUpdate && !evidenceBlocked && <details><summary>Request changes</summary>
                <form onSubmit={event => submit(event, "request_changes")}>
                  <label className={styles.field}>Review finding<textarea name="text" maxLength={1600} required /></label>
                  <button className={common.close} disabled={busy}>Request changes on this candidate</button>
                </form>
                <form onSubmit={event => submit(event, "replan")}>
                  <label className={styles.field}>Objective requiring a revised scope<textarea name="objective" maxLength={850} required /></label>
                  <button className={common.close} disabled={busy}>Propose a revised contract</button>
                </form></details>}
              {goal.status === "completed" && !goal.deliveryApproved && !goal.baselineUpdate && <div className={common.controls}>
                {button("authorize_delivery", "Authorize local review branch")}
                {goal.destination && button("authorize_delivery", "Authorize draft at " + goal.destination, { destination: goal.destination })}
              </div>}
              {goal.status === "completed" && !goal.destination && <p className={common.muted}>External review awaits an approved destination and a separate publisher credential.</p>}
              {goal.deliveryApproved && !goal.delivery && !goal.deliveryFailure && <p>Review branch preparation approved.</p>}
              {goal.deliveryFailure && <p>Delivery stopped · {pretty(goal.deliveryFailure)} {goal.deliveryFailure === "revalidation_required"
                ? button("revalidate", "Revalidate exact patch")
                : goal.delivery && goal.delivery.destination !== "local-review"
                  ? " · Retry from the separate publisher."
                  : button("retry_delivery", "Retry delivery")}</p>}
              {goal.delivery && goal.delivery.destination !== "local-review" && !goal.publication && <p>
                The separate publisher must verify the deployment audit and publish this exact candidate.
              </p>}
              {goal.publication && <p><a href={goal.publication.url}>Draft review #{goal.publication.number}</a></p>}
              {goal.ci && <div><p>Candidate CI · {pretty(goal.ci.state)}</p>
                {goal.ci.url && <a href={goal.ci.url}>Check run evidence</a>}
                {!!goal.ci.failures.length && <ul>{goal.ci.failures.map(failure => <li key={failure}>{failure}</li>)}</ul>}
                {goal.ci.state === "failure" && !goal.baselineUpdate && button("repair_ci", "Request a repair for these checks")}</div>}
              {goal.delivery && <p>Local review branch <code>{goal.delivery.branch}</code> at <code>{goal.delivery.candidate}</code></p>}
            </section>}
            {goal.followUp && <FollowUpEvidence record={goal.followUp} />}
            {goal.events.length > 0 && <details><summary>Execution and decisions</summary><ol>{goal.events.map((event, index) => <li key={index}>
              {pretty(event.kind)}{event.details.stage && " · " + event.details.stage}
              {event.details.task && " · " + event.details.task}{event.details.name && " · " + event.details.name}
              {event.details.check && " · " + event.details.check + (event.details.passed ? " passed" : " failed")}
              {event.details.input !== undefined && " · " + event.details.input + " input / " + event.details.output + " output tokens"}
              {(event.details.summary || event.details.finding) && <p>{event.details.summary || event.details.finding}</p>}
            </li>)}</ol></details>}
          </article>}
        </section>
        <aside className={common.notice}><h2>Goal history</h2><ul>{overview?.goals.map(goal => <li key={goal.id}>
          <button type="button" disabled={busy} className={common.close} aria-current={goal.id === id}
            onClick={() => select(goal.id)}>{goal.objective} · {pretty(goal.status)}</button>
        </li>)}</ul></aside>
      </div>
    </div>
  </main>;
}

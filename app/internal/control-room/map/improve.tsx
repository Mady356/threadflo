"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { atlas } from "@/lib/living-map/atlas";
import { heldText, improveErrorText, improveFile, improveLimits, improveModes, modeText, ownLimits, ownPlaces, ownScreens, ownStates, type ImproveChange, type ImproveIdea, type ImproveMode, type ImproveView } from "@/lib/living-map/hq-improve-view";
import { personName } from "@/lib/living-map/hq-todos-view";
import { errorText, jobPath, relativeTime } from "@/lib/living-map/hq-work";
import { Glyph } from "./journey-icon";
import { workUrl } from "./journey-model";
import work from "./hq-work.module.css";
import page from "./today.module.css";
import styles from "./improve.module.css";

/**
 * "HQ improves itself" on Work (docs/architecture/hq-improve.md; Figma page 13, frames 121 and 122): what HQ may do by
 * itself, its last look, what it suggests, what it changed and what it learnt. A founder switches it on here, for their
 * own Mac, and off again. The server decides everything; this only shows it.
 */

const endpoint = "/api/internal/hq-worker/improve";
type Load = { status: "loading" | "ready" | "unset" | "failed"; data: ImproveView | null };

/** One GET when Work opens and one each time the workspace snapshot refreshes, like the job list. */
function useImprove(tick: unknown): Load & { reload: () => void } {
  const [state, setState] = useState<Load>({ status: "loading", data: null });
  const [again, setAgain] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    fetch(endpoint, { cache: "no-store", signal: controller.signal }).then(async response => {
      if (controller.signal.aborted) return;
      if (response.status === 404) return setState({ status: "unset", data: null });
      if (!response.ok) throw new Error();
      const value = await response.json() as ImproveView;
      if (!controller.signal.aborted) setState({ status: "ready", data: value });
    }).catch(() => { if (!controller.signal.aborted) setState(previous => previous.data ? previous : { status: "failed", data: null }); });
    return () => controller.abort();
  }, [tick, again]);
  const reload = useCallback(() => setAgain(value => value + 1), []);
  return { ...state, reload };
}

async function send(body: Record<string, unknown>): Promise<{ ok: true; value: Record<string, unknown> } | { ok: false; error: string }> {
  try {
    const response = await fetch(endpoint, { method: "POST", cache: "no-store", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const value = await response.json().catch(() => ({}));
    return response.ok ? { ok: true, value } : { ok: false, error: typeof value?.error === "string" ? value.error : "failed" };
  } catch { return { ok: false, error: "failed" }; }
}

const nameOf = (id: string | null) => id ? atlas[id]?.name ?? id : "Every job";
const times = (seen: number) => seen === 2 ? "came up twice" : seen > 2 ? "came up " + seen + " times" : "";
const shown = 6;

export function Improve({ tick, onChange }: { tick: unknown; onChange: () => void }) {
  const { status, data, reload } = useImprove(tick);
  // What a founder is about to allow. Nothing changes before they press "Switch on".
  const [choice, setChoice] = useState<{ mode: ImproveMode; mac: string } | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [all, setAll] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "warn"; text: string; href?: string } | null>(null);
  // One id for each suggestion and visit: pressing "Build it" twice starts it once.
  const [keys] = useState(() => new Map<string, string>());
  if (status === "unset") return null;

  async function act(body: Record<string, unknown>, done: string, href?: (value: Record<string, unknown>) => string | undefined) {
    setBusy(true); setMessage(null);
    const result = await send(body);
    setBusy(false);
    setMessage(result.ok ? done ? { tone: "ok", text: done, href: href?.(result.value) } : null : { tone: "warn", text: improveErrorText(result.error) ?? errorText(result.error) });
    if (result.ok) { setChoice(null); setAsking(null); }
    reload(); onChange();
    return result.ok;
  }
  const head = (note?: string) => <h2 id="work-improve">HQ improves itself{note && <small>{note}</small>}</h2>;
  if (!data || data.state !== "ready") return <section className={page.section} aria-labelledby="work-improve">{head()}
    <p className={page.sub} role="status">{status === "loading" ? "Loading…" : data?.state === "unstored" ? <>Not set up yet. A founder runs <code>{improveFile}</code> in the HQ database.</> : "HQ can’t show this right now. Try again in a moment."}</p>
  </section>;

  const { mode, held, macs, now, last, ideas, changes, lessons } = data, on = mode !== "off";
  const mac = macs.find(row => row.id === data.mac?.id) ?? null, picked = choice?.mode ?? mode;
  const allow = (next: ImproveMode, id: string) => act({ action: "set", mode: next, mac: id }, next === "run" ? "Switched on. HQ starts when that Mac next asks for work, usually within a minute." : "Switched on. HQ looks when that Mac next asks for work, and only suggests.");
  function choose(next: ImproveMode) {
    setMessage(null);
    if (next === "off") return on ? void act({ action: "set", mode: "off" }, "Switched off. What HQ had started by itself is cancelled. What it merged stays.") : setChoice(null);
    if (!macs.length) return setMessage({ tone: "warn", text: "This runs on your own Mac, and none is enrolled with your account yet.", href: workUrl + "&macs=1" });
    setChoice(next === mode && !held ? null : { mode: next, mac: mac?.id ?? macs[0].id });
  }
  const note = on ? [data.by && "Allowed by " + personName(data.by) + (data.at ? ", " + new Date(data.at).toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : ""), data.mac && "runs on " + data.mac.name].filter(Boolean).join(" · ") : "";

  return <section className={`${page.section} ${styles.improve}`} aria-labelledby="work-improve">
    {head(note)}
    <div className={styles.setting}>
      <div className={styles.modes} role="group" aria-label="What HQ may do by itself">{improveModes.map(name =>
        <button key={name} type="button" aria-pressed={picked === name} disabled={busy} onClick={() => choose(name)}>{modeText[name].name}</button>)}</div>
      {on && !held && !now && !choice && !data.busy && <button type="button" className={work.btn} disabled={busy} onClick={() => void act({ action: "look" }, "")}>Look now</button>}
    </div>
    <p className={page.sub}>{modeText[picked].text}{!on && !choice && " Switch it on and HQ judges one part of the app a day on your Mac, and suggests improvements here."}</p>
    {picked === "run" && <details className={`${work.more} ${styles.screens}`}><summary>Which screens HQ may merge by itself</summary>
      <ul>{Object.entries(ownScreens).map(([id, files]) => <li key={id}><strong>{nameOf(id)}</strong> {files.map(file => file.slice(file.lastIndexOf("/") + 1)).join(", ")}</li>)}</ul></details>}
    {choice && <div className={styles.allow}>
      {macs.length > 1 && <label>On which Mac?<select value={choice.mac} disabled={busy} onChange={event => setChoice({ ...choice, mac: event.target.value })}>{macs.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</select></label>}
      <button type="button" className={work.btn} data-primary disabled={busy} onClick={() => void allow(choice.mode, choice.mac)}>Switch on</button>
      <button type="button" className={work.btn} disabled={busy} onClick={() => setChoice(null)}>Cancel</button>
      <span>{macs.length === 1 && "Runs on " + macs[0].name + ". "}Switch on “Run small jobs without asking” in that Mac’s HQ menu too. Without it every job waits there for a click.</span>
    </div>}
    {message && <p className={work.notice} data-tone={message.tone} role={message.tone === "warn" ? "alert" : "status"}>{message.text}{message.href && <> <Link href={message.href} prefetch={false}>{message.href.includes("macs=1") ? "Macs" : "Open it"}</Link></>}</p>}

    {held && <div className={styles.held} role="alert">
      <span className={page.text}><strong>HQ stopped improving itself</strong><small>{heldText(held.reason).what} {heldText(held.reason).next}</small></span>
      {held.goal && <Link className={work.btn} href={jobPath(held.goal)} prefetch={false}>Open the job</Link>}
      <button type="button" className={work.btn} data-primary disabled={busy} onClick={() => mac ? void allow(mode, mac.id) : choose(mode)}>Start again</button>
    </div>}
    {on && !held && now && <p className={styles.now} role="status">{now.state === "reading" ? "HQ is reading what it found in " + nameOf(now.component) + "."
      : now.queued ? "HQ looks at " + nameOf(now.component) + " next. It starts when " + (data.mac?.name ?? "the Mac") + " asks for work, usually within a minute while it is awake."
      : "HQ is looking at " + nameOf(now.component) + " now. It changes nothing while it looks."}</p>}
    {on && !held && !now && !last && <p className={page.sub} role="status">The first look starts when {data.mac?.name ?? "the Mac"} next asks HQ for work.</p>}
    {on && !data.model && <p className={work.notice} data-tone="warn">HQ has no model to read results with, so it can look but not learn or suggest. Set AI_GATEWAY_API_KEY in Vercel, or switch on Vercel’s OIDC token.</p>}

    {(last || ideas.length > 0 || changes.length > 0 || lessons.length > 0) && <>
      <div className={styles.columns}>
        <div className={styles.column}>
          {last && <div><h3>Last look · {nameOf(last.component)} · {relativeTime(last.finishedAt ?? last.startedAt)}</h3>
            <p className={styles.summary}>{last.summary ?? last.problem}{last.look && <> <Link href={jobPath(last.look)} prefetch={false}>{last.problem ? "Open the job" : "What the agents found"}</Link></>}</p>
            {last.summary && last.problem && !last.summary.startsWith(last.problem) && <p className={page.sub}>{last.problem}</p>}</div>}
          {on || ideas.length ? <div><h3>Suggestions</h3>{!ideas.length ? <p className={page.sub}>Nothing to decide. New ones come with the next look.</p>
            : <ul className={styles.rows}>{ideas.map(idea => <Idea key={idea.id} idea={idea} mode={held ? "off" : mode} busy={busy} asking={asking === idea.id} ask={open => { setMessage(null); setAsking(open ? idea.id : null); }}
              build={() => { if (!keys.has(idea.id)) keys.set(idea.id, crypto.randomUUID());
                return act({ action: "build", id: idea.id, key: keys.get(idea.id) }, "Started as a job. Its plan comes first and needs your approval.", value => typeof value.goal === "string" ? jobPath(value.goal) : undefined); }}
              dismiss={reason => act({ action: "dismiss", id: idea.id, ...(reason && { note: reason }) }, "Put away. HQ won’t suggest it again.")} />)}</ul>}</div> : null}
          {changes.length > 0 && <div><h3>Changed by HQ itself</h3>{mode === "run" && data.full && <p className={page.sub}>{ownLimits.waiting} or more of these wait for you. HQ starts no new one until you decide.</p>}<ul className={styles.rows}>{changes.slice(0, shown).map(change => <Change key={change.goal} change={change} />)}</ul></div>}
        </div>
        {lessons.length > 0 && <div className={styles.column}><div><h3>What HQ has learnt</h3>
          <ul className={styles.rows}>{(all ? lessons : lessons.slice(0, shown)).map(lesson => <li key={lesson.id} className={styles.lesson}>
            <p>{lesson.text}</p>
            <small><span title={lesson.because}>{[nameOf(lesson.component), times(lesson.seen) || relativeTime(lesson.at)].join(" · ")}</span>
              <button type="button" disabled={busy} aria-label={"Forget: " + lesson.text} onClick={() => void act({ action: "forget", id: lesson.id }, "Forgotten. Agents no longer read it, and HQ won’t learn it again.")}>Forget</button></small>
          </li>)}</ul>
          {lessons.length > shown && <button type="button" className={page.fold} aria-expanded={all} onClick={() => setAll(value => !value)}>{all ? "Show fewer" : "Show all " + lessons.length}<Glyph name="chevron-down" /></button>}
        </div></div>}
      </div>
      <p className={page.sub}>An AI model writes suggestions and lessons from HQ’s own jobs, and agents read the lessons before later jobs.{changes.some(change => change.number) && " To undo a change, press Revert on its pull request."}</p>
    </>}
  </section>;
}

function Idea({ idea, mode, busy, asking, ask, build, dismiss }: { idea: ImproveIdea; mode: ImproveMode; busy: boolean; asking: boolean; ask: (open: boolean) => void; build: () => Promise<boolean>; dismiss: (reason: string) => Promise<boolean> }) {
  const [reason, setReason] = useState("");
  const byItself = mode === "run" && idea.small && Object.hasOwn(ownPlaces, idea.component);
  function submit(event: FormEvent) { event.preventDefault(); void dismiss(reason.trim()); }
  return <li className={styles.idea}>
    <span className={page.text}><strong>{idea.title}</strong><small>{idea.why}</small><small>{idea.change}</small>
      <small>{nameOf(idea.component)} · {byItself ? "small: HQ builds it by itself, at most " + ownLimits.builds + " a day" : "its plan needs your approval"}</small></span>
    {!asking && <span className={styles.actions}><button type="button" className={work.btn} disabled={busy} onClick={() => void build()}>Build it</button>
      <button type="button" className={work.btn} data-quiet disabled={busy} onClick={() => ask(true)}>Not this</button></span>}
    {asking && <form className={styles.why} onSubmit={submit}>
      <input value={reason} maxLength={improveLimits.note} autoFocus placeholder="Why not? (optional)" aria-label={"Why not: " + idea.title} onChange={event => setReason(event.target.value)} />
      <button type="submit" className={work.btn} data-primary disabled={busy}>Not this</button>
      <button type="button" className={work.btn} data-quiet disabled={busy} onClick={() => ask(false)}>Cancel</button>
      <small>HQ reads the reason before it suggests anything again.</small>
    </form>}
  </li>;
}

function Change({ change }: { change: ImproveChange }) {
  const { label, tone } = ownStates[change.state];
  return <li className={styles.change}>
    <i data-tone={tone} aria-hidden="true" />
    <span className={page.text}><strong><Link href={jobPath(change.goal)} prefetch={false}>{change.title}</Link></strong>
      <small>{nameOf(change.component)}{change.url && <> · <a href={change.url} target="_blank" rel="noreferrer">pull request {change.number}</a></>} · {relativeTime(change.at)}{change.reason && " · " + change.reason}</small></span>
    <em className={page.chip} data-tone={tone}>{label}</em>
  </li>;
}

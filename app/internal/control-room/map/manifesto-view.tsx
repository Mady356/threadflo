"use client";

import Link from "next/link";
import { useState } from "react";
import { errorText, relativeTime, type WorkerOverviewView } from "@/lib/living-map/hq-work";
import { manifestoEditUrl, manifestoFor, manifestoIds, type LoadedManifesto } from "@/lib/living-map/manifesto";
import { verdictCounts, type AgentVerdict, type VerdictSummary } from "@/lib/living-map/manifesto-verdict";
import { criterionRows, judgeAction, manifestoStatus, verdictView } from "@/lib/living-map/manifesto-view";
import { sessionHref } from "./scoped-sessions";
import { workUrl } from "./journey-model";
import styles from "./manifesto.module.css";

const endpoint = "/api/internal/hq-worker/founder";
const jobUrl = (goal: string) => workUrl + "&job=" + encodeURIComponent(goal);
type Status = "loading" | "ready" | "unset" | "failed";
type Listed = NonNullable<WorkerOverviewView["verdicts"]>[number];

async function send(body: Record<string, unknown>): Promise<{ ok: true; value: Record<string, unknown> } | { ok: false; error: string }> {
  try {
    const response = await fetch(endpoint, { method: "POST", cache: "no-store", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const value = await response.json().catch(() => ({}));
    return response.ok ? { ok: true, value } : { ok: false, error: typeof value?.error === "string" ? value.error : response.status === 404 ? "not_found" : "failed" };
  } catch { return { ok: false, error: "failed" }; }
}

// The files are Markdown. HQ shows their text plainly, without the code marks.
const plain = (text: string) => text.replace(/`/g, "");
const Tag = ({ tone, children }: { tone: string; children: React.ReactNode }) => <em className={styles.tag} data-tone={tone}>{children}</em>;

/** The item's manifesto: purpose, what done means, how to check, and whether founders approved it. */
export function ManifestoSection({ manifesto, verdict, children, title = "Manifesto" }: { manifesto: LoadedManifesto; verdict?: AgentVerdict | null; children?: React.ReactNode; title?: string }) {
  const status = manifestoStatus(manifesto);
  // A fresh verdict marks each criterion. A stale one says nothing here.
  const marks = verdict && verdict.manifestoRevision === manifesto.revision ? criterionRows(verdict, manifesto) : [];
  return <section className={styles.box} aria-label="Manifesto" data-manifesto={manifesto.status}>
    <div className={styles.head}><h2>{title}</h2><Tag tone={status.tone}>{status.label}</Tag></div>
    <small className={styles.sub}>Purpose</small>
    <p>{plain(manifesto.purpose)}</p>
    {children}
    <small className={styles.sub}>Done means</small>
    {manifesto.criteria.length ? <ol className={styles.list}>{manifesto.criteria.map(item => {
      const mark = marks.find(row => row.id === item.id);
      return <li key={item.id}><b>{item.id}</b><span>{item.text}</span>{mark && <Tag tone={mark.tone}>{mark.label}</Tag>}</li>;
    })}</ol> : <p className={styles.small}>No criteria written yet. Until a founder writes them, this item cannot be judged.</p>}
    <small className={styles.sub}>How to check</small>
    <p>{plain(manifesto.check)}</p>
    <details className={styles.more}><summary>{manifesto.extra.length ? "The rest of this manifesto" : "Who it serves, out of scope and evidence so far"}</summary>
      <h3>Who it serves</h3><p>{plain(manifesto.serves)}</p>
      <h3>Out of scope</h3><p>{plain(manifesto.outOfScope)}</p>
      <h3>Evidence so far</h3><p>{plain(manifesto.evidence)}</p>
      {manifesto.extra.map(part => <div key={part.title}><h3>{part.title}</h3><p>{plain(part.text)}</p></div>)}
    </details>
    <div className={styles.actions}>
      <a href={manifestoEditUrl(manifesto.path)} target="_blank" rel="noreferrer">Edit on GitHub ↗</a>
      <span className={styles.small}>{manifesto.status === "approved" ? "Founders approved this by merging its pull request."
        : "A draft until founders merge a pull request that sets it approved."} Revision {manifesto.revision.slice(0, 12)}.</span>
    </div>
  </section>;
}

/** What the two agents found, per criterion, with the files they cited at the commit they read. */
export function VerdictDetail({ verdict, manifesto }: { verdict: AgentVerdict; manifesto: LoadedManifesto | null }) {
  return <>
    <ol className={styles.list}>{criterionRows(verdict, manifesto).map(row => <li key={row.id}>
      <b>{row.id}</b><span>{row.text || "Criterion " + row.id + " of the manifesto revision that was judged"}</span><Tag tone={row.tone}>{row.label}</Tag>
      {row.reasons.map((reason, index) => <small key={index}>{reason}</small>)}
      {row.evidence.map((one, index) => <small key={"e" + index}>
        {one.href ? <a href={one.href} target="_blank" rel="noreferrer">{one.path} ↗</a> : one.path}{one.note && " · " + one.note}</small>)}
    </li>)}</ol>
    {verdict.gaps.length > 0 && <p className={styles.small}>Gaps the agents named: {verdict.gaps.join(" · ")}</p>}
    {verdict.nextCheck && <p className={styles.small}>Next check they suggest: {verdict.nextCheck}</p>}
    {verdict.dropped > 0 && <p className={styles.small}>{verdict.dropped === 1 ? "1 cited path was" : verdict.dropped + " cited paths were"} not in the commit and did not count.</p>}
  </>;
}

/** Records the verdict as an ordinary rating proposal. A founder still approves it in the session. */
export function UseVerdict({ goal, component, verdict, rateable, done }: { goal: string; component: string; verdict: Pick<VerdictSummary, "manifestoRevision" | "level">;
    rateable: boolean; done?: () => void }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; href?: string } | null>(null);
  const stale = verdict.manifestoRevision !== manifestoFor(component)?.revision;
  const blocked = stale ? "The manifesto changed after this verdict." : !rateable ? "This item has no registered goal, so it cannot be rated yet." : "";
  async function run() {
    setBusy(true); setMessage(null);
    const result = await send({ action: "use_verdict", goal });
    setBusy(false);
    if (!result.ok) return setMessage({ text: errorText(result.error) });
    setMessage({ text: "Recorded as a suggested rating that waits for a founder’s approval.",
      href: sessionHref(component, String(result.value.sessionId)) + "&explore=1#decision-" + String(result.value.decisionId) });
    done?.();
  }
  return <div className={styles.actions}>
    <button type="button" className={styles.btn} disabled={busy || Boolean(blocked)} onClick={run}>Use as suggested rating</button>
    <span className={styles.small}>{blocked || `Proposes ${verdict.level}/5 through the usual assessment. Nothing is rated until a founder approves it.`}</span>
    {message && <span className={styles.small} role="status">{message.text} {message.href && <Link href={message.href} prefetch={false}>Review and approve</Link>}</span>}
  </div>;
}

/**
 * The agent verdict on the item brief: Achieved or Not yet, who judged, at which commit and manifesto revision, and
 * "Ask agents to judge". Always labelled as the agents' verdict, never as the item's rating.
 */
export function AgentVerdictBlock({ id, manifesto, status, data, founder, rateable, reload }: { id: string; manifesto: LoadedManifesto | null;
    status: Status; data: WorkerOverviewView | null; founder: boolean; rateable: boolean; reload: () => void }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; href?: string } | null>(null);
  const listed = data?.verdicts?.find(item => item.component === id) as Listed | undefined;
  const full = listed?.criteria ? { ...listed, criteria: listed.criteria, gaps: listed.gaps ?? [], nextCheck: listed.nextCheck ?? "" } as AgentVerdict & Listed : null;
  const view = listed ? verdictView(listed, manifesto?.revision) : null;
  const action = judgeAction({ queue: status, manifesto, jobs: data?.jobs ?? [], component: id });
  async function ask() {
    setBusy(true); setMessage(null);
    const result = await send({ action: "queue_assessment", component: id });
    setBusy(false);
    setMessage(result.ok ? { text: "Queued. A Mac proposes the plan next; nothing is judged until you approve it. Then a person confirms it on the Mac, unless that Mac runs small jobs without asking.", href: jobUrl(String(result.value.goal)) }
      : { text: errorText(result.error) });
    reload();
  }
  return <section className={styles.verdict} aria-label="Agent verdict" data-verdict={view ? (view.stale ? "stale" : listed!.overall) : "none"}>
    <div className={styles.head}>
      <span><strong>Agent verdict</strong>{view && <Tag tone={view.tone}>{view.label}</Tag>}{view?.stale && <Tag tone="warn">Stale</Tag>}</span>
      {view && <span className={styles.small}>{view.count}</span>}
    </div>
    {!view && <p className={styles.small}>{status === "ready" ? "Not judged yet. No agent has judged this item against its manifesto."
      : status === "loading" ? "Checking for a verdict…" : "No verdict to show: the Mac queue is not available on this HQ."}</p>}
    {view && listed && <>
      <p className={styles.small}>{view.judged} · by {view.by} · {relativeTime(listed.judgedAt ?? listed.at)}</p>
      {view.stale ? <p className={styles.small}>{view.staleText}</p>
        : <p className={styles.small}>{view.suggestion}. This is the agents’ suggestion, not a rating: only a founder approves a rating.</p>}
      {full && <VerdictDetail verdict={full} manifesto={manifesto} />}
      {founder && <>
        {!view.stale && <UseVerdict goal={listed.goal} component={id} verdict={listed} rateable={rateable} />}
        <div className={styles.actions}><Link href={jobUrl(listed.goal)} prefetch={false}>Open the judge job</Link></div>
      </>}
    </>}
    {founder && <div className={styles.actions}>
      <button type="button" className={styles.btn} disabled={busy || !action.enabled} onClick={ask}>Ask agents to judge</button>
      <span className={styles.small}>{action.reason} {action.job && <Link href={jobUrl(action.job)} prefetch={false}>Open it</Link>}</span>
      {message && <span className={styles.small} role="status">{message.text} {message.href && <Link href={message.href} prefetch={false}>Open the job</Link>}</span>}
    </div>}
  </section>;
}

/** Achieved / Not yet / Not judged, from the latest verdicts that are not stale. Agent verdicts only. */
export function VerdictCountsLine({ items, data, status }: { items: string[]; data: WorkerOverviewView | null; status: Status }) {
  if (status !== "ready" || !data) return null;
  const known = new Set(manifestoIds());
  const counts = verdictCounts(items.filter(id => known.has(id)), data.verdicts ?? [], id => manifestoFor(id)?.revision);
  return <div className={styles.counts} aria-label="Agent verdicts" data-verdict-counts>
    <span><b>{counts.achieved}</b> achieved</span><span><b>{counts.notYet}</b> not yet</span><span><b>{counts.notJudged}</b> not judged</span>
  </div>;
}

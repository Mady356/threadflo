"use client";

import Link from "next/link";
import { useState } from "react";
import { atlas } from "@/lib/living-map/atlas";
import { manifestoFor } from "@/lib/living-map/manifesto";
import { attentionItems, macLine, macRows, reviewCards, runningCards, runningCount, todayParts, type AttentionItem, type RunningCard, type TodayContext } from "@/lib/living-map/hq-today";
import { errorText, jobPath } from "@/lib/living-map/hq-work";
import { Glyph } from "./journey-icon";
import type { MapSnapshot } from "./map-model";
import type { Reviews } from "./github-changes";
import { WorkQueue } from "./work-queue";
import { AuditIndex } from "./audit-index";
import { command, HowWorkMoves, HqJobs, JobPage, jobUrl, MacsCard, MacsPage, macsUrl, OpenModelCard, RepoPlans, StewardChecks, titleOf, WeekCard, type Queue } from "./hq-work";
import { NotifyCard } from "./hq-notify";
import { JobDrafts, NewJob } from "./hq-slack-notes";
import { Improve } from "./improve";
import styles from "./today.module.css";
import own from "./overview.module.css";
import work from "./hq-work.module.css";

/**
 * Work v2 (Figma page 13, frame 112): the active work, and one button to start new work. Plans that wait for a founder
 * come first, then one list of what runs and what is ready to review. Stopped jobs are one line that opens. Everything
 * else on the old page (every job, plans built part by part, read-only checks, sessions and reviews, Macs and usage) is
 * under one fold, unchanged.
 */

const clock = (value: string) => new Date(value).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
const day = (value: string) => new Date(value).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
const founderOnly = (what: string) => <p role="status">Sign in as a founder to see {what}.</p>;

export function Work({ snapshot, reviews, queue, job, macs }: { reviews: Reviews; snapshot: MapSnapshot; queue: Queue; job?: string | null; macs?: boolean }) {
  // Jobs and Macs are founder-only, like the work queue. The founder API checks again on every request.
  const founder = Boolean(snapshot.notesAllowed && snapshot.author);
  const [writing, setWriting] = useState(false);
  if (founder && job) return <JobPage key={job} snapshot={snapshot} goal={job} tick={snapshot} onChange={queue.reload} />;
  if (founder && macs) return <MacsPage tick={snapshot} />;
  const data = queue.status === "ready" ? queue.data : null;
  const now = Date.now();
  const ctx: TodayContext = { now, clock, day, titleOf: item => titleOf(snapshot, item), revisionOf: id => manifestoFor(id)?.revision,
    itemName: id => atlas[id]?.name ?? snapshot.registry.components.find(item => item.id === id)?.name ?? id };
  const parts = todayParts(data ? attentionItems(data, ctx) : []);
  const plans = parts.waiting.filter(item => item.kind === "plan" || item.kind === "stalled");
  const running = data ? runningCards(data, ctx) : [], review = data ? reviewCards(data, ctx) : [];
  const macRow = data ? macRows(data.devices, data.jobs, now) : [];
  return <div className={`${styles.surface} ${work.hq}`}>
    <header className={styles.head}>
      <div><h1>Work</h1><p>{running.length ? runningCount(running) + " running" : "Nothing is running"}{plans.length ? " · " + (plans.length === 1 ? "1 waits on you" : plans.length + " wait on you") : ""}</p></div>
      {founder && <div className={own.actions}>
        <button type="button" className={work.btn} data-primary aria-expanded={writing} onClick={() => setWriting(value => !value)}><Glyph name={writing ? "x" : "plus"} />{writing ? "Close" : "New work"}</button>
      </div>}
    </header>
    {!founder ? founderOnly(job || macs ? "HQ jobs and Macs" : "the work queue") : <>
      {writing && <section className={own.compose} aria-label="New work">
        <h2>New work</h2>
        <p className={styles.sub}>Say what should be done and which part of Threadflo it is about.</p>
        {queue.status === "ready" ? <NewJob snapshot={snapshot} queue={queue} /> : <p className={styles.sub}>New work needs the Mac queue, which isn’t readable here.</p>}
      </section>}
      {queue.status === "loading" ? <p role="status" className={styles.quietText}>Loading the work…</p>
        : queue.status !== "ready" ? <HqJobs snapshot={snapshot} queue={queue} /> : <>
          {plans.length > 0 && <section className={styles.waiting} aria-labelledby="work-waiting">
            <h2 id="work-waiting">Waiting on you</h2>
            <ul>{plans.map((item, index) => <li key={item.key} className={styles.attention}>
              <Glyph name={item.icon} />
              <span className={styles.text}><strong>{item.title}</strong><small>{item.eyebrow} · {item.detail}</small></span>
              <Link className={work.btn} data-primary={index === 0 || undefined} href={item.href ?? jobPath(item.key.split(":")[1])} prefetch={false}>{item.action}</Link>
            </li>)}</ul>
          </section>}
          <Rows id="work-active" title="Active" note={running.length ? runningCount(running) + " running" : ""} rows={[...running, ...review]} empty="Nothing is running. Start something with New work, or from Slack with @Threadflo HQ." />
          <Stopped items={parts.stopped} tokens={parts.tokens} queue={queue} />
          <p className={styles.sub} style={{ marginTop: 14 }}>{[macLine(macRow), data?.cloud ? "Cloud is on" : ""].filter(Boolean).join(" · ")}{" · "}<Link href={macsUrl} prefetch={false}>Macs</Link></p>
          <Improve tick={snapshot} onChange={queue.reload} />
          <JobDrafts snapshot={snapshot} queue={queue} />
          <details className={own.more}>
            <summary>Everything else<small>all jobs, plans, checks, sessions, Macs and usage</small><Glyph name="chevron-down" /></summary>
            <HqJobs snapshot={snapshot} queue={queue} />
            <RepoPlans queue={queue} />
            <StewardChecks queue={queue} />
            <WorkQueue snapshot={snapshot} feed={reviews.feed} />
            <AuditIndex visible={new Set(snapshot.registry.components.map(item => item.id))} />
            <div className={own.cards}><MacsCard queue={queue} /><NotifyCard queue={queue} /><WeekCard queue={queue} /><OpenModelCard queue={queue} /><HowWorkMoves /></div>
          </details>
        </>}
    </>}
  </div>;
}

/** One line per job, as on Today: its title, what it is doing, where and for how long, and the step in a tag. */
function Rows({ id, title, note, rows, empty }: { id: string; title: string; note: string; rows: RunningCard[]; empty?: string }) {
  return <section className={styles.section} aria-labelledby={id}>
    <h2 id={id}>{title}{note && <small>{note}</small>}</h2>
    {!rows.length ? <p className={styles.sub}>{empty}</p> : <ul className={styles.list}>{rows.map(card => <li key={card.goal}>
      <Link className={styles.job} href={jobUrl(card.goal)} prefetch={false} aria-label={card.title + " · " + card.tag}>
        <i data-tone={card.tone} />
        <span className={styles.text}><strong>{card.title}</strong><small>{[card.line, card.line.includes(card.mac) ? "" : card.mac, card.elapsed].filter(Boolean).join(" · ")}</small></span>
        <em className={styles.chip} data-tone={card.tone}>{card.tag}</em>
        <Glyph name="chevron-right" />
      </Link></li>)}</ul>}
  </section>;
}

/**
 * Jobs that stopped in the last three days, each with why. "Start again" queues the same words as a new job, whose plan
 * needs approval like any other; "Dismiss" puts the stopped job away. Both leave its history on its own page.
 */
function Stopped({ items, tokens, queue }: { items: AttentionItem[]; tokens: AttentionItem[]; queue: Queue }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: "ok" | "warn"; text: string; href?: string } | null>(null);
  // One id for each row and visit: pressing "Start again" twice starts it once.
  const [keys] = useState(() => new Map<string, string>());
  const [open, setOpen] = useState(false);
  const jobs = queue.data?.jobs ?? [];
  if (!items.length && !tokens.length && !message) return null;
  async function send(goal: string, action: "job_retry" | "dismiss") {
    if (!keys.has(goal)) keys.set(goal, crypto.randomUUID());
    setBusy(goal); setMessage(null);
    const result = await command({ action, goal, ...(action === "job_retry" && { key: keys.get(goal) }) });
    setBusy(null);
    setMessage(!result.ok ? { tone: "warn", text: errorText(result.error) }
      : action === "dismiss" ? { tone: "ok", text: "Put away. Its history stays on its own page." }
      : { tone: "ok", text: "Started again as a new job. Its plan comes first and needs your approval.", href: typeof result.value.goal === "string" ? jobUrl(result.value.goal) : undefined });
    queue.reload();
  }
  return <section aria-label="Stopped">
    {tokens.map(item => <p key={item.key} className={styles.stopped} data-plain><Glyph name="wallet" /><span>{item.title}</span>
      {item.href && <Link href={item.href} prefetch={false}>Open job</Link>}</p>)}
    {items.length > 0 && <button type="button" className={styles.stopped} aria-expanded={open} onClick={() => setOpen(value => !value)}>
      <Glyph name="triangle-alert" /><span>{items.length === 1 ? "1 job stopped" : items.length + " jobs stopped"} in the last three days</span><b>{open ? "Hide" : "Start again or dismiss"}</b></button>}
    {message && <p className={work.notice} data-tone={message.tone} role="status">{message.text}{message.href && <> <Link href={message.href} prefetch={false}>Open the new job ›</Link></>}</p>}
    {open && <ul className={styles.list}>{items.map(item => {
      const goal = item.key.split(":")[1], job = jobs.find(one => one.goal === goal);
      return <li key={item.key} className={own.stoppedRow}>
        <Link className={styles.job} data-quiet href={item.href ?? jobUrl(goal)} prefetch={false}>
          <i data-tone="warn" /><span className={styles.text}><strong>{item.title}</strong><small>{item.detail}</small></span><Glyph name="chevron-right" /></Link>
        {job?.state === "failed" && <span className={own.rowActions}>
          {job.kind === "note" && <button type="button" className={work.btn} disabled={busy !== null} onClick={() => void send(goal, "job_retry")}>Start again</button>}
          <button type="button" className={work.btn} disabled={busy !== null} onClick={() => void send(goal, "dismiss")}>Dismiss</button>
        </span>}
      </li>;
    })}</ul>}
  </section>;
}

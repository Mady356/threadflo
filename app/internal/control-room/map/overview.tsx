"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { Play } from "lucide-react";
import { atlas, ROOT_ID } from "@/lib/living-map/atlas";
import { mapRoute } from "@/lib/living-map/component-workspace";
import { journeyEvidence } from "@/lib/living-map/journey-evidence";
import { JOURNEYS } from "@/lib/living-map/journeys";
import { nextUp, sinceLastVisit, type Update } from "@/lib/living-map/today";
import type { InboxItem, InboxPage, InboxSection } from "@/lib/living-map/shared-knowledge";
import { formatTime } from "../control-room-model";
import { goalHref } from "../goals/workspace-location";
import { explorerHref } from "./atlas-page";
import { goalScale } from "./directory";
import { Glyph } from "./journey-icon";
import type { MapSnapshot } from "./map-model";
import { ChangeIcon, RepositoryChanges, type Reviews } from "./github-changes";
import { detailUrl, partLabel } from "./journey-model";
import { sessionHref } from "./scoped-sessions";
import { WorkQueue } from "./work-queue";
import { AuditIndex } from "./audit-index";
import { VerdictCountsLine } from "./manifesto-view";
import { approvalRows, ExhaustedNote, HowWorkMoves, HqJobs, JobPage, MacsCard, MacsPage, macsUrl, StewardChecks, WeekCard, type Queue } from "./hq-work";
import { NotifyCard } from "./hq-notify";
import { FromSlack } from "./hq-slack";
import { JobDrafts, NotesToday } from "./hq-slack-notes";
import styles from "./overview.module.css";
import work from "./hq-work.module.css";

const kindName = { goal: "Goal wording", decision: "Decision", assessment: "Goal assessment", thread: "" };
const queueName = { approvals: "Needs you", threads: "Running now" };

function InboxRow({ item }: { item: InboxItem }) {
  const thread = item.kind === "thread";
  const anchor = thread ? "" : "#decision-" + encodeURIComponent(item.id);
  const component = item.components[0];
  const fields = [item.fixture && "Test fixture", atlas[component]?.name ?? component,
    item.components.length > 1 && `+${item.components.length - 1} more`, kindName[item.kind],
    item.paused && "Paused thread", item.at !== null && formatTime(new Date(item.at).toISOString())];
  return <Link className={styles.row} href={sessionHref(component, item.session) + anchor} prefetch={false} data-kind={item.kind}>
    <Glyph name={thread ? "repeat-2" : "circle-help"} />
    <span><strong>{item.title}</strong><small>{fields.filter(Boolean).join(" · ")}</small></span>
    {thread && <em data-paused={item.paused}>{item.paused ? "Paused" : "Active"}</em>}
    <span className={styles.action}>{thread ? "Open" : item.paused ? "Resume to review" : "Review"}</span>
  </Link>;
}

// A queue with nothing in it is left out of Today. Loading and failure stay visible.
function InboxQueue({ section, viewer, onAccessChanged, extra = [] }: {
  section: InboxSection; viewer: string; onAccessChanged: () => void; extra?: ReactNode[];
}) {
  const [page, setPage] = useState<InboxPage | null>(null);
  const [request, setRequest] = useState<{ after: string | null }>({ after: null });
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ inbox: section });
    if (request.after) params.set("after", request.after);
    setLoading(true);
    setFailed(false);
    fetch("/api/internal/living-map/sessions?" + params, { cache: "no-store", signal: controller.signal })
      .then(async response => {
        if (controller.signal.aborted) return;
        if ([401, 403, 404].includes(response.status)) return onAccessChanged();
        if (!response.ok) throw new Error();
        const result: InboxPage = await response.json();
        if (controller.signal.aborted) return;
        if (result.viewer !== viewer) return onAccessChanged();
        if (!Array.isArray(result.items) || (result.next !== null && typeof result.next !== "string")) throw new Error();
        setPage(previous => {
          if (!previous || !request.after) return result;
          const all = [...previous.items, ...result.items];
          return { ...result, items: [...new Map(all.map(item => [item.id, item])).values()] };
        });
      }).catch(() => {
        if (!controller.signal.aborted) { setPage(null); setFailed(true); }
      }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [section, request, viewer, onAccessChanged]);

  // Keep the first page current without disrupting a founder reading older items.
  useEffect(() => {
    if (request.after || loading || failed) return;
    const refresh = () => { if (document.visibilityState === "visible") setRequest({ after: null }); };
    const interval = window.setInterval(refresh, 60_000);
    return () => window.clearInterval(interval);
  }, [request.after, loading, failed]);

  const count = (page?.items.length ?? 0) + extra.length;
  if (!count && !failed) return null;
  return <section className={styles.section} aria-label={queueName[section]}>
    <h2>{queueName[section]}{count > 0 && <span data-warn={section === "approvals"}>{count}{page?.next && "+"}</span>}</h2>
    {failed ? <div role="status">
      <p>Couldn’t load {section === "threads" ? "your threads" : "approval requests"}.</p>
      <button type="button" onClick={() => setRequest({ after: null })}>Retry</button>
    </div> : !page ? <p role="status">Checking for {section === "threads" ? "active threads" : "requests"}…</p> : <>
      {page.items.map(item => <InboxRow key={item.id} item={item} />)}
      {extra}
      {page.next && <button type="button" disabled={loading} onClick={() => setRequest({ after: page.next })}>
        {loading ? "Loading…" : section === "threads" ? "More active threads" : "More requests"}
      </button>}
      {request.after && <button type="button" disabled={loading} onClick={() => setRequest({ after: null })}>Back to latest</button>}
    </>}
  </section>;
}

// Plan approvals and candidate reviews wait for a founder in the same way as a decision.
function engineeringReviews(snapshot: MapSnapshot) {
  const { goals, available, more } = snapshot.work;
  const rows: ReactNode[] = goals.filter(goal => goal.status === "awaiting_approval" || goal.status === "human_review"
    || goal.followUp?.state === "awaiting_integration").map(goal =>
    <Link key={goal.id} href={goalHref(goal.id)} prefetch={false} className={styles.row}>
      <Glyph name="clock-3" />
      <span><strong>{goal.objective}</strong>
        <small>{goal.followUp?.state === "awaiting_integration" ? "Integration review"
          : goal.status === "human_review" ? "Candidate review" : "Plan approval"} · Engineering</small></span>
      <span className={styles.action}>Review</span>
    </Link>);
  if (available === false) rows.push(<p key="unavailable">Engineering work is unavailable.</p>);
  if (more) rows.push(<Link key="more" className={styles.more} href="/internal/control-room/goals" prefetch={false}>Open all engineering goals ›</Link>);
  return rows;
}

const founderOnly = (what: string) => <p role="status">Sign in as a founder to see {what}.</p>;

// Counts map items only. An approved rating wins; the rest are suggestions from the saved review.
function Glance({ snapshot, queue }: { snapshot: MapSnapshot; queue: Queue }) {
  const registered = new Set(snapshot.registry.components.map(item => item.id));
  const items = Object.values(JOURNEYS).filter(entry => registered.has(entry.componentId));
  if (!items.length) return null;
  const approved = items.filter(entry => snapshot.assessments[entry.componentId]).length;
  const levels = goalScale.map(() => 0);
  let open = 0;
  for (const entry of items) {
    const score = snapshot.assessments[entry.componentId]?.assessment.score ?? journeyEvidence[entry.id]?.score;
    if (score && score <= levels.length) levels[score - 1]++;
    else open++;
  }
  const rows = [...goalScale.map(([name], index) => [name, levels[index]] as const).reverse(), ["Not assessed", open] as const]
    .filter(([, total]) => total > 0);
  return <section className={styles.card} aria-label="Map at a glance">
    <h2>Map at a glance</h2>
    <small>{items.length} items · {approved ? approved + " founder-approved" : "none founder-approved yet"}</small>
    {rows.map(([name, total]) => <div key={name} className={styles.meter}>
      <span>{name}</span><span>{total}</span>
      <i><b style={{ width: total / items.length * 100 + "%" }} /></i>
    </div>)}
    {approved < items.length && <small>Unapproved ratings are suggestions from the 12 Dec review.</small>}
    {/* Agent verdicts are counted apart. They are never a founder-approved rating. */}
    {queue.status === "ready" && <>
      <small style={{ marginTop: 14 }}>Agent verdicts against each manifesto</small>
      <VerdictCountsLine items={items.map(entry => entry.componentId)} data={queue.data} status={queue.status} />
    </>}
  </section>;
}

const clock = (value: string) => new Date(value).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
// "today at 18:40", "yesterday at 18:40" or "on 12 December at 18:40", in the reader's own time zone.
function visitTime(value: string) {
  const date = new Date(value);
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(date).setHours(0, 0, 0, 0)) / 86_400_000);
  return (days === 0 ? "today" : days === 1 ? "yesterday" : "on " + date.toLocaleDateString("en-GB", { day: "numeric", month: "long" }))
    + " at " + clock(value);
}
const shortTime = (value: string) => visitTime(value).replace(/^(today at|on) /, "");
const updateIcon: Record<string, string> = { note: "notebook-tabs", session: "messages-square", output: "file-check-2",
  decision: "circle-help", approval: "check-check", handoff: "send", assignment: "bot" };

// The co-founder's ledger entries and GitHub's pull request updates, merged. Hidden when nothing changed.
function Updates({ rows, reviews }: { rows: Update[]; reviews: Reviews }) {
  const [all, setAll] = useState(false);
  const { feed } = reviews;
  if (!rows.length) return null;
  const day = new Date(feed.checkedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  return <section className={styles.section} aria-label="Since you were last here">
    <h2>Since you were last here<small>{rows.length === 1 ? "1 update" : rows.length + " updates"}</small></h2>
    {feed.source !== "github" && <p>{feed.source === "snapshot" ? "Pull requests come from the saved review of " + day + ". Automatic GitHub checks are off."
      : "GitHub could not be reached. Pull requests are as of " + day + "."}</p>}
    {(all ? rows : rows.slice(0, 8)).map(row => {
      const body = <>
        {row.kind === "pull" ? <ChangeIcon state={row.state ?? ""} /> : <Glyph name={updateIcon[row.kind]} />}
        <span><strong>{row.title}</strong>
          <small>{row.detail} · <time dateTime={row.at}>{shortTime(row.at)}</time></small></span>
        <Glyph name={row.kind === "pull" ? "arrow-up-right" : "chevron-right"} />
      </>;
      return row.kind === "pull"
        ? <a key={row.id} className={styles.row} data-update={row.state} href={row.href} target="_blank" rel="noreferrer">{body}</a>
        : <Link key={row.id} className={styles.row} data-update={row.kind} href={row.href} prefetch={false}>{body}</Link>;
    })}
    {rows.length > 8 && <button type="button" aria-expanded={all} onClick={() => setAll(value => !value)}>
      {all ? "Show fewer" : "Show all " + rows.length}</button>}
  </section>;
}

function NextUp({ snapshot, visible }: { snapshot: MapSnapshot; visible: ReadonlySet<string> }) {
  const rows = nextUp(snapshot.today?.entries ?? [], visible, snapshot.assessments);
  if (!rows.length) return null;
  return <section className={styles.section} aria-label="Next up">
    <h2>Next up<small>{rows.some(row => row.recent) ? "From recent work, then the App modules" : "From the App modules"}</small></h2>
    {rows.map(({ id, entry, check }) => {
      const active = snapshot.activity?.[id]?.latest;
      return <div key={id} className={styles.next}>
        <span><small>{entry.name} · {partLabel(entry)} · next check</small><strong>{check}</strong></span>
        <Link className={styles.action} href={sessionHref(id, active?.id ?? "new") + "&explore=1"} prefetch={false}>
          <Play size={14} aria-hidden="true" />{active ? "Resume session" : "Start work"}</Link>
      </div>;
    })}
  </section>;
}

// Only a recorded observation describes a connection, as on the item's own page.
function Integrations({ visible }: { visible: ReadonlySet<string> }) {
  const rows = JOURNEYS.integrations.kids.map(id => JOURNEYS[id]).filter(entry => visible.has(entry.componentId));
  if (!rows.length) return null;
  return <section className={styles.card} aria-label="Integrations">
    <h2>Integrations</h2>
    <dl className={styles.pairs}>{rows.map(entry => <div key={entry.id}>
      <dt><Link href={detailUrl(entry)} prefetch={false}>{entry.name}</Link></dt>
      <dd>{atlas[entry.componentId]?.connection?.[0][1] ?? "Not checked"}</dd>
    </div>)}</dl>
  </section>;
}

function Founders({ snapshot }: { snapshot: MapSnapshot }) {
  const founders = snapshot.today?.founders;
  if (!founders?.length) return null;
  return <section className={styles.card} aria-label="Founders">
    <h2>Founders</h2>
    <dl className={styles.pairs}>{founders.map((founder, index) => <div key={index}>
      <dt>{founder.name}</dt>
      <dd data-here={founder.self || undefined}>{founder.self || !founder.seen ? "Here now"
        : "Last here " + shortTime(founder.seen)}</dd>
    </div>)}</dl>
  </section>;
}

export function Today({ snapshot, reviews, queue, onAccessChanged }: { reviews: Reviews; snapshot: MapSnapshot; queue: Queue; onAccessChanged: () => void }) {
  const goal = snapshot.itemGoals?.[ROOT_ID]?.text ?? atlas[ROOT_ID].goal;
  const visible = new Set(snapshot.registry.components.map(item => item.id));
  const { today } = snapshot;
  const updates = today ? sinceLastVisit(today.entries, reviews.feed, visible, today.since) : [];
  const founder = Boolean(snapshot.notesAllowed && snapshot.author);
  // Plans waiting for a founder, or for a person at a Mac, join "Needs you". The workspace reads the queue once for the
  // whole page, on the snapshot's refresh; nothing else polls it.
  return <div className={styles.surface}>
    <div className={styles.body}>
      <header><h1>Today</h1>
        <p>{new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}.
          {today && (today.since ? " You were last here " + visitTime(today.since) + "."
            : updates.length ? " This is your first visit, so the latest updates are shown." : " This is your first visit.")}</p></header>
      {snapshot.notesAllowed && snapshot.author ? <>
        <InboxQueue key={"approvals:" + snapshot.author} section="approvals" viewer={snapshot.author} onAccessChanged={onAccessChanged}
          extra={[...approvalRows(snapshot, queue, styles.row, styles.action), ...engineeringReviews(snapshot)]} />
        <ExhaustedNote queue={queue} />
        <InboxQueue key={"threads:" + snapshot.author} section="threads" viewer={snapshot.author} onAccessChanged={onAccessChanged} />
      </> : founderOnly("approval requests and active threads")}
      {today ? <Updates rows={updates} reviews={reviews} /> : <RepositoryChanges reviews={reviews} visible={visible} />}
      {/* What the founders sent to HQ from Slack comes first; the passive "From Slack" list stays below it. */}
      {founder && <NotesToday snapshot={snapshot} queue={queue} />}
      {founder && <FromSlack snapshot={snapshot} queue={queue} />}
      {snapshot.notesAllowed && <NextUp snapshot={snapshot} visible={visible} />}
    </div>
    <aside className={styles.rail}>
      <Glance snapshot={snapshot} queue={queue} />
      <Integrations visible={visible} />
      <Founders snapshot={snapshot} />
      {founder && <NotifyCard queue={queue} />}
      <section className={styles.card} aria-label="Threadflo goal">
        <h2>Threadflo goal</h2>
        <p>{goal}</p>
        <div className={styles.links}>
          <Link href={explorerHref(ROOT_ID)} prefetch={false}>Goal details ›</Link>
          <Link href={mapRoute + "?area=improvements"} prefetch={false}>Improvements ›</Link>
          <Link href={mapRoute + "?area=history"} prefetch={false}>History ›</Link>
        </div>
      </section>
    </aside>
  </div>;
}

export function Work({ snapshot, reviews, queue, job, macs }: { reviews: Reviews; snapshot: MapSnapshot; queue: Queue; job?: string | null; macs?: boolean }) {
  // Jobs and Macs are founder-only, like the work queue. The founder API checks again on every request.
  const founder = Boolean(snapshot.notesAllowed && snapshot.author);
  if (founder && job) return <JobPage key={job} snapshot={snapshot} goal={job} tick={snapshot} onChange={queue.reload} />;
  if (founder && macs) return <MacsPage tick={snapshot} />;
  return <div className={`${styles.surface} ${work.hq}`}>
    <div className={styles.body}>
      <header className={work.head}>
        <div><h1>Work</h1><p>HQ jobs, open reviews, sessions, notes and engineering goals.</p></div>
        {founder && <Link className={work.btn} href={macsUrl} prefetch={false}><Glyph name="monitor" />Macs</Link>}
      </header>
      {founder ? <>
        <JobDrafts snapshot={snapshot} queue={queue} />
        <HqJobs snapshot={snapshot} queue={queue} />
        <StewardChecks queue={queue} />
        <WorkQueue snapshot={snapshot} feed={reviews.feed} />
      </> : founderOnly(job || macs ? "HQ jobs and Macs" : "the work queue")}
      <AuditIndex visible={new Set(snapshot.registry.components.map(item => item.id))} />
    </div>
    {founder && <aside className={styles.rail}>
      <HowWorkMoves />
      <MacsCard queue={queue} />
      <NotifyCard queue={queue} />
      <WeekCard queue={queue} />
    </aside>}
  </div>;
}

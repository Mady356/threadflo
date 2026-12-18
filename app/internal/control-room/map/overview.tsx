"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { atlas, ROOT_ID } from "@/lib/living-map/atlas";
import { mapRoute } from "@/lib/living-map/component-workspace";
import { journeyEvidence } from "@/lib/living-map/journey-evidence";
import { JOURNEYS } from "@/lib/living-map/journeys";
import type { InboxItem, InboxPage, InboxSection } from "@/lib/living-map/shared-knowledge";
import { formatTime } from "../control-room-model";
import { goalHref } from "../goals/workspace-location";
import { explorerHref } from "./atlas-page";
import { goalScale } from "./directory";
import { Glyph } from "./journey-icon";
import type { MapSnapshot } from "./map-model";
import { RepositoryChanges, type Reviews } from "./github-changes";
import { sessionHref } from "./scoped-sessions";
import { WorkQueue } from "./work-queue";
import { AuditIndex } from "./audit-index";
import styles from "./overview.module.css";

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
function Glance({ snapshot }: { snapshot: MapSnapshot }) {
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
  </section>;
}

export function Today({ snapshot, reviews, onAccessChanged }: { reviews: Reviews; snapshot: MapSnapshot; onAccessChanged: () => void }) {
  const goal = snapshot.itemGoals?.[ROOT_ID]?.text ?? atlas[ROOT_ID].goal;
  const visible = new Set(snapshot.registry.components.map(item => item.id));
  return <div className={styles.surface}>
    <div className={styles.body}>
      <header><h1>Today</h1>
        <p>{new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}</p></header>
      {snapshot.notesAllowed && snapshot.author ? <>
        <InboxQueue key={"approvals:" + snapshot.author} section="approvals" viewer={snapshot.author} onAccessChanged={onAccessChanged}
          extra={engineeringReviews(snapshot)} />
        <InboxQueue key={"threads:" + snapshot.author} section="threads" viewer={snapshot.author} onAccessChanged={onAccessChanged} />
      </> : founderOnly("approval requests and active threads")}
      <RepositoryChanges reviews={reviews} visible={visible} title="Since you were last here" />
    </div>
    <aside className={styles.rail}>
      <Glance snapshot={snapshot} />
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

export function Work({ snapshot, reviews }: { reviews: Reviews; snapshot: MapSnapshot }) {
  return <div className={styles.surface}>
    <div className={styles.body}>
      <header><h1>Work</h1><p>Open reviews, sessions, notes and engineering goals, by map item.</p></header>
      {snapshot.notesAllowed && snapshot.author ? <WorkQueue snapshot={snapshot} feed={reviews.feed} /> : founderOnly("the work queue")}
      <AuditIndex visible={new Set(snapshot.registry.components.map(item => item.id))} />
    </div>
  </div>;
}

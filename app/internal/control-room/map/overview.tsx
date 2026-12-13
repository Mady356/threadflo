"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { atlas, ROOT_ID } from "@/lib/living-map/atlas";
import { mapRoute } from "@/lib/living-map/component-workspace";
import type { InboxItem, InboxPage, InboxSection } from "@/lib/living-map/shared-knowledge";
import { formatTime } from "../control-room-model";
import { goalHref } from "../goals/workspace-location";
import { explorerHref } from "./atlas-page";
import type { MapSnapshot } from "./map-model";
import { RepositoryChanges, type Reviews } from "./github-changes";
import { sessionHref } from "./scoped-sessions";
import { WorkQueue } from "./work-queue";
import { AuditIndex } from "./audit-index";
import styles from "./overview.module.css";

const kindName = { goal: "Goal wording", decision: "Decision", assessment: "Goal assessment", thread: "" };
const queueName = { approvals: "Waiting for approval", threads: "Active threads" };

function InboxRow({ item }: { item: InboxItem }) {
  const thread = item.kind === "thread";
  const anchor = thread ? "" : "#decision-" + encodeURIComponent(item.id);
  const component = item.components[0];
  const fields = [item.fixture && "Test fixture", atlas[component]?.name ?? component,
    item.components.length > 1 && `+${item.components.length - 1} more`, kindName[item.kind],
    item.paused && "Paused thread", item.at !== null && formatTime(new Date(item.at).toISOString())];
  return <Link className={styles.row} href={sessionHref(component, item.session) + anchor} prefetch={false}>
    <span><small>{fields.filter(Boolean).join(" · ")}</small><strong>{item.title}</strong></span>
    <span className={styles.action}>{thread ? "Open" : item.paused ? "Resume to review" : "Review"} ›</span>
  </Link>;
}

function InboxQueue({ section, viewer, onAccessChanged }: {
  section: InboxSection; viewer: string; onAccessChanged: () => void;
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

  const empty = section === "threads" ? "No active threads." : "No requests waiting for your approval.";
  return <section className={styles.section} aria-label={queueName[section]}>
    <h2>{queueName[section]}</h2>
    {failed ? <div role="status">
      <p>Couldn’t load {section === "threads" ? "your threads" : "approval requests"}.</p>
      <button type="button" onClick={() => setRequest({ after: null })}>Retry</button>
    </div> : !page ? <p role="status">Checking for {section === "threads" ? "active threads" : "requests"}…</p> : <>
      {page.items.length ? page.items.map(item => <InboxRow key={item.id} item={item} />) : <p>{empty}</p>}
      {page.next && <button type="button" disabled={loading} onClick={() => setRequest({ after: page.next })}>
        {loading ? "Loading…" : section === "threads" ? "More active threads" : "More requests"}
      </button>}
      {request.after && <button type="button" disabled={loading} onClick={() => setRequest({ after: null })}>Back to latest</button>}
    </>}
  </section>;
}

function EngineeringReviews({ snapshot }: { snapshot: MapSnapshot }) {
  const { goals, available, more } = snapshot.work;
  const reviews = goals.filter(goal => goal.status === "awaiting_approval" || goal.status === "human_review"
    || goal.followUp?.state === "awaiting_integration");
  if (!reviews.length && !more && available !== false) return null;
  return <section className={styles.section} aria-label="Engineering reviews">
    <h2>Engineering reviews</h2>
    {available === false && <p>Engineering work is unavailable.</p>}
    {reviews.map(goal => <Link key={goal.id} href={goalHref(goal.id)} prefetch={false} className={styles.row}>
      <span><small>{goal.followUp?.state === "awaiting_integration" ? "Integration review"
        : goal.status === "human_review" ? "Candidate review" : "Plan approval"}</small>
        <strong>{goal.objective}</strong></span>
      <span className={styles.action}>Review ›</span>
    </Link>)}
    {more && <Link href="/internal/control-room/goals" prefetch={false}>Open all engineering goals ›</Link>}
  </section>;
}

export function Overview({ snapshot, reviews, onAccessChanged }: { reviews: Reviews; snapshot: MapSnapshot; onAccessChanged: () => void }) {
  const goal = snapshot.itemGoals?.[ROOT_ID]?.text ?? atlas[ROOT_ID].goal;
  return <div className={styles.surface}>
    <div className={styles.body}>
      <h1>Overview</h1>
      {snapshot.notesAllowed && snapshot.author ? <>
        <WorkQueue snapshot={snapshot} feed={reviews.feed} />
        <InboxQueue key={"approvals:" + snapshot.author} section="approvals" viewer={snapshot.author} onAccessChanged={onAccessChanged} />
        <EngineeringReviews snapshot={snapshot} />
        <InboxQueue key={"threads:" + snapshot.author} section="threads" viewer={snapshot.author} onAccessChanged={onAccessChanged} />
      </> : <p role="status">Sign in as a founder to see approval requests and active threads.</p>}
      <AuditIndex visible={new Set(snapshot.registry.components.map(item => item.id))} />
      <RepositoryChanges reviews={reviews} visible={new Set(snapshot.registry.components.map(item => item.id))} />
      <section className={styles.section} aria-label="Threadflo goal">
        <h2>Threadflo goal</h2>
        <p>{goal}</p>
        <div className={styles.links}>
          <Link href={explorerHref(ROOT_ID)} prefetch={false}>Goal details ›</Link>
          <Link href={mapRoute + "?area=improvements"} prefetch={false}>Improvements ›</Link>
          <Link href={mapRoute + "?area=history"} prefetch={false}>History ›</Link>
        </div>
      </section>
    </div>
  </div>;
}

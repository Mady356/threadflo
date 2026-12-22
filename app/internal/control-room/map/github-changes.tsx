"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, GitMerge, GitPullRequest, GitPullRequestDraft, RefreshCw } from "lucide-react";
import { reviewRows, snapshot, type ReviewFeed } from "@/lib/living-map/github-changes";
import { detailUrl } from "./journey-model";
import styles from "./github-changes.module.css";

export function useReviewFeed(enabled: boolean, onAccessChanged: () => void) {
  const [feed, setFeed] = useState<ReviewFeed>(snapshot);
  const [busy, setBusy] = useState(false);
  const request = useRef<((force: boolean) => void) | null>(null);
  useEffect(() => {
    if (!enabled) {
      setFeed(snapshot);
      setBusy(false);
      return;
    }
    let current: AbortController | null = null;
    const check = async (force = false) => {
      if (current || document.visibilityState === "hidden") return;
      const controller = new AbortController();
      current = controller;
      setBusy(true);
      try {
        const res = await fetch("/api/internal/living-map/atlas?reviews=" + (force ? "refresh" : "1"),
          { signal: controller.signal, cache: "no-store" });
        if (controller.signal.aborted) return;
        if ([401, 403, 404].includes(res.status)) {
          setFeed(snapshot);
          onAccessChanged();
          return;
        }
        if (!res.ok) throw new Error();
        const result: ReviewFeed = await res.json();
        if (!Array.isArray(result.requests) || !result.checkedAt) throw new Error();
        if (!controller.signal.aborted) setFeed(result);
      } catch {
        if (!controller.signal.aborted) setFeed(previous =>
          previous.source === "github" ? { ...previous, source: "stale" } :
          previous.source === "stale" ? previous : { ...snapshot, source: "unavailable" });
      } finally {
        current = null;
        if (!controller.signal.aborted) setBusy(false);
      }
    };
    request.current = check;
    const visible = () => void check();
    void check();
    const timer = window.setInterval(visible, 300_000);
    document.addEventListener("visibilitychange", visible);
    return () => {
      request.current = null;
      current?.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [enabled, onAccessChanged]);
  return { feed, busy, refresh: () => request.current?.(true) };
}

export type Reviews = ReturnType<typeof useReviewFeed>;

export function ReviewStamp({ feed, busy, refresh }: Reviews) {
  const date = new Date(feed.checkedAt);
  const day = date.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  const time = date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const label = feed.source === "snapshot" ? "Snapshot · " + day :
    feed.source === "unavailable" ? "Offline · " + day :
    feed.source === "stale" ? "Stale · " + day : "Checked " + time;
  return <span className={styles.stamp}>
    <time dateTime={feed.checkedAt} title={date.toLocaleString()}>{busy ? "Checking GitHub…" : label}</time>
    {feed.source !== "snapshot" && <button type="button" onClick={refresh} aria-label="Refresh GitHub changes"
      disabled={busy} title="Refresh GitHub changes"><RefreshCw size={14} /></button>}
  </span>;
}

export function ChangeIcon({ state }: { state: string }) {
  if (state === "Merged") return <GitMerge size={15} />;
  return state === "Draft" ? <GitPullRequestDraft size={15} /> : <GitPullRequest size={15} />;
}

export function RepositoryChanges({ reviews, visible, title = "GitHub changes" }: {
  reviews: Reviews; visible: ReadonlySet<string>; title?: string;
}) {
  const { feed } = reviews;
  const [expanded, setExpanded] = useState(false);
  const rows = reviewRows(feed, visible);
  const linked = rows.filter(r => r.direct.length > 0).length;
  const changed = rows.filter(r => r.changes.length).length;
  const updates = Math.max(4, changed);
  if (!rows.length) return null;
  return <section className={styles.panel} aria-label="GitHub changes">
    <div className={styles.header}><h2>{title}</h2><ReviewStamp {...reviews} /></div>
    <details className={styles.coverage}>
      <summary>{linked} linked pull requests · {feed.scanned} recent requests checked for file matches</summary>
      <p>{feed.source === "snapshot" ? "Showing the saved review. Automatic GitHub checks are off." :
        feed.source === "github" ? "Checks run every five minutes while this view or a component brief is open." :
        "GitHub could not be reached. The last available results are shown."} Last checked {new Date(feed.checkedAt).toLocaleString()}.</p>
      <p>Discovery checks up to 100 files per request. {feed.limited > 0 && feed.limited + " file lists were partial. "}
        Matching files and follow-up branches suggest possible links. Only direct links are checked for changes against the saved review.
        Ratings stay as approved.</p>
    </details>
    {changed > 0 && <p className={styles.notice}>{changed === 1 ? "1 pull request has" : changed + " pull requests have"} changed since the saved review.</p>}
    {(expanded ? rows : rows.slice(0, updates)).map(row => <div key={row.number} className={styles.item}>
      <a className={styles.title} data-state={row.state} target="_blank" rel="noreferrer"
        href={"https://github.com/Mady356/threadflo/pull/" + row.number}>
        <ChangeIcon state={row.state} /><span>{row.title}</span>
        <small>#{row.number}</small><small>{row.state}</small><ArrowUpRight size={14} />
      </a>
      <div className={styles.refs}>
        {row.changes.length > 0 && <strong>{row.changes.join(" · ")}</strong>}
        {row.direct.map(j => <Link key={j.id} prefetch={false} href={detailUrl(j)}>{j.name} ›</Link>)}
        {row.matches.map(j => <Link key={j.id} prefetch={false} href={detailUrl(j)}>{row.basedOn ? "Possible link" : "File match"} · {j.name} ›</Link>)}
      </div>
    </div>)}
    {rows.length > updates && <button className={styles.more} type="button" aria-expanded={expanded}
      onClick={() => setExpanded(v => !v)}>{expanded ? "Show fewer" : "Show all " + rows.length}</button>}
  </section>;
}

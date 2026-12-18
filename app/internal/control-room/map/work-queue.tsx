"use client";

import { useState } from "react";
import { mapHref } from "@/lib/living-map/component-workspace";
import { queueRows, sections, type Section, type QueueRow } from "@/lib/living-map/work-queue";
import type { ReviewFeed } from "@/lib/living-map/github-changes";
import type { MapSnapshot } from "./map-model";
import { goalHref } from "../goals/workspace-location";
import styles from "./work-queue.module.css";

function description(row: QueueRow) {
  const { a, goals, changes, state } = row;
  return [a.pending && (a.pending + " awaiting approval"), a.latest?.assignee &&
    (a.latest.assignee.slice(7) + (a.latest.expired ? " · access unavailable" : " assigned")),
    a.sessions && (a.sessions === 1 ? "1 session" : a.sessions + " sessions"),
    a.notes && (a.notes === 1 ? "1 note" : a.notes + " notes"),
    goals.length && (goals.length === 1 ? "1 related goal" : goals.length + " related goals"),
    changes.length && "PR changed", state === "stale" && "Stale evidence", state === "failing" && "Failed check"]
    .filter(Boolean).join(" · ");
}

export function WorkQueue({ snapshot, feed }: {
  snapshot: MapSnapshot; feed: ReviewFeed;
}) {
  const [filter, setFilter] = useState<Section | "All">("All");
  const [limit, setLimit] = useState(5);
  if (!snapshot.notesAllowed || !snapshot.author) return null;
  if (!snapshot.activity) return <p role="status">Work queue unavailable. The inbox below loads separately.</p>;
  const rows = queueRows(snapshot.registry.components, snapshot.activity, snapshot.work, feed).filter(row => row.flags.length);
  const shown = filter === "All" ? rows : rows.filter(row => row.flags.includes(filter));
  return <section className={styles.queue} aria-label="Work queue">
    <div className={styles.heading}><h2>Work queue</h2>
      <small>{snapshot.checkedAt && "Checked " + new Date(snapshot.checkedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</small>
    </div>
    <div className={styles.filters}>
      {(["All", ...sections] as const).map(key => <button type="button" key={key} aria-pressed={key === filter}
        onClick={() => { setFilter(key); setLimit(5); }}>
        {key} <span>{key === "All" ? rows.length : rows.filter(row => row.flags.includes(key)).length}</span>
      </button>)}
    </div>
    <small>Counts are by component. {feed.source !== "github" && (feed.source === "stale" ? "GitHub data is stale. " : "GitHub is showing a saved review. ")}
      {!snapshot.work.available ? " Engineering data is unavailable." : snapshot.work.more && " Only recent engineering goals are shown."}</small>
    {shown.slice(0, limit).map(row => {
      const href = mapHref(row.id) + "&explore=1";
      return <a key={row.id} className={styles.row} href={href}>
        <span><strong>{row.name}</strong><small>{description(row)}</small></span><span aria-hidden="true">›</span>
      </a>;
    })}
    {!shown.length && <p>No matching activity in this view.</p>}
    {shown.length > limit && <button type="button" onClick={() => setLimit(limit + 10)}>Show more components</button>}
  </section>;
}

export function ComponentWorkPanel({ snapshot, id, feed }: { snapshot: MapSnapshot; id: string; feed: ReviewFeed }) {
  if (!snapshot.notesAllowed || !snapshot.author || !snapshot.activity) return null;
  const row = queueRows(snapshot.registry.components.filter(c => c.id === id), snapshot.activity, snapshot.work, feed)[0];
  if (!row) return null;
  const { a, changes, goals } = row;
  const session = (value: string) => mapHref(id, "map", "work") + "&session=" + encodeURIComponent(value) + "&explore=1";
  return <section className={styles.detail} aria-label="Current work">
    <h3>Current work</h3>
    <small>{description(row) || "No recent work listed."}</small>
    {!snapshot.work.available && <small>Engineering data is unavailable.</small>}
    {a.decision && <a href={session(a.decision.session) + "#decision-" + a.decision.id}>
      {a.decision.fixture && "Fixture · "}{a.decision.paused ? "Open paused review" : "Review decision"} ›</a>}
    {a.latest && <a href={session(a.latest.id)}>Open session · {a.latest.title} ›</a>}
    {a.notes > 0 && <a href={mapHref(id, "map", "notes") + "&manage=notes"}>Manage notes ›</a>}
    {goals.map(goal => <a key={goal.id} href={goalHref(goal.id, id)}>
      {goal.status.replaceAll("_", " ")} · {goal.objective} ›</a>)}
    {changes.map(link => <a key={link.number} href={link.href + "/files"} target="_blank" rel="noreferrer">
      Recheck #{link.number} · {link.changes.join(" · ")} ↗</a>)}
    <a href={session("new") + "&focus=audit"}>Prepare session from audit ›</a>
  </section>;
}

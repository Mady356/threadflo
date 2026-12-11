"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { Component, ComponentNote } from "@/lib/living-map/component-workspace";
import { decisionStatusLabel } from "@/lib/living-map/scoped-session";
import { itemType } from "./directory-model";
import { MapDialog } from "./map-dialog";
import { areaName } from "./map-model";
import { sessionHref, useDecisionHistory, useSessionIndex } from "./scoped-sessions";
import styles from "./workspace.module.css";

export function KnowledgeDialog({ item, enabled, close }: { item: Component; enabled: boolean; close: () => void }) {
  const history = useDecisionHistory(item.id, enabled);
  const { data: index } = useSessionIndex(item.id, enabled);
  const [notes, setNotes] = useState<ComponentNote[] | null>(null);
  const [notesError, setNotesError] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    const request = new AbortController();
    fetch("/api/internal/living-map/notes?" + new URLSearchParams({ component: item.id }), { cache: "no-store", signal: request.signal })
      .then(async response => {
        if (!response.ok) throw new Error();
        const result = await response.json();
        if (!request.signal.aborted) setNotes(result.notes);
      })
      .catch(() => { if (!request.signal.aborted) setNotesError(true); });
    return () => request.abort();
  }, [enabled, item.id]);
  const accepted = history.decisions.filter(record => record.status === "approved" && record.authority);
  const indexed = index?.indexed.filter(record => record.components.includes(item.id) && record.authority) ?? [];
  const pending = history.decisions.filter(record => record.status !== "approved" && record.status !== "superseded");
  return <MapDialog label="Notes & decisions" close={close}>
    <span className={styles.eyebrow}>{itemType(item)}</span>
    <h2>Notes &amp; decisions</h2>
    <p>{itemType(item)} / {areaName(item)}</p>
    <div className={styles.dialogKnowledge}>
      <section aria-label="Notes">
        <h3>Notes</h3>
        {notes?.length ? notes.slice(0, 3).map(note => <p key={note.id}>{note.text}</p>)
          : <p>{!enabled ? "Local founder access is required to read or edit working notes." : notesError ? "Notes are unavailable."
            : notes ? "No observations recorded." : "Loading notes…"}</p>}
      </section>
      <section aria-label="Accepted decisions">
        <h3>Accepted decisions</h3>
        {accepted.length ? accepted.map(record => <article key={record.id} className={styles.dialogDecision}>
          <Link href={sessionHref(item.id, record.sessionId) + "#decision-" + record.id} prefetch={false}>{record.text}</Link>
          <details><summary>Exact wording revision</summary><code>{record.authority?.revision}</code></details>
        </article>) : indexed.length === 0 && <p>{history.failed ? "Decision records are unavailable." : history.pending
          ? "Checking saved decisions…" : "No approved wording recorded."}</p>}
        {indexed.map(record => <article key={record.id} className={styles.dialogDecision}>
          {record.authority?.reference ? <a href={record.authority.reference} target="_blank" rel="noreferrer">{record.text}</a> : <p>{record.text}</p>}
          <details><summary>Exact wording revision</summary><code>{record.authority?.revision}</code></details>
        </article>)}
        {pending.length > 0 && <details><summary>Pending decisions</summary><ul>{pending.map(record =>
          <li key={record.id}><Link href={sessionHref(item.id, record.sessionId) + "#decision-" + record.id} prefetch={false}>{record.text}</Link> · {decisionStatusLabel(record)}</li>)}</ul></details>}
        {(history.next || history.failed) && <button type="button" disabled={history.pending} onClick={history.loadMore}>
          {history.failed ? "Retry decisions" : "Load older decisions"}
        </button>}
      </section>
    </div>
    <div className={styles.dialogActions}>
      <button type="button" onClick={close}>Close</button>
      {enabled && <Link href={sessionHref(item.id, "new")} className={styles.primary} prefetch={false}>Start session</Link>}
    </div>
  </MapDialog>;
}

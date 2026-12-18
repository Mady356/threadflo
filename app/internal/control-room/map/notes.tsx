"use client";

import Link from "next/link";
import { Plus } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { Component, ComponentNote, NoteLinks, NoteStatus, NoteVersion } from "@/lib/living-map/component-workspace";
import type { ComponentGoal } from "@/lib/living-map/component-workspace-server";
import { formatTime } from "../control-room-model";
import { goalHref } from "../goals/workspace-location";
import styles from "./workspace.module.css";
import side from "./sidebar-notes.module.css";

const endpoint = "/api/internal/living-map/notes";
const empty = { id: "", expectedVersion: 0, text: "", status: "open" as NoteStatus, links: {} as NoteLinks };
const draft = (note: ComponentNote) =>
  ({ id: note.id, expectedVersion: note.version, text: note.text, status: note.status, links: note.links });
const authorName = (author: string, viewer: string | null) => author === viewer ? "You" : "Operator " + author.slice(0, 8);

export function ComponentNotes({ checkedAt, component, author, goals, compact = false, sidebar = false }: {
  checkedAt?: string; component: Component; author: string; goals: ComponentGoal[]; compact?: boolean; sidebar?: boolean;
}) {
  const [items, setItems] = useState<ComponentNote[] | null>(null);
  const [more, setMore] = useState(false);
  const [version, refresh] = useState(0);
  const [form, setForm] = useState(empty);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [message, setMessage] = useState("");
  const [conflict, setConflict] = useState<ComponentNote | null>(null);
  const [showComposer, setShowComposer] = useState(false);
  const addButton = useRef<HTMLButtonElement>(null);
  const readURL = endpoint + "?" + new URLSearchParams({ component: component.id });

  useEffect(() => {
    const controller = new AbortController();
    fetch(readURL, { signal: controller.signal, cache: "no-store" }).then(async response => {
      if (!response.ok) throw new Error(response.status === 404 ? "Local founder access is required." : "Notes are unavailable.");
      const data = await response.json();
      if (!controller.signal.aborted) { setItems(data.notes); setMore(data.more); setLoadError(""); }
    }).catch(error => {
      if (!controller.signal.aborted) setLoadError(error.message || "Notes are unavailable.");
    });
    return () => controller.abort();
  }, [readURL, version, checkedAt]);

  function closeEditor() {
    setShowComposer(false);
    if (sidebar) requestAnimationFrame(() => addButton.current?.focus({ preventScroll: true }));
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || conflict || !form.text.trim()) return;
    const id = form.id || crypto.randomUUID();
    setForm(current => ({ ...current, id }));
    setSaving(true);
    setMessage("");
    try {
      const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...form, id, component: component.id }) });
      const data = await response.json();
      if (response.status === 409) {
        setConflict(data.current);
        setMessage("The note changed in another window. Your text is still here. Load the latest version before saving again.");
      } else if (response.status === 404 || response.status === 403) {
        setMessage("Local founder access is required to save this note.");
      } else if (!response.ok) {
        setMessage(response.status === 400 ? "Check the note and its linked records." : "Save unavailable. Retry with the same note ID.");
      } else {
        setForm(empty);
        setMessage("Note saved.");
        window.dispatchEvent(new Event("threadflo:map-change"));
        closeEditor();
        refresh(value => value + 1);
      }
    } catch { setMessage("Save unavailable. Retry with the same note ID."); }
    finally { setSaving(false); }
  }

  const editing = form.expectedVersion > 0;
  const renderNote = (note: ComponentNote) => <article className={styles.card} key={note.id}>
      <span className={styles.pill}>Working note</span>
      <p className={styles.noteText}>{note.text}</p>
      <details><summary>Version and source</summary>
        <p className={styles.meta}>{authorName(note.author, author)} · {formatTime(note.updatedAt)} · Version {note.version} · {note.status}</p>
      {note.links.finding && <p><Link href={"/internal/control-room?finding=" + note.links.finding}>{note.links.finding}</Link></p>}
      {note.links.goal && <p><Link href={goalHref(note.links.goal, component.id)}>Linked goal</Link></p>}
      <button type="button" disabled={saving} onClick={() => { setForm(draft(note)); setMessage(""); setConflict(null); }}>Edit note</button>
      <NoteHistory key={note.id + ":" + note.version} endpoint={readURL + "&id=" + note.id} author={author} />
    </details></article>;
  const visible = compact || sidebar ? items?.filter(note => note.status === "open") : items;
  const recent = visible?.[0];
  const earlier = visible?.slice(1) ?? [];
  const editor = <form className={sidebar ? side.editor : styles.card} onSubmit={save}>
      {!sidebar && <h3>{editing ? "Edit note" : "Add a note"}</h3>}
      <label><span className={styles.visuallyHidden}>{sidebar ? "Note for " + component.name : "Observation"}</span>
        <textarea autoFocus={compact || sidebar} placeholder={"What should we remember about " + component.name + "?"} value={form.text} required rows={2} maxLength={2000} disabled={saving}
        onChange={event => setForm({ ...form, text: event.target.value })} /></label>
      {editing && <label>Status<select value={form.status} disabled={saving} onChange={event =>
        setForm({ ...form, status: event.target.value as NoteStatus })}>
        <option value="open">Open</option><option value="resolved">Resolved</option><option value="archived">Archived</option>
      </select></label>}
      {(component.findings.length > 0 || goals.length > 0) && <details><summary>Link evidence</summary>
      {component.findings.length > 0 && <label>Related finding<select value={form.links.finding ?? ""} disabled={saving}
        onChange={event => setForm({ ...form, links: { ...form.links, finding: event.target.value || undefined } })}>
        <option value="">None</option>{component.findings.map(id => <option key={id}>{id}</option>)}
      </select></label>}
      {goals.length > 0 && <label>Related goal<select value={form.links.goal ?? ""} disabled={saving}
        onChange={event => setForm({ ...form, links: { ...form.links, goal: event.target.value || undefined } })}>
        <option value="">None</option>{goals.map(goal => <option key={goal.id} value={goal.id}>{goal.objective}</option>)}
      </select></label>}
      </details>}
      <div className={sidebar ? side.controls : styles.controls}>
        <button type="submit" className={sidebar ? side.save : styles.primary} disabled={saving || Boolean(conflict) || (sidebar && !form.text.trim())}>
          {saving ? "Saving…" : sidebar ? "Save note" : "Save observation"}
        </button>
        {(editing || sidebar) && <button type="button" disabled={saving} onClick={() => {
          setForm(empty); setConflict(null); setMessage("");
          if (sidebar) closeEditor();
        }}>{sidebar ? "Cancel" : "Cancel edit"}</button>}
        {conflict && <button type="button" onClick={() => {
          setForm(draft(conflict)); setConflict(null); setMessage("Latest version loaded."); refresh(value => value + 1);
        }}>Load latest version</button>}
      </div>
    </form>;

  if (sidebar) {
    const summary = (note: ComponentNote) => <article key={note.id} className={side.note}>
      <p>{note.text}</p>
      <div className={side.byline}>
        <span>{authorName(note.author, author)} · <time dateTime={note.updatedAt}>{formatTime(note.updatedAt)}</time></span>
        <button type="button" onClick={() => {
          setForm(draft(note)); setMessage(""); setConflict(null); setShowComposer(true);
        }}>Edit note</button>
      </div>
    </article>;
    return <section className={side.notes} aria-label="Component notes">
      <div className={side.heading}>
        <h2>{showComposer ? (editing ? "Edit note" : "Add note") : "Notes"}</h2>
        <button ref={addButton} type="button" hidden={showComposer} onClick={() => {
          setMessage(""); setShowComposer(true);
        }}><Plus size={14} strokeWidth={1.8} aria-hidden="true" /> Add note</button>
      </div>
      {showComposer ? editor : <>
        {loadError ? <p role="status">{loadError} <button type="button" onClick={() => refresh(value => value + 1)}>Retry</button></p>
          : !items ? <p role="status">Loading notes…</p> : !recent && <p>{more ? "No open notes among the 50 newest entries." : "No open notes yet."}</p>}
        {recent && summary(recent)}
        {earlier.length > 0 && <details>
          <summary>Earlier notes ({earlier.length})</summary>
          {earlier.map(summary)}
        </details>}
        {more && recent && <p>Showing open notes from the 50 newest entries.</p>}
      </>}
      {message && <p role="status">{message}</p>}
    </section>;
  }

  return <section aria-label="Component notes">
    {compact ? <div className={styles.hqSectionHeading}>
      <h3>Notes</h3>
      <button type="button" className={styles.textButton} aria-expanded={showComposer}
        onClick={() => setShowComposer(value => !value)}>{showComposer ? "Close note" : "Add note"}</button>
    </div> : <h3 className={styles.visuallyHidden}>Working observations</h3>}
    {loadError ? <p role="status">{loadError}{items?.length ? " Showing the last saved list." : ""}</p>
      : !items ? <p role="status">Loading notes…</p> : !visible?.length && <p>No notes for this component yet.</p>}
    {recent && (compact ? <><p className={styles.noteText}>{recent.text}</p>
      <p className={styles.meta}>Working note · {formatTime(recent.updatedAt)}</p></> : renderNote(recent))}
    {!compact && earlier.length > 0 && <details className={styles.cardDisclosure}>
      <summary>Earlier observations ({earlier.length})</summary>
      {earlier.map(renderNote)}
    </details>}
    {!compact && more && <p>Showing the 50 newest notes for this component.</p>}
    {(!compact || showComposer) && editor}
    {message && <p role="status">{message}</p>}
    {!compact && <button className={styles.textButton} type="button" onClick={() => refresh(value => value + 1)}>Refresh notes</button>}
  </section>;
}

function NoteHistory({ endpoint, author }: { endpoint: string; author: string }) {
  const [versions, setVersions] = useState<NoteVersion[] | null>(null);
  const [before, setBefore] = useState<number | null>(null);
  const [state, setState] = useState("");
  async function load(cursor?: number) {
    setState("Loading history…");
    try {
      const response = await fetch(endpoint + (cursor ? "&before=" + cursor : ""), { cache: "no-store" });
      if (!response.ok) throw new Error();
      const data = await response.json();
      setVersions(current => cursor ? [...current ?? [], ...data.versions] : data.versions);
      setBefore(data.before);
      setState("");
    } catch { setState("Note history is unavailable."); }
  }
  return <details onToggle={event => { if (event.currentTarget.open && versions === null && !state) void load(); }}>
    <summary>Edit history</summary>
    {state && <p role="status">{state}</p>}
    {state === "Note history is unavailable." && <button type="button" onClick={() => void load()}>Retry history</button>}
    {versions?.map(version => <div key={version.version} className={styles.historyVersion}>
      <p>Version {version.version} · {version.status} · {authorName(version.author, author)} · {formatTime(version.updatedAt)}</p>
      <p className={styles.noteText}>{version.text}</p>
    </div>)}
    {before && <button type="button" disabled={state === "Loading history…"} onClick={() => void load(before)}>Older versions</button>}
  </details>;
}

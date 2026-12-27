"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { categoryLabel, fileCategories, fileLimits, fileProblem, formatBytes, FilesError, readFileFields, slackCategory, sourceLabel, titleFromName,
  type FileCategory, type FileView, type FilesView } from "@/lib/living-map/hq-files-view";
import { fieldProblem, linkHost, longDay, secretMessage, type DocumentView } from "@/lib/living-map/hq-logistics-view";
import { Glyph } from "./journey-icon";
import work from "./hq-work.module.css";
import styles from "./logistics.module.css";

/**
 * Documents on Logistics (docs/architecture/hq-files.md): the links founders recorded and the files HQ stores, in one
 * list. A file goes from this page straight to HQ's private storage through a signed address; HQ's own server never
 * holds it. Opening one asks HQ for a link that works for 60 seconds and always downloads.
 */

const endpoint = "/api/internal/hq-worker/files";
type Load = { status: "loading" | "ready" | "unset" | "failed"; data: FilesView | null };

/** One GET when the page opens and one each time the workspace snapshot refreshes, like the rest of Logistics. */
export function useFiles(enabled: boolean, tick: unknown): Load & { reload: () => void } {
  const [state, setState] = useState<Load>({ status: "loading", data: null });
  const [again, setAgain] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    fetch(endpoint, { cache: "no-store", signal: controller.signal }).then(async response => {
      if (controller.signal.aborted) return;
      if (response.status === 404) return setState({ status: "unset", data: null });
      if (!response.ok) throw new Error();
      const value = await response.json() as FilesView;
      if (!Array.isArray(value?.files)) throw new Error();
      if (!controller.signal.aborted) setState({ status: "ready", data: value });
    }).catch(() => {
      if (!controller.signal.aborted) setState(previous => previous.data ? previous : { status: "failed", data: null });
    });
    return () => controller.abort();
  }, [enabled, tick, again]);
  const reload = useCallback(() => setAgain(value => value + 1), []);
  return { ...state, reload };
}

type Answer = { ok: true; value: Record<string, unknown> } | { ok: false; error: string };
async function send(body: Record<string, unknown>): Promise<Answer> {
  try {
    const response = await fetch(endpoint, { method: "POST", cache: "no-store", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const value = await response.json().catch(() => ({}));
    return response.ok ? { ok: true, value } : { ok: false, error: typeof value?.error === "string" ? value.error : response.status === 404 ? "not_found" : "failed" };
  } catch { return { ok: false, error: "failed" }; }
}

/** Sends the file itself to the signed address, telling how far it is. HQ's key is not involved: the address is the permission. */
function put(url: string, headers: Record<string, string>, file: File, progress: (percent: number) => void) {
  return new Promise<boolean>(resolve => {
    const request = new XMLHttpRequest();
    request.open("PUT", url);
    for (const [name, value] of Object.entries(headers)) request.setRequestHeader(name, value);
    request.upload.onprogress = event => { if (event.lengthComputable) progress(Math.min(99, Math.floor(event.loaded / event.total * 100))); };
    request.onload = () => resolve(request.status >= 200 && request.status < 300);
    request.onerror = request.onabort = request.ontimeout = () => resolve(false);
    request.send(file);
  });
}

/** Stores one file: HQ checks what is said about it, the browser sends it to the signed address, HQ looks that it arrived. */
export async function uploadFile(file: File, fields: Record<string, unknown>, tell: (words: string) => void): Promise<{ ok: true; id: string } | { ok: false; problem: string }> {
  tell("Getting ready…");
  const started = await send({ action: "start", fields: { ...fields, name: file.name, bytes: file.size, type: file.type } });
  const upload = started.ok ? started.value.upload as { url?: unknown; headers?: Record<string, string> } | undefined : undefined;
  if (!started.ok || typeof upload?.url !== "string" || typeof started.value.id !== "string") return { ok: false, problem: fileProblem(started.ok ? "failed" : started.error) };
  tell("Uploading 0%");
  if (!(await put(upload.url, upload.headers ?? {}, file, percent => tell("Uploading " + percent + "%")))) return { ok: false, problem: "The upload didn’t finish. Check your connection and try again." };
  tell("Checking…");
  const finished = await send({ action: "finish", id: started.value.id });
  return finished.ok ? { ok: true, id: started.value.id } : { ok: false, problem: fileProblem(finished.error) };
}

export type FileEditing = { kind: "upload" } | { kind: "file"; entry: FileView; confirm?: boolean };
type Filter = "all" | "links" | FileCategory;

/** The Documents list: links and stored files together, with a chip for each category that has something in it. */
export function Documents({ documents, files, who, openLink, openFile }: {
  documents: DocumentView[]; files: Load; who: (id: string) => string;
  /** Null adds a link. */ openLink: (entry: DocumentView | null) => void; openFile: (next: FileEditing) => void;
}) {
  const [filter, setFilter] = useState<Filter>("all");
  const [opening, setOpening] = useState<string | null>(null);
  const [error, setError] = useState<{ id: string; text: string } | null>(null);
  const stored = files.data?.files ?? [], usable = files.data?.state === "ready";
  const every: { id: Filter; label: string; count: number }[] = [
    { id: "all", label: "All", count: documents.length + stored.length }, { id: "links", label: "Links", count: documents.length },
    ...fileCategories.map(category => ({ id: category.id, label: category.label, count: stored.filter(file => file.category === category.id).length })),
  ];
  const chips = every.filter(chip => chip.id === "all" || chip.count > 0);
  const shown = chips.some(chip => chip.id === filter) ? filter : "all";
  const links = shown === "all" || shown === "links" ? documents : [];
  const rows = shown === "all" ? stored : shown === "links" ? [] : stored.filter(file => file.category === shown);

  async function open(file: FileView) {
    setOpening(file.id); setError(null);
    const result = await send({ action: "open", id: file.id });
    setOpening(null);
    if (result.ok && typeof result.value.url === "string") window.location.assign(result.value.url);
    else setError({ id: file.id, text: fileProblem(result.ok ? "failed" : result.error) });
  }

  return <>
    <h3 id="logistics-documents" className={styles.sub}>Documents</h3>
    {chips.length > 2 && <div className={styles.filters} role="group" aria-label="Show documents">{chips.map(chip =>
      <button key={chip.id} type="button" aria-pressed={shown === chip.id} onClick={() => setFilter(chip.id)}>{chip.label}<span>{chip.count}</span></button>)}</div>}
    {links.length + rows.length > 0 ? <ul className={styles.list}>
      {links.map(doc => <li key={doc.id}>
        <div>
          <Glyph name="link" />
          <button type="button" className={styles.plainButton} onClick={() => openLink(doc)} aria-label={"Edit " + doc.title}>
            <strong>{doc.title}</strong>{doc.detail && <small>{doc.detail}</small>}</button>
          <span />
          <a className={styles.where} href={doc.url} target="_blank" rel="noreferrer noopener"><Glyph name="external-link" /><span>{linkHost(doc.url)}</span></a>
        </div></li>)}
      {rows.map(file => <li key={file.id}>
        <div>
          <Glyph name={file.mime.startsWith("image/") ? "images" : "file-text"} />
          <span>
            <strong>{file.title}</strong>
            <small>{[categoryLabel(file.category), formatBytes(file.bytes), "Added by " + who(file.createdBy) + " on " + longDay(file.createdAt.slice(0, 10)),
              sourceLabel(file.source)].join(" · ")}</small>
            {file.note && <small>{file.note}</small>}
            {error?.id === file.id && <small className={styles.warnText} role="alert">{error.text}</small>}
          </span>
          <span />
          <span className={styles.rowActions}>
            <button type="button" className={work.link} onClick={() => void open(file)} disabled={!usable || opening === file.id} aria-label={"Open " + file.title}>
              {opening === file.id ? "Opening…" : "Open"}</button>
            <button type="button" className={work.link} onClick={() => openFile({ kind: "file", entry: file })} aria-label={"Edit " + file.title}>Edit</button>
            <button type="button" className={work.link} onClick={() => openFile({ kind: "file", entry: file, confirm: true })} disabled={!usable} aria-label={"Delete " + file.title}>Delete</button>
          </span>
        </div></li>)}
    </ul> : <p className={styles.note}>{documents.length + stored.length ? "Nothing in this category." : "No documents yet."}</p>}
    {files.data && files.data.state !== "ready" && <p className={styles.note} role="status">{files.data.problem ?? "File storage isn’t set up on this HQ yet."}
      {files.data.state !== "unavailable" && " Links work without it."}</p>}
    {files.status === "failed" && <p className={styles.note} role="status">HQ couldn’t load the stored files. Try again in a moment.</p>}
    <div className={styles.rowActions}>
      <button type="button" className={`${work.link} ${styles.add}`} onClick={() => openLink(null)}><Glyph name="plus" /> Link a document</button>
      <button type="button" className={`${work.link} ${styles.add}`} onClick={() => openFile({ kind: "upload" })} disabled={!usable}><Glyph name="plus" /> Upload file</button>
    </div>
  </>;
}

function TextField({ label, value, onChange, limit, required, hint }: { label: string; value: string; onChange: (value: string) => void; limit: number; required?: boolean; hint?: string }) {
  const id = useId();
  const secret = fieldProblem(value), long = value.length > limit;
  return <div className={styles.field} data-problem={Boolean(secret || long) || undefined}>
    <label htmlFor={id}>{label}</label>
    {hint && <small>{hint}</small>}
    <input id={id} type={secret ? "password" : "text"} value={value} onChange={event => onChange(event.target.value)} required={required} autoComplete="off" />
    {secret ? <p className={styles.problem} role="alert"><Glyph name="triangle-alert" /><span><b>{secretMessage}</b> HQ has not saved it.</span></p>
      : long && <small className={styles.warnText}>At most {limit} characters.</small>}
  </div>;
}

/** Upload a file, or edit or delete a stored one. The same side panel as the rest of Logistics. */
export function FilePanel({ editing, who, close, saved }: { editing: FileEditing; who: (id: string) => string; close: () => void; saved: () => void }) {
  const entry = editing.kind === "file" ? editing.entry : null;
  const [file, setFile] = useState<File | null>(null);
  const [category, setCategory] = useState<FileCategory>(entry?.category ?? "other");
  const [title, setTitle] = useState(entry?.title ?? "");
  const [note, setNote] = useState(entry?.note ?? "");
  const [touched, setTouched] = useState({ title: false, category: false });
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(editing.kind === "file" && Boolean(editing.confirm));
  const ref = useRef<HTMLElement>(null);
  const titleId = useId(), fileId = useId(), categoryId = useId();
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>("input, select")?.focus();
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") close(); };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [close]);

  const fields = { category, title, note: note.trim() ? note : null, component: entry?.component ?? null };
  let invalid: string | null = null;
  try { readFileFields(fields); } catch (caught) { invalid = caught instanceof FilesError ? caught.code : "invalid_command"; }
  const tooBig = Boolean(file && file.size > fileLimits.bytes), emptyFile = Boolean(file && file.size === 0);
  const blocked = Boolean(invalid) || (!entry && (!file || tooBig || emptyFile));

  function choose(next: File | null) {
    setFile(next); setError(null);
    if (!next) return;
    // The title starts as the file's name and the category as HQ's guess from it; both are the founder's to change.
    const guess = titleFromName(next.name);
    if (!touched.title) setTitle(fieldProblem(guess) ? "" : guess);
    if (!touched.category) setCategory(slackCategory(guess));
  }

  async function save() {
    if (blocked) return setError(fileProblem(tooBig ? "too_big" : invalid ?? "invalid_command"));
    setError(null);
    if (entry) {
      setBusy("Saving…");
      const result = await send({ action: "save", id: entry.id, since: entry.updatedAt, fields });
      setBusy(null);
      return result.ok ? saved() : setError(fileProblem(result.error));
    }
    const stored = await uploadFile(file!, fields, setBusy);
    setBusy(null);
    return stored.ok ? saved() : setError(stored.problem);
  }
  async function remove() {
    if (!entry) return;
    setBusy("Deleting…");
    const result = await send({ action: "delete", id: entry.id, since: entry.updatedAt });
    setBusy(null);
    if (result.ok) saved(); else { setConfirm(false); setError(fileProblem(result.error)); }
  }

  return <aside ref={ref} className={styles.panel} role="dialog" aria-modal="false" aria-labelledby={titleId}>
    <header>
      <span className={styles.badge}><Glyph name="file-text" /></span>
      <div><small>{entry ? "Edit file" : "Upload a file"}</small>
        <h2 id={titleId}>{entry ? entry.title : "New file"}</h2>
        {entry && <small className={styles.edited}>{entry.name} · {formatBytes(entry.bytes)} · {sourceLabel(entry.source).replace(/^./, letter => letter.toLowerCase())} · last edited by {who(entry.updatedBy)} on {longDay(entry.updatedAt.slice(0, 10))}</small>}</div>
      <button type="button" className={styles.close} onClick={close} aria-label="Close"><Glyph name="x" /></button>
    </header>
    <form className={styles.form} onSubmit={event => { event.preventDefault(); void save(); }}>
      {!entry && <div className={styles.field} data-problem={tooBig || emptyFile || undefined}>
        <label htmlFor={fileId}>File</label>
        <small>Any kind of file, up to 50 MB. It goes to HQ’s private storage; only founders can open it.</small>
        <input id={fileId} type="file" required disabled={Boolean(busy)} onChange={event => choose(event.target.files?.[0] ?? null)} />
        {file && <small className={tooBig || emptyFile ? styles.warnText : undefined}>{tooBig ? fileProblem("too_big") : emptyFile ? "This file is empty." : formatBytes(file.size)}</small>}
      </div>}
      <div className={styles.field}>
        <label htmlFor={categoryId}>Category</label>
        <select id={categoryId} value={category} onChange={event => { setCategory(event.target.value as FileCategory); setTouched(previous => ({ ...previous, category: true })); setError(null); }}>
          {fileCategories.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select>
      </div>
      <TextField label="Title" value={title} limit={fileLimits.title} required onChange={value => { setTitle(value); setTouched(previous => ({ ...previous, title: true })); setError(null); }} />
      <TextField label="Note (optional)" value={note} limit={fileLimits.note} onChange={value => { setNote(value); setError(null); }}
        hint="Who it is from, the month, anything that helps find it later. Never a password." />
      {entry?.slackPermalink && <p className={styles.note}><a className={styles.where} href={entry.slackPermalink} target="_blank" rel="noreferrer noopener">
        <Glyph name="external-link" /><span>Open the Slack message it came with</span></a></p>}
      {busy && !entry && <p className={styles.note} role="status" aria-live="polite">{busy}</p>}
      {error && <p className={styles.problem} role="alert"><Glyph name="triangle-alert" /><span>{error}</span></p>}
      <footer>
        {entry && <button type="button" className={`${work.btn} ${styles.delete}`} onClick={() => setConfirm(true)} disabled={Boolean(busy)}><Glyph name="trash-2" />Delete file</button>}
        <span />
        <button type="button" className={work.btn} onClick={close}>Cancel</button>
        <button type="submit" className={work.btn} data-primary disabled={Boolean(busy) || blocked}><Glyph name="check" />{busy ?? (entry ? "Save" : "Upload")}</button>
      </footer>
      {confirm && entry && <div className={work.calm} role="alertdialog" aria-label="Delete this file?">
        <strong>Delete this file?</strong>
        <p>HQ removes the file from its storage for both founders. It can’t be brought back. HQ keeps a line saying who deleted it and when.</p>
        <div className={styles.emptyActions}>
          <button type="button" className={work.btn} onClick={() => setConfirm(false)} autoFocus>Keep it</button>
          <button type="button" className={work.btn} data-danger onClick={() => void remove()} disabled={Boolean(busy)}>Delete</button>
        </div>
      </div>}
    </form>
  </aside>;
}

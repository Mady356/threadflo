"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { CircleHelp, Gavel, ListTodo, Send } from "lucide-react";
import { atlas } from "@/lib/living-map/atlas";
import { mapHref } from "@/lib/living-map/component-workspace";
import { privateLine } from "@/lib/living-map/hq-job-context-view";
import { errorText } from "@/lib/living-map/hq-work";
import { defaultLoop, draftLoop, loopHours, loopRounds, loopSuites, suites, type Loop } from "@/lib/living-map/hq-loop";
import { draftObjective, groupNotes, isChatNote, jobDrafts, noteKindLabel, notesBoundary, notesFrom, notesStateText, noteUnderstoodText, objectiveLimit, readNotesView,
  todayNotes, todoLine, type NoteView } from "@/lib/living-map/hq-slack-notes-view";
import { command, jobUrl, Tag, type Queue } from "./hq-work";
import type { MapSnapshot } from "./map-model";
import base from "./overview.module.css";
import styles from "./hq-work.module.css";

const when = (value: string) => new Date(value).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const itemName = (snapshot: MapSnapshot | null, id: string) =>
  atlas[id]?.name ?? snapshot?.registry.components.find(item => item.id === id)?.name ?? id;
const icons = { decision: Gavel, question: CircleHelp, todo: ListTodo, job: Send };
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Map items for a select, by name. */
function ItemOptions({ snapshot }: { snapshot: MapSnapshot }) {
  const items = [...snapshot.registry.components].sort((a, b) => itemName(snapshot, a.id).localeCompare(itemName(snapshot, b.id)));
  return <>{items.map(item => <option key={item.id} value={item.id}>{itemName(snapshot, item.id)}</option>)}</>;
}

/**
 * One note: what it is, its summary and detail, who sent it (from Slack or a chat), how HQ read it, and a link back to Slack. A founder can
 * edit it, file it under another item, close it (a question answered, a to-do done) or delete it from HQ.
 */
export function Note({ note, snapshot, queue, where, founders, children }: { note: NoteView; snapshot: MapSnapshot; queue: Queue; where: boolean;
  founders: string[]; children?: ReactNode }) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [summary, setSummary] = useState(note.summary);
  const [detail, setDetail] = useState(note.detail ?? "");
  const [owner, setOwner] = useState(note.owner ?? "");
  const [due, setDue] = useState(note.due ?? "");
  const Icon = icons[note.kind];
  const understood = noteUnderstoodText(note);
  async function send(body: Record<string, unknown>) {
    setBusy(true);
    const result = await command({ id: note.id, ...body });
    setBusy(false);
    setProblem(result.ok ? null : errorText(result.error));
    if (result.ok) { setEditing(false); queue.reload(); }
  }
  const closed = note.status !== "open";
  return <div className={styles.approval} data-note={note.id} data-kind={note.kind} data-status={note.status}>
    <Icon size={16} aria-hidden="true" {...(closed && { "data-done": true })} />
    <span>
      {editing ? <form onSubmit={event => {
        event.preventDefault();
        void send({ action: "note_edit", summary, detail: detail.trim() || null,
          ...(note.kind === "todo" && { owner: owner || null, due: due || null }) });
      }}>
        <label><small>Summary</small><input className={styles.field} value={summary} maxLength={200} required onChange={event => setSummary(event.target.value)} /></label>
        <label><small>Detail</small><textarea className={styles.field} value={detail} maxLength={800} rows={3} onChange={event => setDetail(event.target.value)} /></label>
        {note.kind === "todo" && <div className={styles.file}>
          <select className={styles.select} aria-label="Owner" value={owner} onChange={event => setOwner(event.target.value)}>
            <option value="">No owner</option>
            {founders.map(name => <option key={name} value={name}>{capital(name)}</option>)}
          </select>
          <input className={styles.select} type="date" aria-label="Due" value={due} onChange={event => setDue(event.target.value)} />
        </div>}
        <div className={styles.file}>
          <button type="submit" className={styles.btn} data-primary disabled={busy}>Save</button>
          <button type="button" className={styles.btn} disabled={busy} onClick={() => setEditing(false)}>Cancel</button>
        </div>
      </form> : <>
        <strong>{note.summary}</strong>
        <small>{noteKindLabel[note.kind]}{closed && " · " + capital(note.status)}{note.kind === "todo" && " · " + todoLine(note)}
          {isChatNote(note) && " · From a chat"}{" · "}{note.author ? capital(note.author) : "A founder"} · {when(note.at)}{note.editedAt && " · edited in HQ"}</small>
        {note.detail && <p className={styles.slack}>{note.detail}</p>}
        {where && note.component && <small>About <Link href={mapHref(note.component) + "&explore=1"} prefetch={false}>{itemName(snapshot, note.component)}</Link></small>}
        {note.queuedGoal && <small><Link href={jobUrl(note.queuedGoal)} prefetch={false}>Queued as an HQ job ›</Link></small>}
        {understood && <small>{understood}</small>}
      </>}
      {!editing && <div className={styles.file}>
        <button type="button" className={styles.btn} disabled={busy} onClick={() => setEditing(true)}>Edit</button>
        {note.kind === "question" && <button type="button" className={styles.btn} disabled={busy}
          onClick={() => void send({ action: "note_edit", status: closed ? "open" : "answered" })}>{closed ? "Reopen" : "Mark answered"}</button>}
        {note.kind === "todo" && <button type="button" className={styles.btn} disabled={busy}
          onClick={() => void send({ action: "note_edit", status: closed ? "open" : "done" })}>{closed ? "Reopen" : "Mark done"}</button>}
        <select className={styles.select} aria-label={note.component ? "Move to" : "Attach to"} value="" disabled={busy}
          onChange={event => { if (event.target.value) void send({ action: "note_edit", component: event.target.value === "-" ? null : event.target.value }); }}>
          <option value="">{note.component ? "Move to…" : "Attach to…"}</option>
          {note.component && <option value="-">Unfiled</option>}
          <optgroup label="Map items"><ItemOptions snapshot={snapshot} /></optgroup>
        </select>
        <button type="button" className={styles.btn} data-danger disabled={busy} onClick={() => {
          if (window.confirm("Delete this note from HQ? " + (isChatNote(note) ? "The chat it came from does not change." : "The message stays in Slack."))) void send({ action: "note_delete" });
        }}>Delete</button>
      </div>}
      {children}
      {problem && <p className={styles.notice} data-tone="warn" role="status">{problem}</p>}
    </span>
    {note.permalink ? <a className={styles.btn} href={note.permalink} target="_blank" rel="noreferrer">Open in Slack ↗</a> : <span />}
  </div>;
}

function Group({ title, notes, ...props }: { title: string; notes: NoteView[]; snapshot: MapSnapshot; queue: Queue; where: boolean; founders: string[] }) {
  if (!notes.length) return null;
  return <>
    <h3 className={styles.noteGroup}>{title}</h3>
    {notes.map(note => <Note key={note.id} note={note} {...props} />)}
  </>;
}

/**
 * "Notes from Slack" on Today: open to-dos with owner and due date, open questions, recent decisions, and notes HQ
 * could not file, each with "Attach to…". Founders only. When notes are not set up it says so and why.
 */
export function NotesToday({ snapshot, queue }: { snapshot: MapSnapshot; queue: Queue }) {
  if (queue.status !== "ready" || !queue.data) return null;
  const view = readNotesView(queue.data.notes);
  const notes = todayNotes(view.notes);
  const count = notes.todos.length + notes.questions.length + notes.unfiled.length;
  const props = { snapshot, queue, founders: view.founders };
  return <section className={`${base.section} ${styles.hq}`} aria-label="Notes from Slack" data-notes-state={view.state}>
    <h2>Notes from Slack{view.state === "ready" && <small>{count ? count + " open" : "Nothing open"}</small>}</h2>
    {view.state !== "ready" ? <div className={styles.calm} role="status"><strong>Not set up</strong><p>{notesStateText(view)}</p></div> : <>
      {!view.notes.length && <p>{notesStateText(view)}</p>}
      <Group title="To-dos" notes={notes.todos} where {...props} />
      <Group title="Open questions" notes={notes.questions} where {...props} />
      <Group title="Recent decisions" notes={notes.decisions} where {...props} />
      <Group title="Unfiled · choose where each belongs" notes={notes.unfiled} where={false} {...props} />
    </>}
    <p className={styles.note}>{notesBoundary}</p>
  </section>;
}

/** Decisions, open questions, to-dos and job drafts on an item's brief. Hidden when there are none. */
export function NotesBlock({ queue, snapshot, className }: { queue: Queue; snapshot: MapSnapshot; className?: string }) {
  if (queue.status !== "ready" || !queue.data) return null;
  const view = readNotesView(queue.data.notes);
  if (view.state !== "ready" || !view.notes.length) return null;
  const groups = groupNotes(view.notes);
  const props = { snapshot, queue, founders: view.founders, where: false };
  return <section className={`${className ?? styles.block} ${styles.hq}`} aria-label={"Notes from " + notesFrom(view.notes)} data-notes={view.notes.length}>
    <h2>Notes from {notesFrom(view.notes)}<Tag tone="neutral">{view.notes.length === 1 ? "1 note" : view.notes.length + " notes"}</Tag></h2>
    <Group title="Decisions" notes={groups.decisions} {...props} />
    <Group title="Open questions" notes={groups.questions} {...props} />
    <Group title="To-dos" notes={groups.todos} {...props} />
    <Group title="Job drafts · queue them from Work" notes={groups.jobs} {...props} />
    <p className={styles.note}>{notesBoundary}</p>
  </section>;
}

/** "Keep going until it works": off unless a founder ticks it, or a chat suggested it. Limits only: the approval and the Mac's go-ahead still apply. */
function LoopChoice({ loop, suggested, change }: { loop: Loop | null; suggested: boolean; change: (loop: Loop | null) => void }) {
  return <div data-loop={loop ? "on" : "off"}>
    <label className={styles.tick}><input type="checkbox" checked={Boolean(loop)} onChange={event => change(event.target.checked ? defaultLoop : null)} />
      <span>Keep going until it works{suggested && <small> · suggested by the chat</small>}</span></label>
    {loop && <>
      <div className={styles.file}>
        <select className={styles.select} aria-label="Most rounds" value={loop.rounds} onChange={event => change({ ...loop, rounds: event.target.value })}>
          {loopRounds.map(value => <option key={value} value={value}>Up to {value} rounds</option>)}</select>
        <select className={styles.select} aria-label="Most time" value={loop.hours} onChange={event => change({ ...loop, hours: event.target.value })}>
          {loopHours.map(value => <option key={value} value={value}>Up to {value} {value === "1" ? "hour" : "hours"}</option>)}</select>
        <select className={styles.select} aria-label="Add a repository test" value="" disabled={loop.until.length >= loopSuites}
          onChange={event => { if (event.target.value) change({ ...loop, until: [...loop.until, event.target.value] }); }}>
          <option value="">{loop.until.length ? "Add another test…" : "Until which tests pass…"}</option>
          {Object.entries(suites).filter(([name]) => !loop.until.includes(name)).map(([name, label]) => <option key={name} value={name}>{label}</option>)}</select>
        {loop.until.map(name => <button key={name} type="button" className={styles.btn} aria-label={"Remove " + suites[name]}
          onClick={() => change({ ...loop, until: loop.until.filter(item => item !== name) })}>{suites[name]} ×</button>)}
      </div>
      <small>{loop.until.length ? "The Mac runs these tests, sealed off from the network, after each round." : "Without a test, only the example checks and the review decide. That says little about how the app behaves."}
        {" "}It stops at whichever limit comes first. One approval covers every round, and no round merges anything.</small>
    </>}
  </div>;
}

/**
 * "Queue this job" for a job draft: the objective as the founder will see it run, editable first, and the item it is
 * for. Queueing uses the normal queue: a Mac plans it, a founder approves the plan here, and the Mac gives its go-ahead.
 */
function QueueDraft({ note, snapshot, queue, start }: { note: NoteView | null; snapshot: MapSnapshot; queue: Queue; start?: { objective: string; component: string } }) {
  const [objective, setObjective] = useState(note ? draftObjective(note) : start?.objective.slice(0, objectiveLimit) ?? "");
  const [component, setComponent] = useState(note?.component ?? start?.component ?? "");
  // A chat may suggest a loop. It only fills in the form: the founder still decides here.
  const suggested = note ? draftLoop(note.detail).loop : null;
  // A job written here has no saved draft. This is the form's own id for it, so pressing twice queues it once.
  const [key] = useState(() => crypto.randomUUID());
  const [loop, setLoop] = useState<Loop | null>(suggested);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [queued, setQueued] = useState<{ goal: string; told: string; left: number } | null>(null);
  const [told, setTold] = useState(true);
  // Only where this HQ can start cloud jobs. A loop is a Mac's own way of working.
  const [cloud, setCloud] = useState(false);
  if (queued) return <p className={styles.notice} data-tone="ok" role="status">Queued.{queued.told && " HQ tells the planner " + queued.told + "."}{queued.left > 0 && " " + privateLine(queued.left)}{" "}
    <Link href={jobUrl(queued.goal)} prefetch={false}>Open the job ›</Link></p>;
  return <form onSubmit={async event => {
    event.preventDefault();
    setBusy(true);
    const result = await command({ ...(note ? { action: "note_queue", id: note.id } : { action: "job_new", key }), objective, component, ...(cloud ? { runner: "cloud" } : loop && { loop }), ...(!told && { context: false }) });
    setBusy(false);
    if (!result.ok) return setProblem(errorText(result.error));
    setProblem(null);
    const { goal, told: given, privateLeftOut } = result.value;
    setQueued(typeof goal === "string" ? { goal, told: typeof given === "string" ? given : "", left: typeof privateLeftOut === "number" ? privateLeftOut : 0 } : null);
    queue.reload();
  }}>
    <label><small>What the job should do · {objective.length}/{objectiveLimit}</small>
      <textarea className={styles.field} value={objective} maxLength={objectiveLimit} rows={4} required autoFocus={!note}
        placeholder={note ? undefined : "For example: On Purchase home, show how many pieces are still to arrive for each supplier."} onChange={event => setObjective(event.target.value)} /></label>
    <div className={styles.file}>
      <select className={styles.select} aria-label="Map item" value={component} required onChange={event => setComponent(event.target.value)}>
        <option value="">Which map item…</option>
        <ItemOptions snapshot={snapshot} />
      </select>
      <button type="submit" className={styles.btn} data-primary disabled={busy || !component || !objective.trim()}>Queue this job</button>
    </div>
    {/* The usual choices are made already: a Mac, one run, with what HQ knows. They open only for someone who wants another. */}
    <details className={styles.options} open={Boolean(suggested) || undefined}>
      <summary>More options</summary>
      {queue.data?.cloud && <select className={styles.select} aria-label="Where it runs" value={cloud ? "cloud" : "mac"} onChange={event => setCloud(event.target.value === "cloud")}>
        <option value="mac">Build it on a Mac</option><option value="cloud">Build it in the cloud, with Claude</option></select>}
      {!cloud && <LoopChoice loop={loop} suggested={Boolean(suggested)} change={setLoop} />}
      <label className={styles.tick}><input type="checkbox" checked={told} onChange={event => setTold(event.target.checked)} />
        <span>Tell the planner what HQ knows about this item <small>· decisions, open questions, shared chats and earlier jobs. You read all of it in the plan.</small></span></label>
    </details>
    <small>{!note ? (cloud ? "Claude plans it in the cloud first." : "A Mac plans it first.") + " Nothing is built until you approve the plan."
      : cloud ? "Claude plans it in the cloud first. Nothing is built until a founder approves the plan. Then it starts there, with no Mac, and ends as a draft pull request."
      : "A Mac plans it first. Nothing runs until a founder approves the plan. Then a person confirms it on the Mac, unless it is a small job and that Mac runs those without asking."}</small>
    {problem && <p className={styles.notice} data-tone="warn" role="status">{problem}</p>}
  </form>;
}

/** Work → New work: a founder writes a job in HQ itself. The same form as queueing a draft, with nothing filled in. */
export function NewJob({ snapshot, queue }: { snapshot: MapSnapshot; queue: Queue }) {
  return <div className={styles.hq} data-new-job><QueueDraft note={null} snapshot={snapshot} queue={queue} /></div>;
}

/** The same form with the words and the item filled in, for the founder to change first: starting work from a Research question. */
export function StartJob({ snapshot, queue, start }: { snapshot: MapSnapshot; queue: Queue; start: { objective: string; component: string } }) {
  return <div className={styles.hq} data-new-job><QueueDraft key={start.component} note={null} snapshot={snapshot} queue={queue} start={start} /></div>;
}

/** Job drafts from Slack and chats on Work, together. Hidden when there are none. */
export function JobDrafts({ snapshot, queue }: { snapshot: MapSnapshot; queue: Queue }) {
  if (queue.status !== "ready" || !queue.data) return null;
  const view = readNotesView(queue.data.notes);
  const drafts = view.state === "ready" ? jobDrafts(view.notes) : [];
  if (!drafts.length) return null;
  return <section className={`${base.section} ${styles.hq}`} aria-label={"Job drafts from " + notesFrom(drafts)} data-drafts={drafts.length}>
    <h2>Job drafts from {notesFrom(drafts)}<small>{drafts.length === 1 ? "1 draft" : drafts.length + " drafts"}</small></h2>
    {drafts.map(note => <Note key={note.id} note={note} snapshot={snapshot} queue={queue} where founders={view.founders}>
      <QueueDraft note={note} snapshot={snapshot} queue={queue} />
    </Note>)}
    <p className={styles.note}>{notesBoundary}</p>
  </section>;
}


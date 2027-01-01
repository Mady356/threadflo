"use client";

import Link from "next/link";
import { Fragment, useEffect, useMemo, useState, type DragEvent, type ReactNode } from "react";
import { atlas } from "@/lib/living-map/atlas";
import { mapHref } from "@/lib/living-map/component-workspace";
import { manifestoFor } from "@/lib/living-map/manifesto";
import { sinceLastVisit, type Update } from "@/lib/living-map/today";
import { attentionItems, recentDecisions, todayParts, type AttentionItem, type TodayContext } from "@/lib/living-map/hq-today";
import { isChatNote, readNotesView, type NoteView } from "@/lib/living-map/hq-slack-notes-view";
import { dueChoices, dueText, editedBy, isOverdue, listCount, personName, positionBetween, readTodosView, sourceText, todoChangesSince,
  todoLists, todoProblem, todoSecretMessage, type TodoList, type TodosView, type TodoView } from "@/lib/living-map/hq-todos-view";
import { groupTodos, howLimits, howText, topicsOf } from "@/lib/living-map/hq-todo-how-view";
import { errorText, jobStatus, type WorkerJobView } from "@/lib/living-map/hq-work";
import { Glyph } from "./journey-icon";
import type { MapSnapshot } from "./map-model";
import { ChangeIcon, RepositoryChanges, type Reviews } from "./github-changes";
import { command, jobUrl, titleOf, type Queue } from "./hq-work";
import { Note } from "./hq-slack-notes";
import { Answers, HowPanel } from "./todo-how";
import styles from "./today.module.css";
import work from "./hq-work.module.css";

/**
 * Today v4 (Figma page 13, frame 119; docs/architecture/hq-today.md): the founders' to-do lists, side by side. On top,
 * only what waits on a founder before work can go on. Decisions and what changed since the last visit open from the
 * foot of the page. The active work is on Work, and WhatsApp chats to answer are on Sales. Everything comes from the one
 * founder API read the workspace makes for the whole page. Nothing here starts or changes a job by itself: every row
 * opens the place where a founder decides.
 */

const clock = (value: string) => new Date(value).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
const day = (value: string) => new Date(value).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
/** "today at 18:40", "yesterday at 18:40" or "on 12 December at 18:40", in the reader's own time zone. */
function visitTime(value: string) {
  const date = new Date(value);
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(date).setHours(0, 0, 0, 0)) / 86_400_000);
  return (days === 0 ? "today" : days === 1 ? "yesterday" : "on " + date.toLocaleDateString("en-GB", { day: "numeric", month: "long" }))
    + " at " + clock(value);
}
/** "today 10:12", "yesterday 18:40", "12 Dec 09:30". */
const when = (value: string) => visitTime(value).replace(" at ", " ").replace(/^on (\d+) (\w{3})\w* /, "$1 $2 ");

function context(snapshot: MapSnapshot, now: number): TodayContext {
  return {
    now, clock, day,
    itemName: id => atlas[id]?.name ?? snapshot.registry.components.find(item => item.id === id)?.name ?? id,
    revisionOf: id => manifestoFor(id)?.revision,
    titleOf: job => titleOf(snapshot, job),
  };
}

export function Today({ snapshot, reviews, queue }: { reviews: Reviews; snapshot: MapSnapshot; queue: Queue }) {
  const founder = Boolean(snapshot.notesAllowed && snapshot.author);
  const visible = new Set(snapshot.registry.components.map(item => item.id));
  const { today } = snapshot;
  const data = queue.status === "ready" ? queue.data : null;
  const now = Date.now();
  const ctx = context(snapshot, now);
  const parts = todayParts(data ? attentionItems(data, ctx) : []);
  const todos = readTodosView(data?.todos);
  const notes = data ? readNotesView(data.notes) : null;
  const updates = today ? sinceLastVisit(today.entries, reviews.feed, visible, today.since) : [];
  const decisions = notes?.state === "ready" ? recentDecisions(notes.notes, now) : [];
  const extra = today ? [...finishedSince(data?.jobs ?? [], today.since, ctx), ...todoRows(todos, today.since)] : [];
  const [panel, setPanel] = useState<"decisions" | "since" | null>(null);
  const toggle = (name: "decisions" | "since") => setPanel(value => value === name ? null : name);
  return <div className={`${styles.surface} ${work.hq}`}>
    <header className={styles.head}>
      <div><h1>Today</h1>
        <p>{new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}</p></div>
    </header>
    {!founder ? <>
      <p role="status" className={styles.quietText}>Sign in as a founder to see the to-do lists.</p>
      {today ? <Since rows={updates} reviews={reviews} since={today.since} extra={[]} /> : <RepositoryChanges reviews={reviews} visible={visible} />}
    </> : <>
      <Waiting items={parts.waiting} queue={queue} snapshot={snapshot} notes={notes?.notes ?? []} founders={notes?.founders ?? []} />
      <Todos view={todos} queue={queue} jobs={data?.jobs ?? []} snapshot={snapshot} since={today?.since ?? null} />
      <nav className={styles.foot} aria-label="More on Today">
        <button type="button" aria-expanded={panel === "decisions"} onClick={() => toggle("decisions")}><Glyph name="flag" />Recent decisions
          <small>{decisions.length ? decisions.length + " in 14 days" : "none in 14 days"}</small><Glyph name="chevron-down" /></button>
        <button type="button" aria-expanded={panel === "since"} onClick={() => toggle("since")}><Glyph name="history" />{today ? "Since you were last here" : "Changes on GitHub"}
          {today && <small>{!(updates.length + extra.length) ? "nothing new" : updates.length + extra.length === 1 ? "1 update" : updates.length + extra.length + " updates"}{today.since ? " since " + visitTime(today.since) : ""}</small>}<Glyph name="chevron-down" /></button>
      </nav>
      {panel === "decisions" && <Decisions notes={decisions} ctx={ctx} ready={notes?.state === "ready"} />}
      {panel === "since" && (today ? <Since rows={updates} reviews={reviews} since={today.since} extra={extra} /> : <RepositoryChanges reviews={reviews} visible={visible} />)}
    </>}
  </div>;
}

// ------------------------------------------------------------------ Waiting on you

const shown = 3;
/** Plans to approve, open questions and stalled jobs. Nothing else, and nothing at all when none waits. */
function Waiting({ items, queue, snapshot, notes, founders }: { items: AttentionItem[]; queue: Queue; snapshot: MapSnapshot; notes: NoteView[]; founders: string[] }) {
  const [more, setMore] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  if (queue.status === "loading") return <p role="status" className={styles.quietText}>Checking what waits for you…</p>;
  if (queue.status === "unset") return <Quiet icon="laptop" title="The Mac queue isn’t set up on this HQ yet.">Today reads jobs, notes and to-dos through it. The rest of HQ works as usual.</Quiet>;
  if (queue.status === "failed") return <div role="status" className={styles.quietText}>Couldn’t load Today. <button type="button" className={work.btn} onClick={queue.reload}>Retry</button></div>;
  if (!items.length) return null;
  const rows = more ? items : items.slice(0, shown);
  return <section className={styles.waiting} aria-labelledby="today-waiting">
    <h2 id="today-waiting">Waiting on you</h2>
    <ul>{rows.map((item, index) => {
      const note = item.note ? notes.find(entry => entry.id === item.note) : undefined;
      return <li key={item.key} className={styles.attention} data-kind={item.kind}>
        <Glyph name={item.icon} />
        <span className={styles.text}><strong>{item.title}</strong><small>{item.eyebrow} · {item.detail}</small></span>
        {item.href ? <Link className={work.btn} data-primary={index === 0 || undefined} href={item.href} prefetch={false}>{item.action}</Link>
          : <button type="button" className={work.btn} data-primary={index === 0 || undefined} aria-expanded={open === item.key} disabled={!note}
            onClick={() => setOpen(value => value === item.key ? null : item.key)}>{item.action}</button>}
        {open === item.key && note && <div className={styles.inline}><Note note={note} snapshot={snapshot} queue={queue} where founders={founders} /></div>}
      </li>;
    })}</ul>
    {items.length > shown && <button type="button" className={styles.fold} aria-expanded={more} onClick={() => setMore(value => !value)}>
      <Glyph name="chevron-down" />{more ? "Show fewer" : items.length - shown + " more"}</button>}
  </section>;
}

function Quiet({ icon, title, children, tone, action }: { icon: string; title: string; children: ReactNode; tone?: string; action?: ReactNode }) {
  return <div className={styles.quiet} role="status">
    <span className={styles.tile} data-tone={tone ?? "accent"}><Glyph name={icon} /></span>
    <span><strong>{title}</strong><small>{children}</small></span>
    {action}
  </div>;
}

// ------------------------------------------------------------------ To-dos

/** One open list for each founder, side by side. The signed-in founder's comes first when HQ knows which founder they are. */
function Todos({ view, queue, jobs, snapshot, since }: { view: TodosView | null; queue: Queue; jobs: WorkerJobView[]; snapshot: MapSnapshot; since: string | null }) {
  // Shared by every list, so a to-do can be dragged from one founder's list to the other's.
  const [drag, setDrag] = useState<TodoView | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // One to-do at a time shows how it gets done.
  const [open, setOpen] = useState<string | null>(null);
  // While HQ writes the steps of a new to-do, look again every few seconds. It stops when they are there, or after a minute.
  const writing = Boolean(view?.todos.some(todo => todo.how?.writing)), { reload } = queue;
  useEffect(() => {
    if (!writing) return;
    const timer = window.setInterval(() => { if (!document.hidden) reload(); }, 4000);
    return () => window.clearInterval(timer);
  }, [writing, reload]);
  const lists = useMemo(() => view?.state === "ready" ? todoLists(view) : [], [view]);
  async function send(body: Record<string, unknown>) {
    const result = await command(body);
    setProblem(result.ok ? null : result.error === "private_text" ? todoSecretMessage : errorText(result.error));
    queue.reload();
    return result.ok;
  }
  if (!view || view.state !== "ready") return <section className={styles.section} aria-labelledby="today-todos">
    <h2 id="today-todos">To-dos</h2>
    {!view ? <p className={styles.sub}>{queue.status === "loading" ? "Loading the lists…" : "The to-do lists need the Mac queue's founder API, which isn’t readable here."}</p>
      : <Quiet icon="list-checks" title="Not set up yet">
        {view.state === "unstored" ? "To-dos need one more table in HQ’s database (migration 008). Until then, to-dos sent from Slack stay on each item’s Notes from Slack."
          : "HQ can’t reach its database right now. The lists come back when it can."}</Quiet>}
  </section>;
  return <>
    {problem && <p className={work.notice} data-tone="warn" role="status">{problem}</p>}
    {view.steps && <Answers view={view} send={send} />}
    <div id="today-todos" className={styles.columns}>{lists.map(list => <section key={list.owner} className={styles.section} aria-labelledby={"today-todos-" + list.owner}>
      <h2 id={"today-todos-" + list.owner}>{view.viewer.label === list.owner ? "Your to-dos" : personName(list.owner) + "’s to-dos"}<small>{listCount(list)}</small></h2>
      <TodoListCard list={list} view={view} jobs={jobs} snapshot={snapshot} since={since} drag={drag} setDrag={setDrag} send={send} open={open} setOpen={setOpen} />
    </section>)}</div>
  </>;
}
const isToday = (todo: TodoView, today: string) => Boolean(todo.due && todo.due <= today);
/** How many to-dos without a date for today show before "n more". */
const nextShown = 5;

export type Send = (body: Record<string, unknown>) => Promise<boolean>;
function TodoListCard({ list, view, jobs, snapshot, since, drag, setDrag, send, open, setOpen }: { list: TodoList; view: TodosView; jobs: WorkerJobView[]; snapshot: MapSnapshot;
  since: string | null; drag: TodoView | null; setDrag: (todo: TodoView | null) => void; send: Send; open: string | null; setOpen: (id: string | null) => void }) {
  const [showDone, setShowDone] = useState(false);
  const [target, setTarget] = useState<{ id: string | null; after: boolean } | null>(null);
  const name = personName(list.owner);
  async function drop(event: DragEvent, over: TodoView | null) {
    event.preventDefault();
    const moving = drag;
    setTarget(null); setDrag(null);
    if (!moving) return;
    const rows = list.open.filter(todo => todo.id !== moving.id);
    let index = over ? rows.findIndex(todo => todo.id === over.id) : rows.length;
    if (over && target?.after) index++;
    if (index < 0) index = rows.length;
    const position = positionBetween(rows[index - 1]?.position ?? null, rows[index]?.position ?? null);
    await send({ action: "todo_edit", id: moving.id, since: moving.updatedAt, fields: { position, ...(moving.owner !== list.owner && { owner: list.owner }) } });
  }
  const [all, setAll] = useState(false);
  // Groups fold shut. Which ones this founder opened is remembered on this browser, for this list.
  const memory = "hq-todo-groups-" + list.owner;
  const [unfolded, setUnfolded] = useState<string[]>(() => { try { const kept = JSON.parse(window.localStorage.getItem(memory) ?? "[]"); return Array.isArray(kept) ? kept.filter(item => typeof item === "string").slice(0, 40) : []; } catch { return []; } });
  const fold = (key: string) => setUnfolded(now => { const next = now.includes(key) ? now.filter(item => item !== key) : [...now, key]; try { window.localStorage.setItem(memory, JSON.stringify(next)); } catch { /* not remembered */ } return next; });
  const { due: first, groups, rest: later, grouped } = groupTodos(list.open, view.today);
  const rows = (todos: TodoView[]) => <ul className={styles.list}>{todos.map(todo => <TodoRow key={todo.id} todo={todo} view={view} jobs={jobs} snapshot={snapshot} since={since} send={send}
    open={open === todo.id} onOpen={view.steps ? () => setOpen(open === todo.id ? null : todo.id) : undefined}
    dragging={drag?.id === todo.id} line={target?.id === todo.id ? (target.after ? "after" : "before") : null}
    onDragStart={() => setDrag(todo)} onDragEnd={() => { setDrag(null); setTarget(null); }}
    onDragOver={event => { if (!drag) return; event.preventDefault(); event.stopPropagation();
      const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
      setTarget({ id: todo.id, after: event.clientY > box.top + box.height / 2 }); }}
    onDrop={event => { event.stopPropagation(); void drop(event, todo); }} />)}</ul>;
  return <article className={styles.todoList} aria-label={name + "’s to-dos"} data-owner={list.owner}
    onDragOver={event => { if (drag) { event.preventDefault(); if (!list.open.length) setTarget({ id: null, after: true }); } }}
    onDrop={event => void drop(event, null)}>
    <QuickAdd owner={list.owner} people={view.people} today={view.today} send={send} mine={view.viewer.label === list.owner} />
    {!list.open.length ? <div className={styles.clear}><strong>All clear for {name}</strong>
      <small>Add one above, type /hq todo in Slack, or ask a connected chat to add it.</small></div> : <>
      {first.length > 0 && <><h3>Today</h3>{rows(first)}</>}
      {groups.map(group => { const shown = unfolded.includes(group.key) || group.todos.some(todo => todo.id === open), id = "today-group-" + list.owner + "-" + group.key.replace(/[^a-z0-9]+/g, "-");
        return <Fragment key={group.key}>
          <h3 className={styles.group}><button type="button" aria-expanded={shown} aria-controls={id} onClick={() => fold(group.key)}><Glyph name="chevron-down" /><span>{group.name}</span><small>{group.todos.length}</small></button></h3>
          {shown && <div id={id}>{rows(group.todos)}</div>}
        </Fragment>; })}
      {later.length > 0 && <>{(first.length > 0 || grouped) && <h3>{grouped ? "Not in a group" : "Next"}</h3>}{rows(all || drag ? later : later.slice(0, nextShown))}</>}
      {later.length > nextShown && <button type="button" className={styles.fold} aria-expanded={all} onClick={() => setAll(value => !value)}>
        <Glyph name="chevron-down" />{all ? "Show fewer" : later.length - nextShown + " more"}</button>}
    </>}
    {list.done.length > 0 && <>
      <button type="button" className={styles.done} aria-expanded={showDone} onClick={() => setShowDone(value => !value)}>
        <Glyph name="circle-check" /><span>{list.done.length} done this week</span><b>{showDone ? "Hide" : "Show"}<Glyph name="chevron-down" /></b>
      </button>
      {showDone && <ul className={styles.list}>{list.done.map(todo => <TodoRow key={todo.id} todo={todo} view={view} jobs={jobs} snapshot={snapshot} since={since} send={send} />)}</ul>}
    </>}
  </article>;
}

function OwnerPicker({ value, people, onChange, label = "Who is this for?" }: { value: string; people: string[]; onChange: (value: string) => void; label?: string }) {
  return <label className={styles.picker} data-kind="owner">
    <span className={styles.avatarSmall}>{personName(value)[0]}</span>
    <select aria-label={label} value={value} onChange={event => onChange(event.target.value)}>
      {people.map(person => <option key={person} value={person}>{personName(person)}</option>)}
    </select>
    <Glyph name="chevron-down" />
  </label>;
}

function DuePicker({ value, today, onChange }: { value: string | null; today: string; onChange: (value: string | null) => void }) {
  const choices = dueChoices(today);
  const [picking, setPicking] = useState(false);
  const known = !value || choices.some(choice => choice.value === value);
  if (picking) return <input className={styles.dateInput} type="date" aria-label="Due date" autoFocus value={value ?? ""}
    onChange={event => onChange(event.target.value || null)} onBlur={() => setPicking(false)} />;
  return <label className={styles.picker} data-kind="due">
    <Glyph name="calendar" />
    <select aria-label="Due date" value={value ?? ""} onChange={event => {
      if (event.target.value === "pick") return setPicking(true);
      onChange(event.target.value || null);
    }}>
      <option value="">No date</option>
      {choices.map(choice => <option key={choice.label} value={choice.value}>{choice.label} · {choice.shown}</option>)}
      {!known && value && <option value={value}>{dueText({ status: "open", due: value, doneAt: null }, today).replace(/^Due |^Overdue · was due /, "")}</option>}
      <option value="pick">Pick a date…</option>
    </select>
    <Glyph name="chevron-down" />
  </label>;
}

function QuickAdd({ owner, people, today, send, mine }: { owner: string; people: string[]; today: string; send: Send; mine?: boolean }) {
  const [text, setText] = useState("");
  const [who, setWho] = useState(owner);
  const [due, setDue] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const problem = todoProblem(text);
  return <form className={styles.quickAdd} data-active={text.trim().length > 0} onSubmit={async event => {
    event.preventDefault();
    if (!text.trim() || problem) return;
    setBusy(true);
    const ok = await send({ action: "todo_add", text, owner: who, due });
    setBusy(false);
    if (ok) { setText(""); setDue(null); setWho(owner); }
  }}>
    <Glyph name="plus" />
    <input aria-label={"Add a to-do for " + personName(owner)} placeholder={mine ? "Add a to-do…" : "Add a to-do for " + personName(owner) + "…"} value={text} maxLength={200}
      type={problem ? "password" : "text"} onChange={event => setText(event.target.value)} aria-invalid={Boolean(problem)} />
    {text.trim() && <>
      <OwnerPicker value={who} people={people} onChange={setWho} />
      <DuePicker value={due} today={today} onChange={setDue} />
      <button type="submit" className={work.btn} data-primary disabled={busy || Boolean(problem)}>Add</button>
    </>}
    {problem && <p className={styles.problem} role="alert">{problem}</p>}
  </form>;
}

function TodoRow({ todo, view, jobs, snapshot, since, send, open, onOpen, dragging, line, onDragStart, onDragEnd, onDragOver, onDrop }: {
  todo: TodoView; view: TodosView; jobs: WorkerJobView[]; snapshot: MapSnapshot; since: string | null; send: Send; open?: boolean; onOpen?: () => void; dragging?: boolean;
  line?: "before" | "after" | null; onDragStart?: () => void; onDragEnd?: () => void; onDragOver?: (event: DragEvent) => void; onDrop?: (event: DragEvent) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [menu, setMenu] = useState(false);
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState(todo.text);
  const [owner, setOwner] = useState(todo.owner);
  const [due, setDue] = useState(todo.due);
  const [topic, setTopic] = useState(todo.how?.topic ?? "");
  const done = todo.status === "done";
  const overdue = isOverdue(todo, view.today);
  const edited = editedBy(todo, view.viewer.id, since);
  const job = todo.source === "job" && todo.sourceRef ? jobs.find(item => item.goal === todo.sourceRef) : undefined;
  const problem = todoProblem(text);
  async function change(fields: Record<string, unknown>) {
    setBusy(true);
    const ok = await send({ action: "todo_edit", id: todo.id, since: todo.updatedAt, fields });
    setBusy(false);
    if (ok) { setEditing(false); setMenu(false); }
  }
  const source = todo.source === "slack" ? (todo.permalink ? <a href={todo.permalink} target="_blank" rel="noreferrer"><Glyph name="hash" />{sourceText(todo)}</a>
    : <span><Glyph name="hash" />{sourceText(todo)}</span>)
    : todo.source === "job" && todo.sourceRef ? <Link href={jobUrl(todo.sourceRef)} prefetch={false}><Glyph name="repeat-2" />
      {"From job" + (job ? " · " + titleOf(snapshot, job) : "")}</Link>
    : <span className={styles.muted}><Glyph name={todo.source === "chat" ? "message-circle" : "plus"} />{sourceText(todo)}</span>;
  const dueLabel = dueText(todo, view.today);
  const where = view.steps ? howText(todo, view.todos) : null;
  return <li className={styles.todo} data-done={done || undefined} data-overdue={overdue || undefined} data-dragging={dragging || undefined}
    data-line={line ?? undefined} draggable={!done && !editing && !open} data-open={open || undefined} onDragStart={event => { event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", todo.id); onDragStart?.(); }}
    onDragEnd={onDragEnd} onDragOver={onDragOver} onDrop={onDrop}>
    {!done && !editing && <span className={styles.grip} aria-hidden="true"><Glyph name="grip-vertical" /></span>}
    <button type="button" role="checkbox" aria-checked={done} className={styles.check} disabled={busy}
      aria-label={(done ? "Reopen: " : "Mark done: ") + todo.text} onClick={() => void change({ status: done ? "open" : "done" })}>
      {done && <Glyph name="check" />}</button>
    {editing ? <form className={styles.edit} onSubmit={event => {
      event.preventDefault();
      if (problem) return;
      const fields: Record<string, unknown> = {};
      if (text.trim() !== todo.text) fields.text = text;
      if (owner !== todo.owner) fields.owner = owner;
      if (due !== todo.due) fields.due = due;
      // The group is kept beside the to-do, so it is saved first and leaves the to-do's own copy as it was.
      const group = topic.replace(/\s+/g, " ").trim(), moved = view.groups && group !== (todo.how?.topic ?? "");
      if (!Object.keys(fields).length && !moved) return setEditing(false);
      void (async () => {
        if (moved) { setBusy(true); const ok = await send({ action: "todo_work", id: todo.id, since: todo.updatedAt, do: "about", topic: group || null }); setBusy(false); if (!ok) return; }
        if (Object.keys(fields).length) await change(fields); else setEditing(false);
      })();
    }}>
      <input aria-label="To-do" value={text} maxLength={200} autoFocus type={problem ? "password" : "text"} onChange={event => setText(event.target.value)} />
      <div>
        <OwnerPicker value={owner} people={view.people} onChange={setOwner} />
        <DuePicker value={due} today={view.today} onChange={setDue} />
        {view.groups && <label className={styles.picker} data-kind="group"><Glyph name="layers" />
          <input aria-label="Group" placeholder="Group" list={"today-groups-" + todo.id} value={topic} maxLength={howLimits.topic} onChange={event => setTopic(event.target.value)} />
          <datalist id={"today-groups-" + todo.id}>{topicsOf(view.todos).map(name => <option key={name} value={name} />)}</datalist></label>}
        <button type="button" className={styles.textButton} onClick={() => { setEditing(false); setText(todo.text); setOwner(todo.owner); setDue(todo.due); setTopic(todo.how?.topic ?? ""); }}>Cancel</button>
        <button type="submit" className={work.btn} data-primary disabled={busy || Boolean(problem) || !text.trim()}>Save</button>
      </div>
      {problem && <p className={styles.problem} role="alert">{problem}</p>}
    </form> : <span className={styles.text}>
      {onOpen ? <button type="button" className={styles.openRow} aria-expanded={open} onClick={onOpen}><strong>{todo.text}</strong>{where && <small>{where}</small>}</button> : <strong>{todo.text}</strong>}
      {(todo.source === "job" || todo.source === "slack" || done) && <small className={styles.meta}>{source}{done && <><i>·</i><span>{dueLabel}</span></>}</small>}
      {edited && <small className={styles.edited}><Glyph name="pencil" />{edited.text} · {when(todo.updatedAt)}</small>}
    </span>}
    {!editing && <span className={styles.rowEnd}>
      {!done && todo.due && (overdue || todo.due === view.today ? <em className={styles.chip} data-tone={overdue ? "warn" : "accent"}>{dueLabel.replace(" · was due ", " · ")}</em>
        : <small className={styles.muted}>{dueLabel.replace(/^Due /, "")}</small>)}
      <button type="button" className={styles.more} aria-label={"More for: " + todo.text} aria-expanded={menu} onClick={() => setMenu(value => !value)}><Glyph name="ellipsis" /></button>
      {menu && <div className={styles.menu} role="menu">
        <button type="button" role="menuitem" onClick={() => { setMenu(false); setEditing(true); }}><Glyph name="pencil" />Edit</button>
        {view.people.filter(person => person !== todo.owner).map(person => <button key={person} type="button" role="menuitem" disabled={busy}
          onClick={() => void change({ owner: person })}><span className={styles.avatarSmall}>{personName(person)[0]}</span>Move to {personName(person)}’s list</button>)}
        <button type="button" role="menuitem" onClick={() => { setMenu(false); setEditing(true); }}><Glyph name="calendar" />Set due date</button>
        {todo.source === "slack" && todo.permalink && <a role="menuitem" href={todo.permalink} target="_blank" rel="noreferrer"><Glyph name="external-link" />Open in Slack</a>}
        {todo.source === "job" && todo.sourceRef && <Link role="menuitem" href={jobUrl(todo.sourceRef)} prefetch={false}><Glyph name="external-link" />Open job</Link>}
        <button type="button" role="menuitem" data-danger disabled={busy} onClick={async () => {
          if (!window.confirm("Delete this to-do from both lists? HQ keeps a copy in its database.")) return;
          setBusy(true);
          await send({ action: "todo_delete", id: todo.id, since: todo.updatedAt });
          setBusy(false);
        }}><Glyph name="trash-2" />Delete</button>
      </div>}
    </span>}
    {open && !editing && !done && <HowPanel key={todo.id} todo={todo} view={view} send={send} job={todo.source === "job" && todo.sourceRef ? jobUrl(todo.sourceRef) : null} />}
  </li>;
}

// ------------------------------------------------------------------ Recent decisions and since the last visit

function Decisions({ notes, ctx, ready }: { notes: NoteView[]; ctx: TodayContext; ready: boolean }) {
  return <section className={styles.section} aria-labelledby="today-decisions">
    <h2 id="today-decisions">Recent decisions{notes.length > 0 && <small>Last 14 days</small>}</h2>
    {!notes.length ? <p className={styles.sub}>{ready ? "No decisions in the last 14 days. Type /hq decision in Slack, or tell a connected chat to add one to HQ."
      : "Decisions show here once Slack notes or chats are set up."}</p>
      : <ul className={styles.list}>{notes.slice(0, 4).map(note => <li key={note.id} className={styles.decision}>
        <Glyph name="flag" />
        <span className={styles.text}>
          <small>Decision · {note.component ? <Link href={mapHref(note.component) + "&explore=1"} prefetch={false}>{ctx.itemName(note.component)}</Link> : "Unfiled"}</small>
          <strong>{note.summary}</strong>
          <small>{note.author ? personName(note.author) : "A founder"} · decided {ctx.day(note.at)} · from {isChatNote(note) ? "a chat" : "Slack"}</small>
          {note.understood === "model" && <small className={styles.read}><Glyph name="eye" />Read by HQ{note.component ? " · " + ctx.itemName(note.component) : ""} · {note.confidence === "low" ? "not sure" : "high confidence"}</small>}
        </span>
        {note.permalink && <a className={styles.textLink} href={note.permalink} target="_blank" rel="noreferrer">Slack ↗</a>}
      </li>)}</ul>}
  </section>;
}

type Extra = { id: string; at: string; title: string; detail: string; href: string; icon: string };
/** Jobs that finished or stopped since the previous visit. */
function finishedSince(jobs: WorkerJobView[], since: string | null, ctx: TodayContext): Extra[] {
  if (!since) return [];
  return jobs.filter(job => ["candidate_ready", "awaiting_delivery", "failed", "cancelled"].includes(job.state) && job.updatedAt > since)
    .map(job => ({ id: "job" + job.goal, at: job.updatedAt, title: ctx.titleOf(job) + " · " + jobStatus(job).label.toLowerCase(), detail: "Job",
      href: jobUrl(job.goal), icon: job.state === "failed" ? "triangle-alert" : "circle-check" }));
}
function todoRows(view: TodosView | null, since: string | null): Extra[] {
  if (!view || view.state !== "ready") return [];
  return todoChangesSince(view.todos, view.viewer.id, since).map(change => ({ id: "todo" + change.who, at: change.at,
    title: change.who + " changed " + (change.rows.length === 1 ? "1 to-do" : change.rows.length + " to-dos"),
    detail: change.rows.slice(0, 2).map(row => row.text).join(" · "), href: "#today-todos", icon: "pencil" }));
}

const updateIcon: Record<string, string> = { note: "notebook-tabs", session: "messages-square", output: "file-check-2",
  decision: "circle-help", approval: "check-check", handoff: "send", assignment: "bot" };
function Since({ rows, reviews, since, extra }: { rows: Update[]; reviews: Reviews; since: string | null; extra: Extra[] }) {
  const [all, setAll] = useState(false);
  const merged: (Extra & { kind: string; state?: string })[] = [...rows.map(row => ({ ...row, kind: row.kind, icon: updateIcon[row.kind] ?? "layers" })),
    ...extra.map(row => ({ ...row, kind: "extra" }))].sort((a, b) => b.at.localeCompare(a.at));
  const list = all ? merged : merged.slice(0, 4);
  return <section className={styles.section} aria-labelledby="today-since">
    <h2 id="today-since">Since you were last here{merged.length > 0 && <small>{merged.length === 1 ? "1 update" : merged.length + " updates"}{since ? " since " + clock(since) : ""}</small>}</h2>
    {reviews.feed.source !== "github" && merged.some(row => row.kind === "pull") && <p className={styles.sub}>
      {reviews.feed.source === "snapshot" ? "Pull requests come from the saved review. Automatic GitHub checks are off." : "GitHub could not be reached; pull requests may be out of date."}</p>}
    {!merged.length ? <Quiet icon="sun" title={since ? "Quiet since " + clock(since) : "Nothing new yet"}>
      No new jobs, pull requests or notes. A good time to pick the next check from the Map.</Quiet>
      : <ul className={styles.list}>{list.map(row => {
        const body = <>
          {row.kind === "pull" ? <ChangeIcon state={row.state ?? ""} /> : <Glyph name={row.icon} />}
          <span className={styles.text}><strong>{row.title}</strong><small>{row.detail}</small></span>
          <Glyph name="chevron-right" />
        </>;
        return <li key={row.id}>{row.kind === "pull" ? <a className={styles.update} href={row.href} target="_blank" rel="noreferrer">{body}</a>
          : <Link className={styles.update} href={row.href} prefetch={false}>{body}</Link>}</li>;
      })}</ul>}
    {merged.length > 4 && <button type="button" className={styles.fold} aria-expanded={all} onClick={() => setAll(value => !value)}>
      <Glyph name="chevron-down" />{all ? "Show fewer" : "Show all " + merged.length}</button>}
  </section>;
}

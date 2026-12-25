"use client";

import Link from "next/link";
import { useMemo, useState, type DragEvent, type ReactNode } from "react";
import { atlas } from "@/lib/living-map/atlas";
import { mapHref } from "@/lib/living-map/component-workspace";
import { manifestoFor } from "@/lib/living-map/manifesto";
import { sinceLastVisit, type Update } from "@/lib/living-map/today";
import { attentionItems, foldedSummary, macRows, recentDecisions, runningCards, runningCount, type AttentionItem, type MacRow, type RunningCard,
  type TodayContext } from "@/lib/living-map/hq-today";
import { isChatNote, readNotesView, type NoteView } from "@/lib/living-map/hq-slack-notes-view";
import { dueChoices, dueText, editedBy, isOverdue, listCount, personName, positionBetween, readTodosView, sourceText, todoChangesSince,
  todoLists, todoProblem, todoSecretMessage, type TodoList, type TodosView, type TodoView } from "@/lib/living-map/hq-todos-view";
import { errorText, jobStatus, type WorkerJobView } from "@/lib/living-map/hq-work";
import { Glyph } from "./journey-icon";
import type { MapSnapshot } from "./map-model";
import { ChangeIcon, RepositoryChanges, type Reviews } from "./github-changes";
import { command, jobUrl, titleOf, type Queue } from "./hq-work";
import { Note } from "./hq-slack-notes";
import { workUrl } from "./journey-model";
import styles from "./today.module.css";
import work from "./hq-work.module.css";

/**
 * Today v2 (Figma page 13, frames 92–96; docs/architecture/hq-today.md): what needs a founder, what runs on the Macs,
 * one to-do list per founder, recent decisions and what changed since the last visit. Everything comes from the one
 * founder API read the workspace makes for the whole page. Nothing here starts or changes anything by itself: every
 * attention row opens the place where a founder decides.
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
  const attention = data ? attentionItems(data, ctx) : [];
  const running = data ? runningCards(data, ctx) : [];
  const macs = data ? macRows(data.devices, data.jobs, now) : [];
  const todos = readTodosView(data?.todos);
  const notes = data ? readNotesView(data.notes) : null;
  const updates = today ? sinceLastVisit(today.entries, reviews.feed, visible, today.since) : [];
  return <div className={`${styles.surface} ${work.hq}`}>
    <header className={styles.head}>
      <div><h1>Today</h1>
        <p>{new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}.
          {today && (today.since ? " You were last here " + visitTime(today.since) + "." : " This is your first visit.")}</p></div>
      {founder && <div className={styles.headActions}>
        {data?.whatsapp && <Link className={work.btn} href="/internal/communication-pilot" prefetch={false}><Glyph name="message-circle" />WhatsApp</Link>}
        <Link className={work.btn} data-primary href={workUrl} prefetch={false}><Glyph name="plus" />New work</Link>
      </div>}
    </header>
    {!founder ? <>
      <p role="status" className={styles.quietText}>Sign in as a founder to see what needs attention, what is running and the to-do lists.</p>
      {today ? <Since rows={updates} reviews={reviews} since={today.since} extra={[]} /> : <RepositoryChanges reviews={reviews} visible={visible} />}
    </> : <>
      <div className={styles.pair} data-wide>
        <Attention items={attention} queue={queue} snapshot={snapshot} notes={notes?.notes ?? []} founders={notes?.founders ?? []} />
        <Running cards={running} macs={macs} queue={queue} />
      </div>
      <Todos view={todos} queue={queue} jobs={data?.jobs ?? []} snapshot={snapshot} since={today?.since ?? null} />
      <div className={styles.pair}>
        <Decisions notes={notes?.state === "ready" ? recentDecisions(notes.notes, now) : []} ctx={ctx} ready={notes?.state === "ready"} />
        {today ? <Since rows={updates} reviews={reviews} since={today.since}
          extra={[...finishedSince(data?.jobs ?? [], today.since, ctx), ...todoRows(todos, today.since)]} />
          : <RepositoryChanges reviews={reviews} visible={visible} />}
      </div>
    </>}
  </div>;
}

// ------------------------------------------------------------------ Needs attention

const shown = 5;
function Attention({ items, queue, snapshot, notes, founders }: { items: AttentionItem[]; queue: Queue; snapshot: MapSnapshot; notes: NoteView[]; founders: string[] }) {
  const [more, setMore] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const rows = more ? items : items.slice(0, shown);
  const rest = items.slice(shown);
  return <section className={styles.section} aria-labelledby="today-attention">
    <h2 id="today-attention">Needs attention{items.length > 0 && <span className={styles.count} data-tone="warn">{items.length}</span>}</h2>
    {queue.status === "loading" ? <p role="status" className={styles.sub}>Checking what waits for you…</p>
      : queue.status === "unset" ? <Quiet icon="laptop" title="The Mac queue isn’t set up on this HQ yet.">
        Needs attention reads the queue, notes and Logistics through it. The rest of HQ works as usual.</Quiet>
      : queue.status === "failed" ? <div role="status"><p className={styles.sub}>Couldn’t load what needs attention.</p>
        <button type="button" className={work.btn} onClick={queue.reload}>Retry</button></div>
      : !items.length ? <Quiet icon="circle-check" tone="ok" title="Nothing needs you right now">
        Plans to approve, open questions, stopped jobs and renewals will show up here as they come in.</Quiet>
      : <>
        <p className={styles.sub}>Waiting on one of you. Most urgent first.</p>
        <ul className={styles.list}>{rows.map(item => {
          const note = item.note ? notes.find(entry => entry.id === item.note) : undefined;
          return <li key={item.key} className={styles.attention} data-kind={item.kind} data-tone={item.tone}>
            <span className={styles.tile} data-tone={item.tone}><Glyph name={item.icon} /></span>
            <span className={styles.text}>
              <small data-tone={item.tone}>{item.eyebrow}</small>
              <strong>{item.title}</strong>
              <small>{item.detail}</small>
            </span>
            {item.href ? <Link className={work.btn} href={item.href} prefetch={false}>{item.action}</Link>
              : <button type="button" className={work.btn} aria-expanded={open === item.key} disabled={!note}
                onClick={() => setOpen(value => value === item.key ? null : item.key)}>{item.action}</button>}
            {open === item.key && note && <div className={styles.inline}>
              <Note note={note} snapshot={snapshot} queue={queue} where founders={founders} />
            </div>}
          </li>;
        })}</ul>
        {rest.length > 0 && <button type="button" className={styles.fold} aria-expanded={more} onClick={() => setMore(value => !value)}>
          <Glyph name="chevron-down" />{more ? "Show the five most urgent" : foldedSummary(rest)}</button>}
      </>}
  </section>;
}

function Quiet({ icon, title, children, tone, action }: { icon: string; title: string; children: ReactNode; tone?: string; action?: ReactNode }) {
  return <div className={styles.quiet} role="status">
    <span className={styles.tile} data-tone={tone ?? "accent"}><Glyph name={icon} /></span>
    <span><strong>{title}</strong><small>{children}</small></span>
    {action}
  </div>;
}

// ------------------------------------------------------------------ Running now

const phases = ["Plan", "Build", "Review", "Done"];
function Running({ cards, macs, queue }: { cards: RunningCard[]; macs: MacRow[]; queue: Queue }) {
  const online = macs.filter(mac => mac.state !== "offline");
  const free = online.filter(mac => mac.state === "free");
  const idle = !macs.length ? "No Mac is enrolled yet." : !online.length ? "No Mac is online right now."
    : free.length === online.length ? (online.length === 1 ? online[0].name + " is online and free." : online.length === 2 ? "Both Macs are online and free." : "All " + online.length + " Macs are online and free.")
      : free.length + " of " + online.length + " Macs online are free.";
  return <section className={styles.section} aria-labelledby="today-running">
    <h2 id="today-running">Running now{cards.length > 0 && <small>{runningCount(cards)}</small>}</h2>
    {queue.status !== "ready" ? <p className={styles.sub}>{queue.status === "loading" ? "Checking the Macs…" : "Nothing to show: the Mac queue isn’t readable here."}</p> : <>
      {!cards.length ? <Quiet icon="laptop" title="Nothing is running" action={<Link className={work.btn} href={workUrl} prefetch={false}><Glyph name="play" />New work</Link>}>
        {idle}</Quiet>
        : <div className={styles.cards}>{cards.map(card => <RunningJob key={card.goal} card={card} />)}</div>}
      {macs.length > 0 && <ul className={styles.macs} aria-label="Macs">{macs.map(mac => <li key={mac.id} data-state={mac.state}>
        <Glyph name="laptop" /><span><strong>{mac.name}</strong><small>{mac.detail}</small></span>
        <em data-tone={mac.state === "busy" ? "accent" : mac.state === "free" ? "ok" : "quiet"}>{mac.state === "busy" ? "Busy" : mac.state === "free" ? "Free" : "Offline"}</em>
      </li>)}</ul>}
    </>}
  </section>;
}

function RunningJob({ card }: { card: RunningCard }) {
  return <article className={styles.card} data-tone={card.tone} aria-label={card.title}>
    <div className={styles.cardHead}>
      <span className={styles.tile} data-tone={card.tone === "warn" ? "warn" : card.readOnly ? "quiet" : "accent"}><Glyph name={card.icon} /></span>
      <span className={styles.text}><small>{card.eyebrow}</small><strong>{card.title}</strong></span>
      <em className={styles.chip} data-tone={card.tone}>{card.tag}</em>
    </div>
    {card.phase !== null ? <ol className={styles.phases} aria-label={"Step: " + phases[card.phase]}>{phases.map((name, index) =>
      <li key={name} data-phase={index < card.phase! ? "done" : index === card.phase ? (card.tone === "warn" ? "waiting" : "current") : "later"}>
        <i />{name}</li>)}</ol>
      : card.fraction !== null ? <div className={styles.bar} data-tone={card.tone}><i style={{ width: Math.round(card.fraction * 100) + "%" }} /></div> : null}
    <p className={styles.line}>{card.line}</p>
    <footer className={styles.cardFoot}>
      <span><Glyph name="clock-3" /><b>{card.elapsed}</b></span>
      <span><Glyph name="laptop" />{card.mac}</span>
      {card.agent && <span><Glyph name="bot" />{card.agent}</span>}
      <Link href={jobUrl(card.goal)} prefetch={false}>Open<Glyph name="chevron-right" /></Link>
    </footer>
  </article>;
}

// ------------------------------------------------------------------ To-dos

function Todos({ view, queue, jobs, snapshot, since }: { view: TodosView | null; queue: Queue; jobs: WorkerJobView[]; snapshot: MapSnapshot; since: string | null }) {
  const [drag, setDrag] = useState<TodoView | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const lists = useMemo(() => view?.state === "ready" ? todoLists(view) : [], [view]);
  async function send(body: Record<string, unknown>) {
    const result = await command(body);
    setProblem(result.ok ? null : result.error === "private_text" ? todoSecretMessage : errorText(result.error));
    queue.reload();
    return result.ok;
  }
  return <section className={styles.section} aria-labelledby="today-todos">
    <h2 id="today-todos">To-dos<small>Either of you can add to, edit or move items in both lists</small></h2>
    {!view ? <p className={styles.sub}>{queue.status === "loading" ? "Loading the lists…" : "The to-do lists need the Mac queue's founder API, which isn’t readable here."}</p>
      : view.state !== "ready" ? <Quiet icon="list-checks" title="Not set up yet">
        {view.state === "unstored" ? "To-dos need one more table in HQ’s database (migration 008). Until then, to-dos sent from Slack stay on each item’s Notes from Slack."
          : "HQ can’t reach its database right now. The lists come back when it can."}</Quiet>
      : <>
        {problem && <p className={work.notice} data-tone="warn" role="status">{problem}</p>}
        <div className={styles.lists}>{lists.map(list => <TodoListCard key={list.owner} list={list} view={view} jobs={jobs} snapshot={snapshot} since={since}
          drag={drag} setDrag={setDrag} send={send} />)}</div>
      </>}
  </section>;
}

type Send = (body: Record<string, unknown>) => Promise<boolean>;
function TodoListCard({ list, view, jobs, snapshot, since, drag, setDrag, send }: { list: TodoList; view: TodosView; jobs: WorkerJobView[]; snapshot: MapSnapshot;
  since: string | null; drag: TodoView | null; setDrag: (todo: TodoView | null) => void; send: Send }) {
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
  return <article className={styles.todoList} aria-label={name + "’s to-dos"} data-owner={list.owner}
    onDragOver={event => { if (drag) { event.preventDefault(); if (!list.open.length) setTarget({ id: null, after: true }); } }}
    onDrop={event => void drop(event, null)}>
    <header className={styles.listHead}>
      <span className={styles.avatar}>{name[0]}</span>
      <span><strong>{name}’s to-dos</strong><small>{listCount(list)}</small></span>
    </header>
    <QuickAdd owner={list.owner} people={view.people} today={view.today} send={send} />
    {!list.open.length ? <div className={styles.clear}><strong>All clear for {name}</strong>
      <small>Add one above, type /hq todo in Slack, or ask a connected chat to add it.</small></div>
      : <ul className={styles.list}>{list.open.map(todo => <TodoRow key={todo.id} todo={todo} view={view} jobs={jobs} snapshot={snapshot} since={since} send={send}
        dragging={drag?.id === todo.id} line={target?.id === todo.id ? (target.after ? "after" : "before") : null}
        onDragStart={() => setDrag(todo)} onDragEnd={() => { setDrag(null); setTarget(null); }}
        onDragOver={event => { if (!drag) return; event.preventDefault(); event.stopPropagation();
          const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
          setTarget({ id: todo.id, after: event.clientY > box.top + box.height / 2 }); }}
        onDrop={event => { event.stopPropagation(); void drop(event, todo); }} />)}</ul>}
    {drag && <p className={styles.hint}>Drag between lists to reassign. The blue line shows where it lands.</p>}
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

function QuickAdd({ owner, people, today, send }: { owner: string; people: string[]; today: string; send: Send }) {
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
    <input aria-label={"Add a to-do for " + personName(owner)} placeholder={"Add a to-do for " + personName(owner) + "…"} value={text} maxLength={200}
      type={problem ? "password" : "text"} onChange={event => setText(event.target.value)} aria-invalid={Boolean(problem)} />
    <OwnerPicker value={who} people={people} onChange={setWho} />
    <DuePicker value={due} today={today} onChange={setDue} />
    {text.trim() && <button type="submit" className={work.btn} data-primary disabled={busy || Boolean(problem)}>Add</button>}
    {problem && <p className={styles.problem} role="alert">{problem}</p>}
  </form>;
}

function TodoRow({ todo, view, jobs, snapshot, since, send, dragging, line, onDragStart, onDragEnd, onDragOver, onDrop }: {
  todo: TodoView; view: TodosView; jobs: WorkerJobView[]; snapshot: MapSnapshot; since: string | null; send: Send; dragging?: boolean;
  line?: "before" | "after" | null; onDragStart?: () => void; onDragEnd?: () => void; onDragOver?: (event: DragEvent) => void; onDrop?: (event: DragEvent) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [menu, setMenu] = useState(false);
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState(todo.text);
  const [owner, setOwner] = useState(todo.owner);
  const [due, setDue] = useState(todo.due);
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
  return <li className={styles.todo} data-done={done || undefined} data-overdue={overdue || undefined} data-dragging={dragging || undefined}
    data-line={line ?? undefined} draggable={!done && !editing} onDragStart={event => { event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", todo.id); onDragStart?.(); }}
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
      if (!Object.keys(fields).length) return setEditing(false);
      void change(fields);
    }}>
      <input aria-label="To-do" value={text} maxLength={200} autoFocus type={problem ? "password" : "text"} onChange={event => setText(event.target.value)} />
      <div>
        <OwnerPicker value={owner} people={view.people} onChange={setOwner} />
        <DuePicker value={due} today={view.today} onChange={setDue} />
        <button type="button" className={styles.textButton} onClick={() => { setEditing(false); setText(todo.text); setOwner(todo.owner); setDue(todo.due); }}>Cancel</button>
        <button type="submit" className={work.btn} data-primary disabled={busy || Boolean(problem) || !text.trim()}>Save</button>
      </div>
      {problem && <p className={styles.problem} role="alert">{problem}</p>}
    </form> : <span className={styles.text}>
      <strong>{todo.text}</strong>
      <small className={styles.meta}>{source}<i>·</i>
        {done ? <span>{dueLabel}</span> : overdue || todo.due === view.today ? <em className={styles.chip} data-tone={overdue ? "warn" : "accent"}>{dueLabel}</em> : <span>{dueLabel}</span>}</small>
      {edited && <small className={styles.edited}><Glyph name="pencil" />{edited.text} · {when(todo.updatedAt)}</small>}
    </span>}
    {!editing && <span className={styles.rowEnd}>
      <span className={styles.avatar} title={personName(todo.owner)}>{personName(todo.owner)[0]}</span>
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

"use client";

import Link from "next/link";
import { useState } from "react";
import { categoryLabel, fileCategories, titleFromName, type FileCategory } from "@/lib/living-map/hq-files-view";
import { fieldProblem } from "@/lib/living-map/hq-logistics-view";
import { answersFor, askedFor, asker, askOf, fileTooBig, howLimits, linkProblem, waitingFor, type TodoStep } from "@/lib/living-map/hq-todo-how-view";
import { personName, todoProblem, todoSecretMessage, type TodosView, type TodoView } from "@/lib/living-map/hq-todos-view";
import { Glyph } from "./journey-icon";
import { uploadFile } from "./logistics-files";
import work from "./hq-work.module.css";
import styles from "./today.module.css";
import type { Send } from "./today";

/**
 * How a to-do gets done, opened under its row on Today (Figma page 13, frames 123 and 124; docs/architecture/hq-today.md).
 * Steps to work through, a question to answer, a yes or no, or a question to the other founder when stuck. Every button
 * writes something down in HQ or opens a page. Nothing here releases, sends or runs anything.
 */

type Props = { todo: TodoView; view: TodosView; send: Send; /** The page of the job a "Review the result" to-do is about. */ job: string | null };
/** One press at a time, always on the copy the page shows. */
function usePress(todo: TodoView, send: Send) {
  const [busy, setBusy] = useState<string | null>(null);
  const press = async (what: string, more: Record<string, unknown> = {}) => {
    if (busy) return false;
    setBusy(what);
    const ok = await send({ action: "todo_work", id: todo.id, since: todo.updatedAt, do: what, ...more });
    setBusy(null);
    return ok;
  };
  return { busy, press };
}

export function HowPanel({ todo, view, send, job }: Props) {
  const { busy, press } = usePress(todo, send);
  const [writing, setWriting] = useState(false), [stuck, setStuck] = useState(false);
  const ask = askOf(todo), steps = todo.how?.steps ?? [], waits = waitingFor(todo, view.todos), answered = askedFor(todo, view.todos).filter(item => item.how?.answer);
  const other = view.people.find(person => person !== (view.viewer.label ?? todo.owner)) ?? null;
  const close = () => setWriting(false);
  const finish = <button type="button" className={styles.plain} data-end disabled={Boolean(busy)} onClick={() => void send({ action: "todo_edit", id: todo.id, since: todo.updatedAt, fields: { status: "done" } })}>Mark done</button>;
  return <div className={styles.how}>
    {view.groups && <DoneWhen todo={todo} busy={Boolean(busy)} press={press} />}
    {answered.map(item => <Said key={item.id} todo={item} />)}
    {waits && <p data-quiet>Waiting on {personName(waits.owner)}: {waits.text}</p>}
    {writing ? <StepsEditor steps={steps} busy={Boolean(busy)} cancel={close} save={async list => { if (await press("steps", { steps: list })) close(); }} />
      : stuck && other ? <Stuck other={other} busy={Boolean(busy)} cancel={() => setStuck(false)} ask={async question => { if (await press("stuck", { owner: other, question })) setStuck(false); }} />
      : ask === "answer" ? <Answer todo={todo} busy={Boolean(busy)} press={press} />
      : ask === "choice" ? <Choice busy={Boolean(busy)} press={press} />
      : steps.length ? <>
        <Steps todo={todo} steps={steps} busy={Boolean(busy)} press={press} send={send} />
        {todo.how?.suggested && <p data-quiet>HQ wrote these. Change any that are wrong.</p>}
        <div className={styles.row}>
          {other && !waits && <button type="button" className={styles.plain} data-accent onClick={() => setStuck(true)}>Ask {personName(other)}</button>}
          <button type="button" className={styles.plain} onClick={() => setWriting(true)}>Change the steps</button>
          {todo.how?.suggested && view.suggests && <button type="button" className={styles.plain} disabled={Boolean(busy)} onClick={() => void press("suggest")}>{busy === "suggest" ? "Writing…" : "Try again"}</button>}{finish}
        </div>
      </> : job ? <div className={styles.row}><Link className={work.btn} data-primary href={job} prefetch={false}>Open the job</Link>{finish}</div>
      : todo.how?.writing && busy !== "suggest" ? <><p data-quiet role="status">HQ is writing the steps…</p>
        <div className={styles.row}><button type="button" className={styles.plain} onClick={() => setWriting(true)}>Write my own</button>{finish}</div></>
      : <>
        <p data-quiet>Nobody has written how to do this yet.</p>
        <div className={styles.row}>
          {view.suggests && <button type="button" className={work.btn} data-primary disabled={Boolean(busy)} onClick={() => void press("suggest")}>{busy === "suggest" ? "Writing the steps…" : "Write the steps for me"}</button>}
          <button type="button" className={work.btn} data-primary={!view.suggests || undefined} disabled={Boolean(busy)} onClick={() => setWriting(true)}>Write my own</button>
        </div>
        <div className={styles.row}>
          {other && !waits && <button type="button" className={styles.plain} data-accent onClick={() => setStuck(true)}>Ask {personName(other)}</button>}
          <button type="button" className={styles.plain} disabled={Boolean(busy)} onClick={() => void press("ask", { ask: "answer" })}>It’s a question</button>
          <button type="button" className={styles.plain} disabled={Boolean(busy)} onClick={() => void press("ask", { ask: "choice" })}>It’s a yes or no</button>{finish}
        </div>
      </>}
    {!writing && !stuck && ask !== "steps" && <div className={styles.row}>
      {other && !waits && asker(todo) !== other && <button type="button" className={styles.plain} data-accent onClick={() => setStuck(true)}>Ask {personName(other)}</button>}
      <button type="button" className={styles.plain} disabled={Boolean(busy)} onClick={() => void press("ask", { ask: "steps" })}>Use steps instead</button>{finish}</div>}
  </div>;
}

/** What finished looks like, in a line or two. It is what the steps lead to, whoever writes them. */
function DoneWhen({ todo, busy, press }: { todo: TodoView; busy: boolean; press: (what: string, more?: Record<string, unknown>) => Promise<boolean> }) {
  const [writing, setWriting] = useState(false), [text, setText] = useState(todo.how?.doneWhen ?? "");
  const problem = todoProblem(text), said = todo.how?.doneWhen;
  if (!writing) return <div className={styles.row}>{said && <p className={styles.doneWhen}><b>Done when</b> {said}</p>}
    <button type="button" className={styles.plain} data-end={said ? true : undefined} onClick={() => { setText(said ?? ""); setWriting(true); }}>{said ? "Change" : "Say what done looks like"}</button></div>;
  return <form className={styles.row} onSubmit={async event => { event.preventDefault(); if (problem) return; if (await press("about", { doneWhen: text.trim() || null })) setWriting(false); }}>
    <input aria-label={"What done looks like for: " + todo.text} placeholder="Done when…" value={text} maxLength={howLimits.doneWhen} autoFocus onChange={event => setText(event.target.value)} aria-invalid={Boolean(problem)} style={{ flex: "1 1 220px", width: "auto" }} />
    <button type="submit" className={work.btn} data-primary disabled={busy || Boolean(problem)}>Save</button><button type="button" className={styles.plain} onClick={() => setWriting(false)}>Cancel</button>
    {problem && <p className={styles.problem} role="alert" style={{ flexBasis: "100%" }}>{problem}</p>}
  </form>;
}

/** What the other founder answered, on the to-do that waited for it. */
const Said = ({ todo }: { todo: TodoView }) => <div>
  <p data-quiet>{todo.how?.answeredLabel ? personName(todo.how.answeredLabel) : "Your co-founder"} answered: {todo.text}</p>
  <p className={styles.said}>{todo.how?.answer}</p>
</div>;

function Steps({ todo, steps, busy, press, send }: { todo: TodoView; steps: TodoStep[]; busy: boolean; press: (what: string, more?: Record<string, unknown>) => Promise<boolean>; send: Send }) {
  const now = steps.findIndex(step => !step.done);
  return <ol className={styles.steps}>{steps.map((step, at) => <li key={step.id} data-done={step.done || undefined} data-now={at === now || undefined}>
    <button type="button" role="checkbox" aria-checked={step.done} className={styles.mark} disabled={busy} title={step.done ? "Not done after all" : "Done"}
      aria-label={(step.done ? "Not done: " : "Done: ") + step.text} onClick={() => void press("tick", { step: step.id, done: !step.done })}>{step.done ? <Glyph name="check" /> : at + 1}</button>
    <span><b>{step.text}</b>{step.files && <small>{step.stored.length ? step.stored.length + (step.files.count ? " of " + step.files.count : "") + " added. " : ""}Kept under {categoryLabel(step.files.category)}, for founders only.</small>}</span>
    {step.files ? <AddFiles todo={todo} step={step} main={at === now} send={send} />
      : step.link && !step.done ? step.link.startsWith("/") ? <Link className={work.btn} data-primary={at === now || undefined} href={step.link} prefetch={false}>{step.button ?? "Open"}</Link>
        : <a className={work.btn} data-primary={at === now || undefined} href={step.link} target="_blank" rel="noreferrer noopener">{step.button ?? "Open"}</a> : null}
  </li>)}</ol>;
}

/** Files go straight to HQ's private storage, one after the other. What arrived counts even when a later one fails. */
function AddFiles({ todo, step, main, send }: { todo: TodoView; step: TodoStep; main: boolean; send: Send }) {
  const [busy, setBusy] = useState<string | null>(null), [problem, setProblem] = useState<string | null>(null);
  async function add(files: File[]) {
    if (!files.length || !step.files) return;
    setProblem(null);
    const stored: string[] = [], failed: string[] = [];
    for (const [at, file] of files.entries()) {
      const which = files.length > 1 ? at + 1 + " of " + files.length + " · " : "", guess = titleFromName(file.name);
      if (!file.size || fileTooBig(file.size)) { failed.push(file.name + (file.size ? " is over 50 MB" : " is empty")); continue; }
      const result = await uploadFile(file, { category: step.files.category, title: !guess || fieldProblem(guess) ? categoryLabel(step.files.category) : guess, note: null, component: null }, words => setBusy(which + words));
      if (result.ok) stored.push(result.id); else failed.push(file.name + ": " + result.problem);
    }
    if (stored.length) { setBusy("Saving…"); await send({ action: "todo_work", id: todo.id, do: "files", step: step.id, files: stored }); }
    setBusy(null);
    setProblem(failed.length ? "Not added. " + failed.slice(0, 3).join(". ") + (failed.length > 3 ? ". And " + (failed.length - 3) + " more" : "") : null);
  }
  return <>
    <label className={`${work.btn} ${styles.upload}`} data-primary={main || undefined} aria-disabled={Boolean(busy)}>{busy ?? "Add files"}
      <input type="file" multiple disabled={Boolean(busy)} aria-label={"Add files: " + step.text} onChange={event => { const files = [...event.target.files ?? []].slice(0, howLimits.files); event.target.value = ""; void add(files); }} /></label>
    {problem && <p className={styles.problem} role="alert" style={{ gridColumn: "2 / -1" }}>{problem}</p>}
  </>;
}

function Answer({ todo, busy, press }: { todo: TodoView; busy: boolean; press: (what: string, more?: Record<string, unknown>) => Promise<boolean> }) {
  const [text, setText] = useState(""), [keep, setKeep] = useState(false);
  const problem = todoProblem(text), from = asker(todo);
  return <form style={{ display: "grid", gap: 12 }} onSubmit={event => { event.preventDefault(); if (text.trim() && !problem) void press("answer", { answer: text, decision: keep }); }}>
    <textarea aria-label={"Your answer to: " + todo.text} placeholder="Your answer" value={text} maxLength={howLimits.answer} autoFocus onChange={event => setText(event.target.value)} aria-invalid={Boolean(problem)} />
    {problem && <p className={styles.problem} role="alert">{problem}</p>}
    <div className={styles.row}>
      <button type="submit" className={work.btn} data-primary disabled={busy || !text.trim() || Boolean(problem)}>{from ? "Send answer" : "Save answer"}</button>
      {from && <button type="button" className={styles.plain} disabled={busy} onClick={() => void press("answer", { answer: "I don’t know." })}>I don’t know</button>}
      <label className={styles.keep} data-end><input type="checkbox" checked={keep} onChange={event => setKeep(event.target.checked)} />Keep as a decision</label>
    </div>
  </form>;
}

function Choice({ busy, press }: { busy: boolean; press: (what: string, more?: Record<string, unknown>) => Promise<boolean> }) {
  const [why, setWhy] = useState("");
  const problem = todoProblem(why), say = (yes: boolean) => void press("answer", { yes, why });
  return <>
    <input aria-label="Why, if you want to say" placeholder="Why? (optional)" value={why} maxLength={400} onChange={event => setWhy(event.target.value)} aria-invalid={Boolean(problem)} />
    {problem && <p className={styles.problem} role="alert">{problem}</p>}
    <div className={styles.row}>
      <button type="button" className={work.btn} data-primary disabled={busy || Boolean(problem)} onClick={() => say(true)}>Yes</button>
      <button type="button" className={work.btn} disabled={busy || Boolean(problem)} onClick={() => say(false)}>Not yet</button>
      <p data-quiet>Yes is kept as a decision. It does nothing by itself.</p>
    </div>
  </>;
}

function Stuck({ other, busy, cancel, ask }: { other: string; busy: boolean; cancel: () => void; ask: (question: string) => Promise<void> }) {
  const [text, setText] = useState("");
  const problem = todoProblem(text);
  return <form style={{ display: "grid", gap: 12 }} onSubmit={event => { event.preventDefault(); if (text.trim() && !problem) void ask(text); }}>
    <textarea aria-label={"Your question to " + personName(other)} placeholder={"What do you need to know from " + personName(other) + "?"} value={text} maxLength={200} autoFocus onChange={event => setText(event.target.value)} aria-invalid={Boolean(problem)} />
    {problem && <p className={styles.problem} role="alert">{problem}</p>}
    <div className={styles.row}><button type="submit" className={work.btn} data-primary disabled={busy || !text.trim() || Boolean(problem)}>Ask {personName(other)}</button>
      <button type="button" className={styles.plain} onClick={cancel}>Cancel</button><p data-quiet>It goes on {personName(other)}’s list. The answer comes back here.</p></div>
  </form>;
}

type Draft = { key: number; id?: string; text: string; does: "nothing" | "link" | "files"; link: string; button: string; category: FileCategory; count: string };
let made = 0;
const draft = (step?: TodoStep): Draft => ({ key: ++made, id: step?.id, text: step?.text ?? "", does: step?.files ? "files" : step?.link ? "link" : "nothing", link: step?.link ?? "", button: step?.button ?? "",
  category: step?.files?.category ?? "other", count: step?.files?.count ? String(step.files.count) : "" });
/** Writes the steps, or changes them. A step that stays keeps its files and its tick. */
function StepsEditor({ steps, busy, cancel, save }: { steps: TodoStep[]; busy: boolean; cancel: () => void; save: (steps: unknown[]) => Promise<void> }) {
  const [rows, setRows] = useState<Draft[]>(() => steps.length ? steps.map(draft) : [draft()]);
  const set = (key: number, change: Partial<Draft>) => setRows(all => all.map(row => row.key === key ? { ...row, ...change } : row));
  const add = () => setRows(all => all.length < howLimits.steps ? [...all, draft()] : all);
  const used = rows.filter(row => row.text.trim());
  const problem = used.some(row => todoProblem(row.text)) ? todoSecretMessage : used.map(row => row.does === "link" ? linkProblem(row.link.trim() || "x") : null).find(Boolean) ?? null;
  return <form style={{ display: "grid", gap: 14 }} onSubmit={event => { event.preventDefault(); if (!used.length || problem) return;
    void save(used.map(row => ({ ...(row.id && { id: row.id }), text: row.text, ...(row.does === "link" && { link: row.link.trim(), button: row.button || null }), ...(row.does === "files" && { files: { category: row.category, count: Number(row.count) > 0 ? Math.min(howLimits.count, Math.floor(Number(row.count))) : null } }) }))); }}>
    <ol className={styles.editSteps}>{rows.map((row, at) => <li key={row.key}>
      <div><input aria-label={"Step " + (at + 1)} placeholder={"Step " + (at + 1)} value={row.text} maxLength={howLimits.text} autoFocus={at === rows.length - 1 && !row.text} onChange={event => set(row.key, { text: event.target.value })} />
        <button type="button" className={styles.drop} aria-label={"Remove step " + (at + 1)} onClick={() => setRows(all => all.length > 1 ? all.filter(item => item.key !== row.key) : [draft()])}><Glyph name="x" /></button></div>
      <div data-more data-files={row.does === "files" || undefined}>
        <select aria-label={"What step " + (at + 1) + " has"} value={row.does} onChange={event => set(row.key, { does: event.target.value as Draft["does"] })}><option value="nothing">Only words</option><option value="link">A link</option><option value="files">Files to add</option></select>
        {row.does === "link" ? <input aria-label={"Link of step " + (at + 1)} placeholder="https://" inputMode="url" value={row.link} maxLength={howLimits.link} onChange={event => set(row.key, { link: event.target.value, button: event.target.value === row.link ? row.button : "" })} /> : null}
        {row.does === "files" ? <><select aria-label={"Kind of file in step " + (at + 1)} value={row.category} onChange={event => set(row.key, { category: event.target.value as FileCategory })}>{fileCategories.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select>
          <input aria-label={"How many files in step " + (at + 1)} placeholder="How many" inputMode="numeric" value={row.count} maxLength={3} onChange={event => set(row.key, { count: event.target.value.replace(/\D/g, "") })} /></> : null}
      </div>
    </li>)}</ol>
    {problem && <p className={styles.problem} role="alert">{problem}</p>}
    <div className={styles.row}><button type="submit" className={work.btn} data-primary disabled={busy || !used.length || Boolean(problem)}>Save the steps</button>
      {rows.length < howLimits.steps && <button type="button" className={work.btn} onClick={add}>Add a step</button>}<button type="button" className={styles.plain} onClick={cancel}>Cancel</button></div>
  </form>;
}

/** Answers the signed-in founder asked for, until they say they have read them. */
export function Answers({ view, send }: { view: TodosView; send: Send }) {
  const rows = answersFor(view.viewer.label, view.todos);
  return rows.length ? <section className={styles.answers} aria-label="Answers for you">{rows.map(todo => <Got key={todo.id} todo={todo} send={send} />)}</section> : null;
}
function Got({ todo, send }: { todo: TodoView; send: Send }) {
  const { busy, press } = usePress(todo, send);
  return <div className={styles.how}><Said todo={todo} /><div className={styles.row}>
    <button type="button" className={work.btn} data-primary disabled={Boolean(busy)} onClick={() => void press("seen")}>Got it</button>
    <button type="button" className={work.btn} disabled={Boolean(busy)} onClick={() => void press("again")}>Ask again</button></div></div>;
}

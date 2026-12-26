"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { atlas } from "@/lib/living-map/atlas";
import { sourceNames, type FoundChat, type ImportReport } from "@/lib/living-map/hq-research-import";
import { byTopic, entryLine, filterEntries, readResearchView, researchLimits, researchMessage, type Disagreement, type RecapFields, type ResearchEntry, type ResearchView } from "@/lib/living-map/hq-research-view";
import { chatName } from "@/lib/living-map/hq-chat-view";
import type { Queue } from "./hq-work";
import { Glyph } from "./journey-icon";
import type { MapSnapshot } from "./map-model";
import { QuestionPage, Questions, useQuestions } from "./research-questions";
import type { FromWorker, ToWorker } from "./research-import.worker";
import base from "./overview.module.css";
import work from "./hq-work.module.css";
import styles from "./research.module.css";

const endpoint = "/api/internal/hq-worker/research";
type Answer = { ok: true; value: Record<string, unknown> } | { ok: false; message: string };
async function send(body: Record<string, unknown>, signal?: AbortSignal): Promise<Answer> {
  try {
    const response = await fetch(endpoint, { method: "POST", cache: "no-store", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal });
    const value = await response.json().catch(() => ({})) as Record<string, unknown>;
    return response.ok ? { ok: true, value } : { ok: false, message: researchMessage(value.error) };
  } catch { return { ok: false, message: researchMessage(null) }; }
}
const day = (value: string | null) => value ? new Date(value + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "No date";
const blank = (title: string): RecapFields => ({ title: title.slice(0, researchLimits.title), topic: null, component: null, summary: "", decisions: [], ideas: [], questions: [] });
const plural = (n: number, one: string) => n + " " + one + (n === 1 ? "" : "s");
type Item = { id: string; name: string };

/** Research (Figma page 13, frames 100–102): what the founders' chats settled, by topic, and adding more from an export. */
export function Research({ snapshot, queue }: { snapshot: MapSnapshot; queue: Queue }) {
  const founder = Boolean(snapshot.notesAllowed && snapshot.author);
  const [view, setView] = useState<ResearchView | null>(null);
  const [failed, setFailed] = useState(false);
  const [again, setAgain] = useState(0);
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  // What the founders asked HQ itself: its own read, so Research still shows when it fails.
  const questions = useQuestions(founder);
  const [asked, setAsked] = useState<string | null>(null);
  const question = questions.view?.questions.find(item => item.id === asked);
  const items = useMemo<Item[]>(() => snapshot.registry.components.map(item => ({ id: item.id, name: atlas[item.id]?.name ?? item.name })).sort((a, b) => a.name.localeCompare(b.name)), [snapshot.registry]);
  useEffect(() => {
    if (!founder) return;
    const controller = new AbortController();
    fetch(endpoint, { cache: "no-store", signal: controller.signal }).then(async response => {
      const next = response.ok ? readResearchView(await response.json()) : null;
      if (!next) throw new Error();
      setView(next); setFailed(false);
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [founder, again]);
  const reload = useCallback(() => setAgain(value => value + 1), []);
  const topics = useMemo(() => [...new Set((view?.entries ?? []).flatMap(entry => entry.topic ?? []))], [view]);
  const entry = view?.entries.find(item => item.id === open);
  const page = (children: React.ReactNode) => <div className={`${base.surface} ${work.hq} ${styles.page}`}><div className={base.body}>{children}</div></div>;

  if (!founder) return page(<p role="status">Sign in as a founder to see Research.</p>);
  if (!view) return page(<p role="status">{failed ? "Research couldn’t be loaded. Try again in a moment." : "Loading Research…"}</p>);
  if (adding) return page(<AddChats items={items} topics={topics} view={view} close={() => { setAdding(false); reload(); }} />);
  if (entry) return page(<Entry key={entry.id + entry.version} entry={entry} items={items} topics={topics} close={() => setOpen(null)} changed={() => { setOpen(null); reload(); }} />);
  if (question) return page(<QuestionPage key={question.id} question={question} snapshot={snapshot} model={Boolean(questions.view?.model)} close={() => setAsked(null)} keep={questions.keep} queue={queue}
    removed={() => { setAsked(null); questions.reload(); }} />);
  return page(<List view={view} items={items} open={setOpen} add={() => setAdding(true)} top={(chats, count) => <Questions view={questions.view} open={setAsked} keep={questions.keep} recaps={view.entries} openRecap={setOpen} chats={chats} chatCount={count} />} />);
}

function List({ view, items, open, add, top }: { view: ResearchView; items: Item[]; open: (id: string) => void; add: () => void;
  /** The questions and the tabs. Every chat is its "All chats" tab, so a chat is listed in one place at a time. */
  top: (chats: React.ReactNode, count: number) => React.ReactNode }) {
  const [query, setQuery] = useState(""), [app, setApp] = useState(""), [item, setItem] = useState("");
  const { entries } = view, shown = filterEntries(entries, { query, app, item });
  const apps = [...new Set(entries.map(entry => entry.app))].sort(), used = items.filter(row => entries.some(entry => entry.component === row.id));
  const nameOf = (id: string) => items.find(row => row.id === id)?.name ?? id;
  return <>
    <header className={work.head}><div><h1>Research</h1><p>Ask HQ what an idea would touch, and keep what your Claude and ChatGPT chats settled.</p></div>
      <button type="button" className={work.btn} data-primary disabled={view.state !== "ready"} onClick={add}><Glyph name="plus" />Add chats</button></header>
    {top(<>
    {view.state !== "ready" && <div className={work.calm} role="status"><strong>{view.state === "unstored" ? "Adding chats isn’t set up yet." : "HQ can’t reach its database right now."}</strong>
      <p>{view.state === "unstored" ? "HQ’s database is missing the Research tables (migration 014). What connected chats saved is shown below." : "Try again in a moment. Nothing was changed."}</p></div>}
    {entries.length > 0 && <>
      <label className={styles.search}><Glyph name="search" /><input type="search" aria-label="Search research" placeholder="Search titles, decisions, ideas and questions" value={query} onChange={event => setQuery(event.target.value)} /></label>
      <div className={styles.filters}>
        {[["", "All", entries.length] as const, ...apps.map(name => [name, name, entries.filter(entry => entry.app === name).length] as const), ["shared", "Shared", entries.filter(entry => entry.shared).length] as const].map(([value, label, count]) =>
          <button key={value} type="button" aria-pressed={app === value} onClick={() => setApp(value)}>{label} <span>{count}</span></button>)}
        {used.length > 0 && <select className={work.select} aria-label="Map item" value={item} onChange={event => setItem(event.target.value)}>
          <option value="">Any map item</option>{used.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</select>}
      </div>
    </>}
    {view.state === "ready" && entries.length > 1 && <Compare view={view} open={open} />}
    {!entries.length && view.state === "ready" && <div className={work.calm}><strong>Nothing here yet.</strong>
      <p>Add chats from a Claude or ChatGPT export, or say “save this chat to HQ” in a connected chat.</p></div>}
    {entries.length > 0 && !shown.length && <p role="status" className={styles.none}>Nothing matches.</p>}
    {byTopic(shown).map(group => <section key={group.topic} className={base.section}>
      <h2>{group.topic}<small>{plural(group.entries.length, "chat")}</small></h2>
      <ul>{group.entries.map(entry => <li key={entry.id} className={styles.entry}><button type="button" onClick={() => open(entry.id)}>
        <Glyph name="message-circle" />
        <span><strong>{entry.title}</strong><small>{entryLine(entry)}</small></span>
        <span className={styles.meta}><small>{entry.app} · {day(entry.date)}{entry.component ? " · " + nameOf(entry.component) : ""}</small>
          <em className={work.tag} data-tone={entry.shared ? "accent" : "neutral"}>{entry.mine ? entry.shared ? "Shared" : "Only you" : "From " + chatName(entry.label)}</em></span>
      </button></li>)}</ul>
    </section>)}
    </>, entries.length)}
  </>;
}

/** On demand only. What comes back is a suggestion on this screen: HQ does not keep it. */
function Compare({ view, open }: { view: ResearchView; open: (id: string) => void }) {
  const [state, setState] = useState<{ busy: boolean; problem?: string; found?: { items: Disagreement[]; compared: number; left: number } }>({ busy: false });
  return <section className={styles.compare} aria-label="Disagreements">
    <div><strong>Do two chats disagree?</strong>
      <button type="button" className={work.btn} disabled={state.busy || !view.model} onClick={async () => {
        setState({ busy: true });
        const answer = await send({ action: "compare" });
        setState(answer.ok ? { busy: false, found: answer.value as never } : { busy: false, problem: answer.message });
      }}><Glyph name="search-check" />{state.busy ? "Comparing…" : "Check for disagreements"}</button></div>
    <p>{view.model ? "An outside AI model reads the recaps you can see, private ones included. It only suggests. HQ doesn’t keep the answer, and only you see it." : "This needs HQ’s outside AI model, which isn’t set up."}</p>
    {state.problem && <p role="alert" className={styles.warn}>{state.problem}</p>}
    {state.found && <div role="status">
      {!state.found.items.length && <p>No disagreement found in {plural(state.found.compared, "recap")}. That doesn’t prove there is none.</p>}
      <ul>{state.found.items.map((item, index) => <li key={index}><Glyph name="triangle-alert" /><div><strong>{item.topic}</strong> <em className={work.tag} data-tone="warn">Suggestion</em>
        {[item.a, item.b].map(side => <p key={side.id}>“{side.says}” · <button type="button" className={work.link} onClick={() => open(side.id)}>{side.title}</button></p>)}
        {item.private && <small>Uses a recap only you can read. Think before you pass it on.</small>}</div></li>)}</ul>
      {state.found.left > 0 && <p>Only the newest {state.found.compared} were compared.</p>}
    </div>}
  </section>;
}

/** The words of a recap, edited in place. One line in a box is one decision, idea or question. */
function RecapForm({ value, shared, items, topics, busy, problem, saveLabel, save, other, removed }: { value: RecapFields; shared: boolean; items: Item[]; topics: string[]; busy: boolean; problem: string | null; saveLabel: string;
  save: (recap: RecapFields, shared: boolean) => void; other: { label: string; run: () => void }; removed?: number }) {
  const [form, setForm] = useState({ title: value.title, topic: value.topic ?? "", component: value.component ?? "", summary: value.summary, decisions: value.decisions.join("\n"), ideas: value.ideas.join("\n"), questions: value.questions.join("\n") });
  const [share, setShare] = useState(shared);
  const set = (name: keyof typeof form) => (event: { target: { value: string } }) => setForm(previous => ({ ...previous, [name]: event.target.value }));
  const rows = (text: string) => text.split("\n").map(row => row.trim()).filter(Boolean);
  const long = (["decisions", "ideas", "questions"] as const).some(name => rows(form[name]).length > researchLimits.rows || rows(form[name]).some(row => row.length > researchLimits.row));
  const area = (name: "summary" | "decisions" | "ideas" | "questions", label: string, lines: number) => <label className={styles.field}><small>{label}</small>
    <textarea className={work.field} rows={lines} value={form[name]} required={name === "summary"} maxLength={name === "summary" ? researchLimits.summary : 2200} onChange={set(name)} /></label>;
  return <form className={styles.form} onSubmit={(event: FormEvent) => { event.preventDefault(); save({ title: form.title, topic: form.topic.trim() || null, component: form.component || null, summary: form.summary, decisions: rows(form.decisions), ideas: rows(form.ideas), questions: rows(form.questions) }, share); }}>
    {Boolean(removed) && <p className={styles.warn}>{plural(removed!, "line")} that looked like a password, key or private path {removed === 1 ? "was" : "were"} taken out before the model read this chat.</p>}
    <label className={styles.field}><small>Title</small><input className={work.field} value={form.title} required maxLength={researchLimits.title} onChange={set("title")} /></label>
    <div className={styles.two}>
      <label className={styles.field}><small>Topic</small><input className={work.field} value={form.topic} maxLength={researchLimits.topic} list="research-topics" onChange={set("topic")} /></label>
      <label className={styles.field}><small>Map item</small><select className={work.field} value={form.component} onChange={set("component")}><option value="">None</option>{items.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
    </div>
    <datalist id="research-topics">{topics.map(topic => <option key={topic} value={topic} />)}</datalist>
    {area("summary", "Short summary", 3)}{area("decisions", "Decisions, one a line", 3)}{area("ideas", "Ideas, one a line", 2)}{area("questions", "Open questions, one a line", 2)}
    <label className={styles.share}><input type="checkbox" checked={share} onChange={event => setShare(event.target.checked)} /><span><strong>Share with the other founder</strong><small>{share ? "Both of you, and your connected chats, can read it." : "Only you and your connected chats can read it."}</small></span></label>
    {long && <p className={styles.warn}>At most {researchLimits.rows} lines in each box, each up to {researchLimits.row} characters.</p>}
    {problem && <p role="alert" className={styles.warn}>{problem}</p>}
    <div className={styles.actions}><button type="submit" className={work.btn} data-primary disabled={busy || long}><Glyph name="check" />{busy ? "Saving…" : saveLabel}</button>
      <button type="button" className={work.btn} disabled={busy} onClick={other.run}>{other.label}</button></div>
  </form>;
}

function Entry({ entry, items, topics, close, changed }: { entry: ResearchEntry; items: Item[]; topics: string[]; close: () => void; changed: () => void }) {
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null);
  const run = async (body: Record<string, unknown>) => {
    setBusy(true);
    const answer = await send(body);
    setBusy(false);
    if (answer.ok) changed(); else setProblem(answer.message);
  };
  const list = (name: string, rows: string[]) => rows.length > 0 && <><h2>{name}</h2><ul className={styles.lines}>{rows.map((row, index) => <li key={index}>{row}</li>)}</ul></>;
  return <>
    <button type="button" className={work.link} onClick={close}>‹ Research</button>
    <header className={work.head}><div><h1>{entry.title}</h1><p>{entry.app} · {day(entry.date)} · {entry.mine ? "saved by you" : "shared by " + chatName(entry.label)}</p></div>
      {entry.mine && <button type="button" className={work.btn} data-danger disabled={busy} onClick={() => { if (window.confirm("Delete this recap? Its words are erased from HQ. The chat itself stays in its app.")) void run({ action: "delete", id: entry.id, kind: entry.kind }); }}><Glyph name="trash-2" />Delete</button>}</header>
    <p className={styles.notice}>A recap written from a chat. It can be wrong or out of date.</p>
    {entry.mine && entry.kind === "import" ? <RecapForm value={entry} shared={entry.shared} items={items} topics={topics} busy={busy} problem={problem} saveLabel="Save" other={{ label: "Close", run: close }}
      save={(recap, shared) => void run({ action: "edit", id: entry.id, version: entry.version, recap, shared })} />
      : <div className={styles.read}>
        {(entry.topic || entry.component) && <p>{[entry.topic, entry.component && (items.find(item => item.id === entry.component)?.name ?? entry.component)].filter(Boolean).join(" · ")}</p>}
        <p className={styles.words}>{entry.summary}</p>{list("Decisions", entry.decisions)}{list("Ideas", entry.ideas)}{list("Open questions", entry.questions)}
        {entry.kind === "chat" && entry.mine && <p>A connected chat saved this. To change or share it, ask that chat to save it again.</p>}
        {problem && <p role="alert" className={styles.warn}>{problem}</p>}
      </div>}
  </>;
}

// ------------------------------------------------------------------ Adding chats from an export

type Draft = { chat: FoundChat; status: "waiting" | "writing" | "ready" | "failed" | "saving" | "saved" | "dropped"; recap: RecapFields; removed: number; problem: string | null; turn: number };
const most = 30;

function AddChats({ items, topics, view, close }: { items: Item[]; topics: string[]; view: ResearchView; close: () => void }) {
  const [step, setStep] = useState<"files" | "reading" | "choose" | "review">("files");
  const [read, setRead] = useState(0), [problem, setProblem] = useState<string | null>(null), [over, setOver] = useState(false);
  const [found, setFound] = useState<{ chats: FoundChat[]; report: ImportReport }>({ chats: [], report: { chats: 0, skipped: 0, notes: [] } });
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const worker = useRef<Worker | null>(null), stop = useRef<AbortController | null>(null);
  useEffect(() => () => { worker.current?.terminate(); stop.current?.abort(); }, []);
  const known = useMemo(() => new Map(view.entries.filter(entry => entry.mine && entry.ref && entry.source).map(entry => [entry.source + ":" + entry.ref, entry])), [view]);

  const start = (list: FileList | null) => {
    if (!list?.length) return;
    worker.current?.terminate();
    const next = new Worker(new URL("./research-import.worker.ts", import.meta.url));
    worker.current = next;
    setProblem(null); setRead(0); setStep("reading");
    const failed = (message: string) => { setProblem(message); setStep("files"); };
    next.onmessage = ({ data }: MessageEvent<FromWorker>) => {
      if (data.type === "progress") setRead(data.read);
      if (data.type === "failed") failed(data.message);
      if (data.type === "done") { if (!data.chats.length) failed(data.report.notes[0] ?? "No chats were found in these files."); else { setFound(data); setStep("choose"); } }
    };
    next.onerror = () => failed("The files couldn’t be read in this browser. Try Chrome, Edge, Firefox or Safari, up to date.");
    next.postMessage({ type: "add", files: [...list], items: items.map(item => item.name) } satisfies ToWorker);
  };
  const textOf = (key: string) => new Promise<{ text: string; removed: number }>(resolve => {
    const from = worker.current!;
    const heard = ({ data }: MessageEvent<FromWorker>) => { if (data.type === "text" && data.key === key) { from.removeEventListener("message", heard); resolve(data); } };
    from.addEventListener("message", heard);
    from.postMessage({ type: "text", key } satisfies ToWorker);
  });
  const change = (key: string, next: Partial<Draft>) => setDrafts(list => list.map(draft => draft.chat.key === key ? { ...draft, ...next, turn: draft.turn + (next.recap ? 1 : 0) } : draft));
  /** One chat's text goes to HQ, and its draft comes back, before the next one goes. */
  const write = async (chats: FoundChat[]) => {
    stop.current = new AbortController();
    const { signal } = stop.current;
    for (const chat of chats) {
      change(chat.key, { status: "writing", problem: null });
      const { text, removed } = await textOf(chat.key);
      if (signal.aborted) return;
      const answer = text ? await send({ action: "draft", source: chat.source, title: chat.title, text }, signal) : { ok: false as const, message: "This chat has no text left after screening." };
      if (signal.aborted) return;
      change(chat.key, answer.ok ? { status: "ready", recap: answer.value.recap as RecapFields, removed } : { status: "failed", problem: answer.message, removed });
    }
  };
  const review = (byHand: boolean) => {
    const chats = found.chats.filter(chat => chosen.has(chat.key));
    setDrafts(chats.map(chat => ({ chat, status: byHand ? "ready" : "waiting", recap: blank(chat.title), removed: 0, problem: null, turn: 0 })));
    setStep("review");
    if (!byHand) void write(chats);
  };
  const save = async (draft: Draft, recap: RecapFields, shared: boolean) => {
    change(draft.chat.key, { status: "saving", problem: null });
    const { source, ref, date, key } = draft.chat, answer = await send({ action: "save", source, ref, date, recap, shared });
    change(key, answer.ok ? { status: "saved" } : { status: "ready", problem: answer.message });
  };
  const open = drafts.filter(draft => !["saved", "dropped"].includes(draft.status)).length;
  const leave = () => { if (step !== "review" || !open || window.confirm("Leave? " + plural(open, "recap") + " not saved yet will be lost.")) close(); };

  return <>
    <button type="button" className={work.link} onClick={leave}>‹ Research</button>
    <header className={work.head}><div><h1>Add chats</h1><p>{step === "review" ? "Step 3 of 3 · Read each recap, change it, then save or drop it." : step === "choose" ? "Step 2 of 3 · Choose which chats HQ may read." : "Step 1 of 3 · Choose your export."}</p></div></header>
    {step === "files" && <>
      <p className={styles.notice}><Glyph name="lock" /><span>The file is read here, in your browser. It is never uploaded.</span></p>
      <label className={styles.drop} data-over={over} onDragOver={event => { event.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={event => { event.preventDefault(); setOver(false); start(event.dataTransfer.files); }}>
        <strong>Choose files</strong><small>or drop them here: ZIP, conversations.json, or Claude Code .jsonl. You can choose several.</small>
        <input type="file" multiple accept=".zip,.json,.jsonl,application/zip,application/json" onChange={event => start(event.target.files)} /></label>
      {problem && <p role="alert" className={styles.warn}>{problem}</p>}
      <div className={styles.how}><h2>Where to get the file</h2>
        <p><strong>Claude.</strong> On the web or desktop app: Settings → Privacy → Export data. The link in the e-mail works for a day, perhaps only once.</p>
        <p><strong>ChatGPT.</strong> Settings → Data controls → Export data, if your plan offers it.</p>
        <p><strong>Claude Code.</strong> The .jsonl files in the hidden folder .claude/projects in your home folder.</p></div>
    </>}
    {step === "reading" && <div className={work.calm} role="status"><strong>Reading your export here…</strong><p>{Math.round(read / 1_000_000)} MB read. Nothing is being sent.</p>
      <button type="button" className={work.btn} onClick={() => { worker.current?.terminate(); setStep("files"); }}>Stop</button></div>}
    {step === "choose" && <Choose found={found} chosen={chosen} setChosen={setChosen} known={known} model={view.model} next={review} />}
    {step === "review" && <>
      {open === 0 && <div className={work.calm} role="status"><strong>Done.</strong><p>{plural(drafts.filter(draft => draft.status === "saved").length, "recap")} saved.</p><button type="button" className={work.btn} data-primary onClick={close}>Back to Research</button></div>}
      {drafts.map(draft => { const { chat } = draft, earlier = known.get(chat.key); return <section key={chat.key} className={styles.draft} data-status={draft.status}>
        <h2>{chat.title}</h2><small>{sourceNames[chat.source]} · {day(chat.date)}{earlier ? " · replaces the recap you saved before" : ""}</small>
        {draft.status === "waiting" && <p>Waiting. Not sent yet.</p>}{draft.status === "writing" && <p role="status">The model is reading this chat…</p>}
        {draft.status === "saved" && <p role="status">Saved.</p>}{draft.status === "dropped" && <p>Dropped. Nothing was saved.</p>}
        {draft.status === "failed" && <><p role="alert" className={styles.warn}>{draft.problem}</p><div className={styles.actions}>
          <button type="button" className={work.btn} disabled={drafts.some(item => item.status === "writing")} onClick={() => void write([chat])}>Try again</button>
          <button type="button" className={work.btn} onClick={() => change(chat.key, { status: "ready", problem: null, recap: blank(chat.title) })}>Write it myself</button>
          <button type="button" className={work.btn} onClick={() => change(chat.key, { status: "dropped" })}>Drop</button></div></>}
        {(draft.status === "ready" || draft.status === "saving") && <RecapForm key={draft.turn} value={draft.recap} shared={earlier?.shared ?? false} items={items} topics={topics} busy={draft.status === "saving"} problem={draft.problem} removed={draft.removed}
          saveLabel="Save this recap" save={(recap, shared) => void save(draft, recap, shared)} other={{ label: "Drop", run: () => change(chat.key, { status: "dropped" }) }} />}
      </section>; })}
    </>}
  </>;
}

function Choose({ found, chosen, setChosen, known, model, next }: { found: { chats: FoundChat[]; report: ImportReport }; chosen: ReadonlySet<string>; setChosen: (next: ReadonlySet<string>) => void;
  known: Map<string, ResearchEntry>; model: boolean; next: (byHand: boolean) => void }) {
  const related = found.chats.filter(chat => chat.related).length;
  const [filter, setFilter] = useState<"related" | "all" | "chosen">(related ? "related" : "all"), [query, setQuery] = useState(""), [shown, setShown] = useState(50);
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const list = found.chats.filter(chat => (terms.length ? true : filter === "all" || (filter === "chosen" ? chosen.has(chat.key) : chat.related)) && terms.every(term => chat.title.toLowerCase().includes(term)));
  const tick = (key: string) => { const copy = new Set(chosen); if (!copy.delete(key) && copy.size < most) copy.add(key); setChosen(copy); };
  const them = chosen.size === 1 ? "this chat" : "these " + chosen.size + " chats";
  return <>
    <p className={styles.notice}><Glyph name="lock" /><span>Your export stays on this computer. Nothing has been sent. HQ found {related} of {plural(found.chats.length, "chat")} that look related to Threadflo.</span></p>
    {found.report.notes.length > 0 && <ul className={styles.notes}>{found.report.notes.map((note, index) => <li key={index}>{note}</li>)}</ul>}
    {found.report.skipped > 0 && <p className={styles.small}>{plural(found.report.skipped, "chat")} had no words or couldn’t be read.</p>}
    <label className={styles.search}><Glyph name="search" /><input type="search" aria-label="Search all titles" placeholder={"Search all " + found.chats.length + " titles"} value={query} onChange={event => { setQuery(event.target.value); setShown(50); }} /></label>
    <div className={styles.filters}>{([["related", "Looks related", related], ["all", "All", found.chats.length], ["chosen", "Chosen", chosen.size]] as const).map(([value, label, count]) =>
      <button key={value} type="button" aria-pressed={!terms.length && filter === value} onClick={() => { setFilter(value); setQuery(""); setShown(50); }}>{label} <span>{count}</span></button>)}</div>
    <ul className={styles.chats}>{list.slice(0, shown).map(chat => <li key={chat.key}><label>
      <input type="checkbox" checked={chosen.has(chat.key)} disabled={!chosen.has(chat.key) && chosen.size >= most} onChange={() => tick(chat.key)} />
      <span><strong>{chat.title}</strong><small>{sourceNames[chat.source]} · {day(chat.date)} · {plural(chat.messages, "message")}{known.has(chat.key) ? " · already in Research" : ""}</small></span>
      <small>{chat.matched.length ? "Matched " + chat.matched.map(word => "“" + word + "”").join(", ") : "No Threadflo word found"}</small>
    </label></li>)}</ul>
    {!list.length && <p role="status" className={styles.none}>Nothing matches.</p>}
    {list.length > shown && <button type="button" className={work.btn} onClick={() => setShown(value => value + 100)}>Show more</button>}
    <section className={styles.sending}>
      <strong>What happens when you press the button</strong>
      <p>{model ? "The text of the chats you ticked goes to HQ, one at a time, and an outside AI model reads it to write a recap. Lines that look like passwords or keys, e-mail addresses and phone numbers are taken out first. Names and other private details are not, so tick only what may be read. HQ keeps only the recap you approve, never the chat."
        : "HQ’s outside AI model isn’t set up, so no chat is sent. You can write the recaps yourself; HQ keeps only what you write."}</p>
      <div className={styles.actions}>
        {model && <button type="button" className={work.btn} data-primary disabled={!chosen.size} onClick={() => next(false)}><Glyph name="arrow-right" />{chosen.size ? "Send " + them + " and write " + (chosen.size === 1 ? "a recap" : "recaps") : "Tick a chat first"}</button>}
        <button type="button" className={work.btn} disabled={!chosen.size} onClick={() => next(true)}><Glyph name="pencil" />I’ll write them myself</button></div>
      {chosen.size >= most && <small>At most {most} chats at a time.</small>}
    </section>
  </>;
}

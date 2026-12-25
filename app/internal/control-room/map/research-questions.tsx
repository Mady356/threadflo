"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { mapHref } from "@/lib/living-map/component-workspace";
import { activeQuestions, drawing, drawingLine, questionLimits, questionMessage, readQuestionsView, statusLabel, statusTone, unsorted,
  type Question, type QuestionStatus, type QuestionsView } from "@/lib/living-map/hq-research-questions-view";
import type { ResearchEntry } from "@/lib/living-map/hq-research-view";
import { objectiveLimit } from "@/lib/living-map/hq-slack-notes-view";
import { JOURNEYS, journeyByComponent } from "@/lib/living-map/journeys";
import { personName } from "@/lib/living-map/hq-todos-view";
import { relativeTime } from "@/lib/living-map/hq-work";
import { StartJob } from "./hq-slack-notes";
import { Tag, type Queue } from "./hq-work";
import { Glyph } from "./journey-icon";
import { directories, directoryFor, directoryKeys, pathFor, type MapDirectory } from "./journey-model";
import type { MapSnapshot } from "./map-model";
import work from "./hq-work.module.css";
import styles from "./research-questions.module.css";

const endpoint = "/api/internal/hq-worker/research";
type Sent = { ok: true; question: Question | null; saved: number | null } | { ok: false; message: string };
async function send(body: Record<string, unknown>): Promise<Sent> {
  try {
    const response = await fetch(endpoint, { method: "POST", cache: "no-store", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const value = await response.json().catch(() => ({})) as { question?: Question | null; saved?: number; error?: string };
    return response.ok ? { ok: true, question: value.question ?? null, saved: typeof value.saved === "number" ? value.saved : null } : { ok: false, message: questionMessage(value.error) };
  } catch { return { ok: false, message: questionMessage(null) }; }
}

// A part is a map item. Its area is the part of the map it sits in; its group is the branch under that (Purchase, Sales…).
const journeyOf = (id: string) => journeyByComponent[id];
const areaOf = (id: string): MapDirectory => { const item = journeyOf(id); return item ? directoryFor(item.id) : "modules"; };
const groupOf = (id: string) => { const item = journeyOf(id), path = item ? pathFor(item.id) : []; return JOURNEYS[path[1] ?? path[0]]?.name ?? directories[areaOf(id)].name; };
const nameOf = (id: string) => journeyOf(id)?.name ?? id.split(":").pop() ?? id;
const iconOf = (id: string) => journeyOf(id)?.icon ?? "layers";

/** The founders' questions to HQ (docs/architecture/hq-research.md, "Questions"). One read, shared by the list and an open question. */
export function useQuestions(founder: boolean) {
  const [view, setView] = useState<QuestionsView | null>(null);
  const [again, setAgain] = useState(0);
  useEffect(() => {
    if (!founder) return;
    const controller = new AbortController();
    fetch(endpoint + "?questions=1", { cache: "no-store", signal: controller.signal }).then(async response => {
      const next = response.ok ? readQuestionsView(await response.json()) : null;
      if (!controller.signal.aborted) setView(next ?? { state: "unavailable", model: false, questions: [] });
    }).catch(() => { if (!controller.signal.aborted) setView({ state: "unavailable", model: false, questions: [] }); });
    return () => controller.abort();
  }, [founder, again]);
  const reload = useCallback(() => setAgain(value => value + 1), []);
  /** Puts a question the server just returned into the list without another read. */
  const keep = useCallback((question: Question) => setView(current => current && { ...current, questions: [question, ...current.questions.filter(item => item.id !== question.id)] }), []);
  return { view, reload, keep };
}

/** The ask box and the list of questions, on top of Research (Figma page 13, frame 114). */
// A chat's recap counts as active for two weeks after the chat.
const recent = (entry: ResearchEntry, now: number) => Boolean(entry.date) && now - Date.parse(entry.date + "T00:00:00Z") < 14 * 86_400_000;
type ListRow = { key: string; group: string; at: string; open: () => void; title: string; meta: string; parts: string[]; more: number; tag: [string, string] };

export function Questions({ view, open, keep, recaps, openRecap, chats: archive, chatCount }: { view: QuestionsView | null; open: (id: string) => void; keep: (question: Question) => void;
  recaps: ResearchEntry[]; openRecap: (id: string) => void;
  /** Every chat's recap, with its search and filters: the last tab. */
  chats: React.ReactNode; chatCount: number }) {
  const [now] = useState(() => Date.now());
  const [words, setWords] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [tab, setTab] = useState<"active" | "decided" | "parked" | "chats">("active");
  if (!view) return <><p role="status" className={styles.quiet}>Loading questions…</p>{archive}</>;
  const ask = (event: FormEvent) => {
    event.preventDefault();
    if (!words.trim() || busy) return;
    setBusy(true); setProblem(null);
    void send({ action: "ask", question: words }).then(answer => {
      setBusy(false);
      if (!answer.ok) return setProblem(answer.message);
      if (answer.question) { keep(answer.question); setWords(""); open(answer.question.id); }
    });
  };
  const all = view.questions, chats = recaps.filter(entry => recent(entry, now));
  const asRow = (item: Question): ListRow => ({ key: item.id, group: item.parts[0] ? groupOf(item.parts[0].id) : unsorted, at: item.updatedAt, open: () => open(item.id), title: item.title,
    meta: ["Asked in HQ", item.author && personName(item.author), relativeTime(item.updatedAt)].filter(Boolean).join(" · "), parts: item.parts.slice(0, 3).map(part => nameOf(part.id)), more: Math.max(0, item.parts.length - 3),
    tag: [statusLabel[item.status], statusTone[item.status]] });
  const chatRow = (entry: ResearchEntry): ListRow => ({ key: "chat:" + entry.id, group: entry.component ? groupOf(entry.component) : unsorted, at: entry.date ?? "", open: () => openRecap(entry.id), title: entry.title,
    meta: [entry.app, entry.label && personName(entry.label), entry.date && new Date(entry.date + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })].filter(Boolean).join(" · "),
    parts: entry.component ? [nameOf(entry.component)] : [], more: 0, tag: entry.component ? ["Chat recap", "neutral"] : ["Choose what it is about", "warn"] });
  const rows = { active: [...activeQuestions(all).map(asRow), ...chats.map(chatRow)], decided: all.filter(item => item.status === "decided").map(asRow), parked: all.filter(item => item.status === "parked").map(asRow) };
  const grouped = (list: ListRow[]) => { const groups = new Map<string, ListRow[]>(); for (const row of list) groups.set(row.group, [...(groups.get(row.group) ?? []), row]);
    return [...groups].sort((a, b) => Number(a[0] === unsorted) - Number(b[0] === unsorted)).map(([name, items]) => ({ name, items })); };
  const off = view.state === "unstored" ? questionMessage("questions_unstored") : view.state === "unavailable" ? "HQ can’t reach its database right now." : !view.model ? questionMessage("model_unavailable") : null;
  return <section className={styles.questions} aria-label="Questions">
    <form className={styles.ask} onSubmit={ask}>
      <Glyph name="message-circle" />
      <input aria-label="Ask anything about Threadflo" placeholder="Ask anything about Threadflo, such as: what happens if a return has no invoice?" maxLength={questionLimits.question}
        value={words} onChange={event => setWords(event.target.value)} disabled={busy || Boolean(off)} />
      <button type="submit" className={work.btn} data-primary disabled={busy || Boolean(off) || !words.trim()}>{busy ? "Drawing…" : "Draw it"}</button>
    </form>
    <p className={styles.hint} role={problem ? "alert" : undefined} data-bad={problem ? true : undefined}>
      {problem ?? off ?? (busy ? "HQ is reading the Map and each part’s readme. This takes up to half a minute." : "HQ draws which parts of the product it would touch, what might break, and how to fix it. Both founders see every question.")}</p>
    <div className={styles.tabs} role="tablist" aria-label="Research">{(["active", "decided", "parked", "chats"] as const).map(id =>
      <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{id === "active" ? "Active" : id === "decided" ? "Decided" : id === "parked" ? "Parked" : "All chats"} <span>{id === "chats" ? chatCount : rows[id].length}</span></button>)}</div>
    {tab === "chats" ? <div className={styles.archive}>{archive}</div> : <>
      {!rows[tab].length && <p className={styles.quiet}>{tab === "active" ? "Nothing active. Ask a question above. A chat shows here for two weeks after it is added." : "Nothing here."}</p>}
      {grouped(rows[tab]).map(group => <div key={group.name} className={styles.group}>
        <h3><Glyph name={group.name === unsorted ? "circle-help" : "layers"} />{group.name}<small>{group.items.length === 1 ? "1 item" : group.items.length + " items"}</small></h3>
        <ul>{group.items.map(item => <li key={item.key}><button type="button" onClick={item.open}>
          <span><strong>{item.title}</strong>
            <small>{item.meta}{item.parts.map(name => <i key={name}>{name}</i>)}{item.more > 0 && <i>+{item.more}</i>}</small></span>
          <Tag tone={item.tag[1]}>{item.tag[0]}</Tag><Glyph name="chevron-right" />
        </button></li>)}</ul>
      </div>)}
      {tab === "active" && chats.length > 0 && <p className={styles.hint}>A chat is sorted by the map item its recap names, and stays under Active for two weeks. Every chat is under All chats.</p>}
    </>}
  </section>;
}

function Meter({ score }: { score: number | null }) {
  return <span className={styles.meter}><span role="img" aria-label={score ? score + " of 5" : "Not rated"}>{[1, 2, 3, 4, 5].map(step => <i key={step} data-on={score !== null && step <= score || undefined} />)}</span>{score ? score + "/5" : "Not rated"}</span>;
}

/** The words a job starts with: the decision if there is one, else the question, then what it means for this item. The founder changes them before queueing. */
function jobWords(question: Question, part: string) {
  const fixes = question.breaks.filter(item => item.id === part).map(item => "Risk: " + item.breaks + " Fix: " + item.fix);
  const why = question.parts.find(item => item.id === part)?.why;
  return [(question.decision ? "Decided: " + question.decision : "From the question: " + question.question), "For " + nameOf(part) + ": " + (fixes.length ? fixes.join(" ") : why ?? "")].join("\n\n").slice(0, objectiveLimit);
}

/** One question (Figma page 13, frame 115): what it would touch, what might break, reasoning further, and the decision. */
export function QuestionPage({ question, snapshot, model, queue, close, keep, removed }: { question: Question; snapshot: MapSnapshot; model: boolean; queue: Queue; close: () => void; keep: (question: Question) => void; removed: () => void }) {
  const [saved, setSaved] = useState<number | null>(null);
  const [starting, setStarting] = useState<string | null>(null);
  const [busy, setBusy] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [asks, setAsks] = useState("");
  const [deciding, setDeciding] = useState(false);
  const [decision, setDecision] = useState(question.decision ?? "");
  const run = (what: string, body: Record<string, unknown>, done?: () => void) => {
    setBusy(what); setProblem(null);
    void send(body).then(answer => {
      setBusy("");
      if (!answer.ok) return setProblem(answer.message);
      if (answer.question) keep(answer.question); else removed();
      setSaved(answer.saved);
      done?.();
    });
  };
  const set = (status: QuestionStatus, extra: Record<string, unknown> = {}) => run(status, { action: "question", id: question.id, version: question.version, status, ...extra }, () => setDeciding(false));
  const picture = drawing(question.parts, part => areaOf(part), directoryKeys, 84);
  const score = (id: string) => snapshot.assessments?.[id]?.assessment.score ?? null;
  const X = { q: 232, pill: 300, pillEnd: 440, part: 512 };
  const curve = (x: number, y: number, u: number, v: number) => { const w = 0.5 * (u - x); return `M ${x} ${y} C ${x + w} ${y} ${u - w} ${v} ${u} ${v}`; };
  return <article className={styles.question}>
    <nav className={styles.crumbs} aria-label="Where you are"><button type="button" onClick={close}><Glyph name="arrow-left" />Research</button>{question.parts[0] && <><Glyph name="chevron-right" /><span>{groupOf(question.parts[0].id)}</span></>}</nav>
    <header className={styles.title}>
      <div><h1>{question.title}</h1>
        <p><Tag tone={statusTone[question.status]}>{statusLabel[question.status]}</Tag>Asked in HQ{question.author ? " by " + personName(question.author) : ""} · updated {relativeTime(question.updatedAt)}</p></div>
      <div className={styles.actions}>
        {question.status === "exploring" && <button type="button" className={work.btn} disabled={Boolean(busy)} onClick={() => set("ready")}>Ready to decide</button>}
        {question.status !== "parked" && question.status !== "decided" && <button type="button" className={work.btn} disabled={Boolean(busy)} onClick={() => set("parked")}>Park</button>}
        {(question.status === "parked" || question.status === "decided") && <button type="button" className={work.btn} disabled={Boolean(busy)} onClick={() => set("exploring")}>Open again</button>}
        {question.status !== "decided" && <button type="button" className={work.btn} data-primary onClick={() => setDeciding(true)}><Glyph name="check" />Mark decided</button>}
      </div>
    </header>
    {question.title !== question.question && <p className={styles.asked}>You asked: {question.question}</p>}
    {question.decision && <div className={styles.decided}><strong><Glyph name="circle-check" />Decided</strong><p>{question.decision}</p>
      <small>{saved !== null ? (saved === 1 ? "Saved as a decision on 1 item it touches." : "Saved as a decision on " + saved + " items it touches.") : question.parts.length ? "Kept as a decision on each item it touches." : "It touches no item on the Map, so it is kept here only."}</small></div>}
    {problem && <p role="alert" className={styles.problem}>{problem}</p>}

    <section aria-labelledby="q-touch">
      <div className={styles.head}><h2 id="q-touch">What it would touch</h2><small>{drawingLine(question.parts, picture.groups.length)}</small></div>
      {question.summary && <p className={styles.summary}>{question.summary}</p>}
      {question.parts.length > 0 && <div className={styles.canvas}><div className={styles.picture} style={{ height: picture.height }}>
        <svg aria-hidden="true" width={X.part} height={picture.height}>
          {picture.groups.map(group => <g key={group.area}>
            <path d={curve(X.q, picture.y, X.pill, group.y)} />
            {group.ys.map((y, index) => <path key={index} d={curve(X.pillEnd, group.y, X.part, y)} />)}
          </g>)}
        </svg>
        <div className={styles.root} style={{ top: picture.y }}><small>This question</small><strong>{question.title}</strong></div>
        {picture.groups.map(group => <div key={group.area} className={styles.area} style={{ top: group.y }}>{directories[group.area].name}</div>)}
        <ul className={styles.parts}>{picture.groups.map(group => group.parts.map((part, index) => <li key={part.id} style={{ top: group.ys[index] }} data-area={directories[group.area].name}>
          <Link href={mapHref(part.id) + "&explore=1"} prefetch={false} title={part.why}>
            <Glyph name={iconOf(part.id)} />
            <span><strong>{nameOf(part.id)}</strong><small>{part.why}</small><Meter score={score(part.id)} /></span>
            {part.risk && <Tag tone="warn">Could break</Tag>}<Glyph name="chevron-right" />
          </Link></li>))}</ul>
      </div></div>}
    </section>

    <section aria-labelledby="q-breaks">
      <div className={styles.head}><h2 id="q-breaks">What might break, and how to fix it</h2><Tag tone="neutral">Suggested by HQ</Tag></div>
      {!question.breaks.length && <p className={styles.quiet}>HQ found nothing that clearly breaks. Describe a scenario below to test it.</p>}
      <ul className={styles.breaks}>{question.breaks.map((item, index) => <li key={index}>
        <div><Tag tone="warn">{nameOf(item.id)}</Tag></div>
        <div><small>What breaks</small><p>{item.breaks}</p></div>
        <div><small>How to fix it</small><p>{item.fix}</p></div>
      </li>)}</ul>
    </section>

    <section className={styles.further} aria-labelledby="q-further">
      <h2 id="q-further">Reason further</h2>
      {question.turns.map((turn, index) => <div key={index} className={styles.turn}><small>{turn.by ? personName(turn.by) : "You"} asked · {turn.asked}</small><p>{turn.answer}</p></div>)}
      <form className={styles.ask} onSubmit={event => { event.preventDefault(); if (asks.trim() && !busy) run("follow", { action: "follow", id: question.id, asks }, () => setAsks("")); }}>
        <Glyph name="message-circle" />
        <input aria-label="Ask a follow-up" placeholder="Ask a follow-up, or describe another scenario…" maxLength={questionLimits.question} value={asks} onChange={event => setAsks(event.target.value)} disabled={Boolean(busy) || !model} />
        <button type="submit" className={work.btn} data-primary disabled={Boolean(busy) || !model || !asks.trim()}>{busy === "follow" ? "Thinking…" : "Ask"}</button>
      </form>
      <p className={styles.hint}>{model ? "HQ answers from the Map and each part’s readme. It has not run the app, so treat every answer as a suggestion." : questionMessage("model_unavailable")}</p>
    </section>

    {deciding && <form className={styles.decide} onSubmit={event => { event.preventDefault(); set("decided", { decision }); }}>
      <label htmlFor="q-decision">What did you decide?</label>
      <textarea id="q-decision" rows={3} maxLength={questionLimits.decision} value={decision} onChange={event => setDecision(event.target.value)} placeholder="In your own words. This is kept with the question and the parts it touches." autoFocus />
      <div className={styles.actions}><button type="submit" className={work.btn} data-primary disabled={Boolean(busy) || !decision.trim()}>{busy === "decided" ? "Saving…" : "Save the decision"}</button>
        <button type="button" className={work.btn} onClick={() => setDeciding(false)}>Cancel</button></div>
    </form>}
    {question.parts.length > 0 && <section aria-labelledby="q-work">
      <div className={styles.head}><h2 id="q-work">Start work</h2><small>One job an item. Each is planned first, and nothing is built before you approve its plan.</small></div>
      <ul className={styles.starts}>{question.parts.map(part => <li key={part.id}>
        <span><strong>{nameOf(part.id)}</strong><small>{question.breaks.find(item => item.id === part.id)?.fix ?? part.why}</small></span>
        <button type="button" className={work.btn} aria-expanded={starting === part.id} onClick={() => setStarting(starting === part.id ? null : part.id)}><Glyph name="play" />{starting === part.id ? "Close" : "Start work"}</button>
      </li>)}</ul>
      {starting && (queue.status === "ready" ? <StartJob snapshot={snapshot} queue={queue} start={{ component: starting, objective: jobWords(question, starting) }} />
        : <p className={styles.quiet}>Starting work needs the job queue, which HQ can’t read right now. Try again from Work.</p>)}
    </section>}
    <footer className={styles.foot}>
      <p>Everything HQ wrote here is a suggestion. It has not run the app.</p>
      <button type="button" className={styles.remove} disabled={Boolean(busy)} onClick={() => run("remove", { action: "question", id: question.id, version: question.version, remove: true })}>Remove this question</button>
    </footer>
  </article>;
}

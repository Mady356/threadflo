"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { mapHref } from "@/lib/living-map/component-workspace";
import { activeQuestions, byGroup, drawing, drawingLine, questionLimits, questionMessage, readQuestionsView, statusLabel, statusTone, unsorted,
  type Question, type QuestionStatus, type QuestionsView } from "@/lib/living-map/hq-research-questions-view";
import { JOURNEYS, journeyByComponent } from "@/lib/living-map/journeys";
import { personName } from "@/lib/living-map/hq-todos-view";
import { relativeTime } from "@/lib/living-map/hq-work";
import { Tag } from "./hq-work";
import { Glyph } from "./journey-icon";
import { directories, directoryFor, directoryKeys, pathFor, type MapDirectory } from "./journey-model";
import type { MapSnapshot } from "./map-model";
import work from "./hq-work.module.css";
import styles from "./research-questions.module.css";

const endpoint = "/api/internal/hq-worker/research";
type Sent = { ok: true; question: Question | null } | { ok: false; message: string };
async function send(body: Record<string, unknown>): Promise<Sent> {
  try {
    const response = await fetch(endpoint, { method: "POST", cache: "no-store", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const value = await response.json().catch(() => ({})) as { question?: Question | null; error?: string };
    return response.ok ? { ok: true, question: value.question ?? null } : { ok: false, message: questionMessage(value.error) };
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
export function Questions({ view, open, keep }: { view: QuestionsView | null; open: (id: string) => void; keep: (question: Question) => void }) {
  const [words, setWords] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [tab, setTab] = useState<"active" | "decided" | "parked">("active");
  if (!view) return <p role="status" className={styles.quiet}>Loading questions…</p>;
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
  const all = view.questions, lists = { active: activeQuestions(all), decided: all.filter(item => item.status === "decided"), parked: all.filter(item => item.status === "parked") };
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
    {all.length > 0 && <>
      <div className={styles.tabs} role="tablist" aria-label="Questions">{(["active", "decided", "parked"] as const).map(id =>
        <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{id === "active" ? "Active" : id === "decided" ? "Decided" : "Parked"} <span>{lists[id].length}</span></button>)}</div>
      {!lists[tab].length && <p className={styles.quiet}>{tab === "active" ? "No open questions. Ask one above." : "Nothing here."}</p>}
      {byGroup(lists[tab], groupOf).map(group => <div key={group.name} className={styles.group}>
        <h3><Glyph name={group.name === unsorted ? "circle-help" : "layers"} />{group.name}<small>{group.items.length === 1 ? "1 question" : group.items.length + " questions"}</small></h3>
        <ul>{group.items.map(item => <li key={item.id}><button type="button" onClick={() => open(item.id)}>
          <span><strong>{item.title}</strong>
            <small>{[item.author && personName(item.author), relativeTime(item.updatedAt)].filter(Boolean).join(" · ")}
              {item.parts.slice(0, 3).map(part => <i key={part.id}>{nameOf(part.id)}</i>)}{item.parts.length > 3 && <i>+{item.parts.length - 3}</i>}</small></span>
          <Tag tone={statusTone[item.status]}>{statusLabel[item.status]}</Tag><Glyph name="chevron-right" />
        </button></li>)}</ul>
      </div>)}
    </>}
  </section>;
}

function Meter({ score }: { score: number | null }) {
  return <span className={styles.meter}><span role="img" aria-label={score ? score + " of 5" : "Not rated"}>{[1, 2, 3, 4, 5].map(step => <i key={step} data-on={score !== null && step <= score || undefined} />)}</span>{score ? score + "/5" : "Not rated"}</span>;
}

/** One question (Figma page 13, frame 115): what it would touch, what might break, reasoning further, and the decision. */
export function QuestionPage({ question, snapshot, model, close, keep, removed }: { question: Question; snapshot: MapSnapshot; model: boolean; close: () => void; keep: (question: Question) => void; removed: () => void }) {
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
    {question.decision && <div className={styles.decided}><strong><Glyph name="circle-check" />Decided</strong><p>{question.decision}</p></div>}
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
    <footer className={styles.foot}>
      <p>{question.parts.length ? "Open a part above to see its page on the Map, where work on it starts." : "Nothing on the Map is linked to this question yet."}</p>
      <button type="button" className={styles.remove} disabled={Boolean(busy)} onClick={() => run("remove", { action: "question", id: question.id, version: question.version, remove: true })}>Remove this question</button>
    </footer>
  </article>;
}

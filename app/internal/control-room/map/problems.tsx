"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { above, below, detailOf, grow, howKnown, knownIcon, knownKinds, knownLabel, limits, paidKinds, paidLabel, problemsMessages, proofKinds, tally, type Branch, type Detail, type Paid, type Problem, type ProblemsView, type Proof } from "@/lib/hq-problems/view";
import { atlas } from "@/lib/living-map/atlas";
import { mapHref } from "@/lib/living-map/component-workspace";
import { personName } from "@/lib/living-map/hq-todos-view";
import { relativeTime } from "@/lib/living-map/hq-work";
import { journeyByComponent } from "@/lib/living-map/journeys";
import { Glyph } from "./journey-icon";
import { PARTS_END } from "./journey-map";
import { problemsUrl } from "./journey-model";
import { areaName, type MapSnapshot } from "./map-model";
import work from "./hq-work.module.css";
import pane from "./journey-detail.module.css";
import map from "./journey-map.module.css";
import styles from "./problems.module.css";
import form from "./sales.module.css";

const endpoint = "/api/internal/hq-worker/problems";

/** What the address asks the side pane to show: one problem, the form that changes it, or the form that adds one under it. */
export type ProblemsPane = { kind: "one" | "edit" | "add"; id: string } | null;
export function problemsPane(params: { get(name: string): string | null }): ProblemsPane {
  const add = params.get("add"), id = params.get("problem");
  if (add) return { kind: "add", id: add };
  return id ? { kind: params.get("edit") === "1" ? "edit" : "one", id } : null;
}
const href = (query: Record<string, string>) => problemsUrl + "&" + new URLSearchParams(query);
const openHref = (id: string) => href({ problem: id });

type Reply = { ok?: boolean; id?: string };
async function send(body: Record<string, unknown>): Promise<Reply> {
  const response = await fetch(endpoint, { method: "POST", cache: "no-store", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const value = await response.json().catch(() => null);
  if (!response.ok) throw new Error(problemsMessages[value?.error] ?? "HQ couldn’t do that. Try again.");
  return value;
}
/** A change to one problem, sent with everything it already holds and the version it was made from. */
const change = (problem: Problem, changed: Partial<Detail> & { name?: string; parent?: string }) => ({ action: "save", id: problem.id, version: problem.version, name: problem.name, ...detailOf(problem), ...changed });
function useSave(saved: (reply: Reply) => void) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const run = (body: Record<string, unknown>) => { setBusy(true); setProblem(null); send(body).then(saved, error => setProblem((error as Error).message)).finally(() => setBusy(false)); };
  return { busy, problem, run };
}
const plural = (count: number, one: string, many = one + "s") => count + " " + (count === 1 ? one : many);

// The first three levels have a name. Deeper ones only carry on from the third.
const captions = ["What owners worry about", "What is behind it", "What actually goes wrong"];
/** How much of the width each level takes: the third holds the most problems, so its words get the most room. */
const shares = [1, 1.15, 1.6], share = (level: number) => shares[level - 1] ?? 1.3;
const sharesOf = (levels: number) => Array.from({ length: levels }, (_, index) => share(index + 1)).reduce((sum, value) => sum + value, 0);

/**
 * Problems (Figma page 13, frames 131 to 133; docs/architecture/hq-problems.md). The problem statement across the top, and
 * under it what it breaks into, one column for each level: most important first, numbered 1, 1.1, 1.1.1. Each smallest
 * problem says how we know it is real. Both founders can change all of it.
 */
export function Problems({ snapshot }: { snapshot: MapSnapshot }) {
  const founder = Boolean(snapshot.notesAllowed && snapshot.author);
  const params = useSearchParams(), open = problemsPane(params);
  const [state, setState] = useState<{ status: "loading" | "ready" | "failed" | "unset"; view: ProblemsView | null }>({ status: "loading", view: null });
  const [again, setAgain] = useState(0);
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const [gone, setGone] = useState<{ id: string; name: string; under: number } | null>(null);
  const [slot, setSlot] = useState<Element | null>(null);
  const reload = useCallback(() => setAgain(value => value + 1), []);
  useEffect(() => setSlot(document.getElementById(PARTS_END)), []);
  useEffect(() => {
    if (!founder) return;
    const controller = new AbortController();
    const read = () => fetch(endpoint, { cache: "no-store", signal: controller.signal }).then(async response => {
      if (response.status === 404) return setState({ status: "unset", view: null });
      if (!response.ok) throw new Error();
      const view = await response.json() as ProblemsView;
      if (!controller.signal.aborted) setState({ status: "ready", view });
    }).catch(() => { if (!controller.signal.aborted) setState(previous => previous.view ? previous : { status: "failed", view: null }); });
    void read();
    // The other founder may be changing it too. An open form keeps the version it was opened with.
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void read(); }, 60_000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [founder, again]);

  const { statement, find } = useMemo(() => grow(state.view?.problems ?? []), [state.view]);
  const chosen = open ? find.get(open.id) ?? null : null, chosenId = chosen?.id ?? null;
  // Opening a problem unfolds what hides it. Folding it again afterwards is the founder's choice.
  useEffect(() => {
    const branch = chosenId ? find.get(chosenId) : undefined;
    if (!branch) return;
    const over = above(branch).map(item => item.id);
    setFolded(previous => over.some(id => previous.has(id)) ? new Set([...previous].filter(id => !over.includes(id))) : previous);
    // Only when another problem is opened: a quiet re-read must not unfold anything.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chosenId]);
  // Closing the pane puts the keyboard back on the problem that was open.
  const last = useRef<string | null>(null);
  useEffect(() => {
    if (!open && last.current) document.querySelector<HTMLElement>(`[data-node="${CSS.escape(last.current)}"]`)?.focus({ preventScroll: true });
    last.current = open?.id ?? null;
  }, [open?.id, open]);

  const plain = (title: string, text: string, more?: ReactNode) => <section className={`${map.view} ${styles.view} ${work.hq}`} aria-label="Problems">
    <div className={styles.plain}><div className={work.calm} role="status"><strong>{title}</strong><p>{text}</p>{more}</div></div></section>;
  const retry = <button type="button" className={work.btn} onClick={reload}>Try again</button>;
  if (!founder) return plain("Problems is for the founders.", "Sign in as a founder to see it.");
  if (state.status === "loading") return plain("Loading Problems…", "Reading the problem statement.");
  if (state.status === "unset") return plain("Problems runs on the hosted HQ.", "Open hq.threadflo.in to use it.");
  const view = state.view;
  if (!view || state.status === "failed" || view.state === "unavailable") return plain("HQ couldn’t read Problems just now.", "Nothing is lost. Try again in a minute.", retry);
  if (view.state === "unstored") return plain("Not set up yet.", "Problems needs its table first. A founder runs supabase/hq/026_problems.sql in the HQ database, then reloads this page.", retry);
  if (!statement) return <section className={`${map.view} ${styles.view} ${work.hq}`} aria-label="Problems"><div className={styles.plain}><div className={work.calm}>
    <strong>Start with the problem statement.</strong><p>One sentence on what is wrong for a shop today. Big problems go under it, and smaller ones under those.</p>
    <StatementForm saved={reload} /></div></div></section>;

  const lit = new Set(!chosen ? [] : chosen.over ? [chosen, ...above(chosen), ...below(chosen)].map(branch => branch.id) : [chosen.id]);
  const levels = Math.max(1, shownLevels(statement, folded)), count = tally(statement);
  const toggle = (id: string) => setFolded(previous => { const next = new Set(previous); if (!next.delete(id)) next.add(id); return next; });
  const bar = slot && createPortal(<>
    <span>{plural(count.problems, "problem")}{count.problems > 0 && " · " + (count.suggested === count.problems ? "none agreed yet" : count.suggested ? count.problems - count.suggested + " agreed" : "all agreed")}</span>
    <Link href={href({ add: chosen?.id ?? statement.id })} prefetch={false} className={styles.add} aria-current={open?.kind === "add" ? "page" : undefined}><Glyph name="plus" />Add a problem</Link>
  </>, slot);
  const side = !open ? null
    : !chosen ? <Pane label="One problem" badge="–" small="Problems" title="No longer on the page"><p>A founder may have taken it off, or this link is an old one.</p></Pane>
    : open.kind === "add" ? <AddForm key={"add:" + chosen.id} under={chosen} statement={statement} saved={reload} />
    : open.kind === "edit" ? <EditForm key={"edit:" + chosen.id} branch={chosen} statement={statement} snapshot={snapshot} saved={reload} removed={setGone} />
    : <OnePane key={chosen.id} branch={chosen} statement={statement} snapshot={snapshot} reload={reload} />;

  return <>{bar}<section className={`${map.view} ${styles.view}`} aria-label="Problems">
    {gone && <Gone gone={gone} close={() => setGone(null)} restored={reload} />}
    <div className={styles.land} style={{ "--levels": levels, "--shares": sharesOf(levels) } as CSSProperties}>
      <Wires lit={lit} watch={JSON.stringify([view.problems.map(problem => [problem.id, problem.parent, problem.position, problem.name, problem.happens]), [...folded], chosenId, Boolean(open)])} />
      <Link className={styles.statement} href={openHref(statement.id)} prefetch={false} data-node={statement.id} data-lit={lit.has(statement.id) || undefined} aria-current={chosen === statement ? "true" : undefined}>
        <small>Problem statement</small><strong>{statement.name}</strong>
        {statement.proposed && <span className={styles.proposed}><small>Claude proposes these words. No founder has agreed to them yet.</small>{statement.proposed}</span>}</Link>
      {statement.under.length ? <>
        <div className={styles.captions} aria-hidden="true">{captions.slice(0, levels).map((text, index) => <span key={text} style={{ "--share": share(index + 1) } as CSSProperties}>{text}</span>)}</div>
        <Level branches={statement.under} chosen={chosenId} lit={lit} folded={folded} toggle={toggle} /></>
        : <Link className={styles.first} href={href({ add: statement.id })} prefetch={false}><Glyph name="plus" />Add the first big problem</Link>}
    </div>
    <Key count={count} />
  </section>{side}</>;
}

const shownLevels = (branch: Branch, folded: ReadonlySet<string>): number => !branch.under.length || folded.has(branch.id) ? 0 : 1 + Math.max(...branch.under.map(kid => shownLevels(kid, folded)));

// ------------------------------------------------------------------ The tree

type TreeProps = { chosen: string | null; lit: ReadonlySet<string>; folded: ReadonlySet<string>; toggle: (id: string) => void };
function Level({ branches, ...tree }: TreeProps & { branches: Branch[] }) {
  return <ol className={styles.level} data-level={branches[0].level} style={{ "--share": share(branches[0].level) } as CSSProperties}>{branches.map(branch => {
    const end = !branch.under.length, shut = tree.folded.has(branch.id), known = howKnown(branch), under = end ? 0 : below(branch).length;
    return <li key={branch.id} className={styles.branch}>
      <div className={styles.spot}>
        <Link className={styles.node} href={openHref(branch.id)} prefetch={false} data-node={branch.id} data-under={branch.parent} data-level={Math.min(branch.level, 3)}
          data-guess={(end && known === "guess") || undefined} data-lit={tree.lit.has(branch.id) || undefined} aria-current={branch.id === tree.chosen ? "true" : undefined}>
          <span className={styles.number} data-agreed={!branch.suggested || undefined}>{branch.number}</span>
          <span className={styles.words}><strong>{branch.name}</strong>{branch.happens && <small>{branch.happens}</small>}</span>
          {end && <span className={styles.sign} data-known={known} title={knownLabel[known]}><Glyph name={knownIcon[known]} /><i>{knownLabel[known]}</i></span>}
        </Link>
        {!end && <button type="button" className={styles.fold} aria-expanded={!shut} data-shut={shut || undefined} onClick={() => tree.toggle(branch.id)}
          aria-label={(shut ? "Show " : "Hide ") + plural(under, "problem") + " under " + branch.name}>{shut ? "+" + under : "−"}</button>}
      </div>
      {!end && !shut && <Level branches={branch.under} {...tree} />}
    </li>;
  })}</ol>;
}

/** What the signs on the smallest problems mean, each with how many there are. */
function Key({ count }: { count: ReturnType<typeof tally> }) {
  if (!count.problems) return null;
  return <ul className={styles.key} aria-label="What the signs mean">
    {knownKinds.map(kind => count[kind] > 0 || kind === "told" ? <li key={kind}>{kind === "guess" ? <i aria-hidden="true" /> : <span className={styles.sign} data-known={kind}><Glyph name={knownIcon[kind]} /></span>}{knownLabel[kind]}<b>{count[kind]}</b></li> : null)}
    {count.suggested > 0 && count.suggested < count.problems && <li><span className={styles.number} data-agreed>1.1</span>Agreed<b>{count.problems - count.suggested}</b></li>}
  </ul>;
}

type Point = { x: number; y: number };
type Wire = { start: Point; end: Point; active: boolean; trunk: boolean };
/** From each problem to the ones under it, the way the Map draws its own. From the statement, one line runs down the side to the big problems. */
function Wires({ lit, watch }: { lit: ReadonlySet<string>; watch: string }) {
  const canvas = useRef<SVGSVGElement>(null);
  const [lines, setLines] = useState<Wire[]>([]);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const marked = [...lit].sort().join(" ");
  useLayoutEffect(() => {
    const svg = canvas.current, land = svg?.parentElement;
    if (!svg || !land) return;
    const on = new Set(marked.split(" "));
    function draw() {
      if (!svg || !land) return;
      // On a narrow screen the tree is a list, and its own lines show what sits under what.
      if (getComputedStyle(svg).display === "none") return setLines([]);
      const frame = land.getBoundingClientRect(), x = land.scrollLeft - frame.left - land.clientLeft, y = land.scrollTop - frame.top - land.clientTop;
      const nodes = new Map(Array.from(land.querySelectorAll<HTMLElement>("[data-node]")).map(node => [node.dataset.node!, node]));
      const wires: Wire[] = [];
      for (const [id, node] of nodes) {
        const over = node.dataset.under ? nodes.get(node.dataset.under) : undefined;
        if (!over) continue;
        const from = over.getBoundingClientRect(), to = node.getBoundingClientRect(), trunk = !over.dataset.under;
        wires.push({ trunk, start: trunk ? { x: from.left + (to.left - from.left) / 2 + x, y: from.bottom + y } : { x: from.right + x, y: from.top + from.height / 2 + y },
          end: { x: to.left + x, y: to.top + to.height / 2 + y }, active: on.has(id) && on.has(node.dataset.under!) });
      }
      setSize({ width: land.scrollWidth, height: land.scrollHeight });
      setLines(wires.sort((a, b) => Number(a.active) - Number(b.active)));
    }
    draw();
    const observer = new ResizeObserver(draw);
    [land, ...land.querySelectorAll("[data-node]")].forEach(node => observer.observe(node));
    return () => observer.disconnect();
  }, [marked, watch]);
  return <svg ref={canvas} data-wires aria-hidden="true" className={`${map.wires} ${styles.wires}`} style={size ? { width: size.width, height: size.height } : undefined}>
    {lines.map(({ start, end, active, trunk }, index) => {
      const bend = (end.x - start.x) * .54, turn = 10;
      return <g key={index} data-active={active}><path d={trunk ? `M ${start.x} ${start.y} V ${end.y - turn} Q ${start.x} ${end.y} ${start.x + turn} ${end.y} H ${end.x}`
        : `M ${start.x} ${start.y} C ${start.x + bend} ${start.y} ${end.x - bend} ${end.y} ${end.x} ${end.y}`} />
        {active && <circle cx={start.x} cy={start.y} r={3} />}</g>;
    })}
  </svg>;
}

function Gone({ gone, close, restored }: { gone: { id: string; name: string; under: number }; close: () => void; restored: () => void }) {
  const { busy, problem, run } = useSave(() => { restored(); close(); });
  return <div className={`${styles.gone} ${work.hq}`} role="status">
    <p>“{gone.name}” is off the page{gone.under > 0 && ", with the " + gone.under + " under it"}.{problem && " " + problem}</p>
    <button type="button" className={work.btn} disabled={busy} onClick={() => run({ action: "restore", id: gone.id })}>{busy ? "Putting it back…" : "Put it back"}</button>
    <button type="button" className={styles.small} onClick={close} aria-label="Close this message"><Glyph name="x" /></button>
  </div>;
}

// ------------------------------------------------------------------ One problem

function Pane({ label, badge, small, title, children }: { label: string; badge: ReactNode; small: ReactNode; title: string; children: ReactNode }) {
  return <aside className={pane.pane} aria-label={label}>
    <article className={`${pane.body} ${work.hq} ${styles.pane}`}>
      <div className={pane.title}>
        <span className={styles.badge}>{badge}</span>
        <div><small>{small}</small><h1>{title}</h1></div>
        <Link className={pane.icon} href={problemsUrl} prefetch={false} aria-label="Close"><Glyph name="x" /></Link>
      </div>
      {children}
    </article>
  </aside>;
}
const Out = ({ to, label }: { to: string | null; label: string }) => to ? <a className={styles.out} href={to} target="_blank" rel="noreferrer" aria-label={label} title={label}><Glyph name="external-link" /></a> : null;
const site = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; } };
/** What a founder typed: an empty line starts a new paragraph, and a link can be opened. */
const Words = ({ children }: { children: string }) => <>{children.split(/\n{2,}/).map((part, index) => <p key={index} className={styles.text}>{part.split(/(https:\/\/[^\s<>"]+[^\s<>".,;:!?)])/).map((bit, at) =>
  at % 2 ? <a key={at} href={bit} target="_blank" rel="noreferrer">{site(bit)}</a> : bit)}</p>)}</>;

function OnePane({ branch, statement, snapshot, reload }: { branch: Branch; statement: Branch; snapshot: MapSnapshot; reload: () => void }) {
  const { busy, problem, run } = useSave(reload);
  const top = !branch.over, under = below(branch), waiting = [branch, ...under].filter(item => item.suggested);
  const all = [statement, ...below(statement)], at = all.indexOf(branch), before = all[at - 1], next = all[at + 1];
  const name = (item: Branch) => item.over ? item.number + " " + item.name : "the problem statement", paid = branch.paid ? paidLabel[branch.paid.kind] : "What a shop pays for today";
  return <Pane label="One problem" badge={top ? <Glyph name="flag" /> : branch.number} title={top ? "Problem statement" : branch.name}
    small={top ? "Everything sits under it" : branch.over!.over ? <Link href={openHref(branch.over!.id)} prefetch={false}>{branch.over!.number} {branch.over!.name}</Link> : "A big problem"}>
    {top && <p className={styles.said}>{branch.name}</p>}
    {branch.suggested && <div className={styles.suggested}>
      <p><strong>Suggested by Claude.</strong> No founder has agreed to it yet.</p>
      <div className={form.actions}>
        <button type="button" className={work.btn} data-primary disabled={busy} onClick={() => run({ action: "agree", items: [{ id: branch.id, version: branch.version }] })}><Glyph name="check" />Agree</button>
        {waiting.length > 1 && <button type="button" className={work.btn} disabled={busy} onClick={() => run({ action: "agree", items: waiting.map(({ id, version }) => ({ id, version })) })}>Agree to this and the {waiting.length - 1} under it</button>}
      </div>
    </div>}
    {branch.proposed && <div className={styles.suggested}>
      <p><strong>Claude proposes these words.</strong> The ones above stay until you take them.</p>
      <p>{branch.proposed}</p>
      <div className={form.actions}>
        <button type="button" className={work.btn} data-primary disabled={busy} onClick={() => run(change(branch, { name: branch.proposed!, proposed: null }))}><Glyph name="check" />Use these words</button>
        <button type="button" className={work.btn} disabled={busy} onClick={() => run(change(branch, { proposed: null }))}>Keep ours</button>
      </div>
    </div>}
    {problem && <p role="alert" className={form.problem}>{problem}</p>}
    {branch.happens && <><span className={pane.label}>{top ? "About it" : "What happens"}</span><Words>{branch.happens}</Words></>}
    {!top && <Proofs branch={branch} reload={reload} />}
    {!top && (branch.costs || !under.length) && <section className={pane.section} aria-label="What it costs a shop">
      <div className={pane.heading}><h2>What it costs a shop</h2></div>
      {branch.costs ? <div className={styles.line}><Words>{branch.costs.text}</Words><Out to={branch.costs.link} label="Where this figure comes from" /></div> : <p className={pane.muted}>No figure found yet.</p>}
    </section>}
    {branch.measure && <section className={pane.section} aria-label="How to measure it">
      <div className={pane.heading}><h2>How to measure it</h2></div><Words>{branch.measure}</Words>
    </section>}
    {!top && (branch.paid || !under.length) && <section className={pane.section} aria-label={paid}>
      <div className={pane.heading}><h2>{paid}</h2></div>
      {branch.paid ? <div className={styles.line}><p className={styles.text}>{branch.paid.what}{branch.paid.price && <small>{branch.paid.price}</small>}</p><Out to={branch.paid.link} label="Where this comes from" /></div>
        : <p className={pane.muted}>Nobody has looked yet.</p>}
    </section>}
    {branch.why.length > 0 && <section className={pane.section} aria-label="Why it happens">
      <div className={pane.heading}><h2>Why it happens</h2></div>
      <ul className={styles.why}>{branch.why.map(line => <li key={line}>{line}</li>)}</ul>
    </section>}
    <section className={pane.section} aria-label="Breaks into">
      <div className={pane.heading}><h2>Breaks into</h2><Link className={pane.text} href={href({ add: branch.id })} prefetch={false}><Glyph name="plus" />{top ? "Add a big problem" : "Add a problem under it"}</Link></div>
      {branch.under.length > 0 ? <ol className={styles.under}>{branch.under.map((kid, index) => <li key={kid.id}>
        <Link className={pane.row} href={openHref(kid.id)} prefetch={false}><b>{kid.number}</b><span>{kid.name}</span></Link>
        {branch.under.length > 1 && <span className={styles.arrows}>
          <button type="button" className={styles.small} disabled={busy || index === 0} onClick={() => run({ action: "move", id: kid.id, to: "up" })} aria-label={"Move " + kid.name + " up"}><Glyph name="arrow-up" /></button>
          <button type="button" className={styles.small} disabled={busy || index === branch.under.length - 1} onClick={() => run({ action: "move", id: kid.id, to: "down" })} aria-label={"Move " + kid.name + " down"}><Glyph name="arrow-down" /></button>
        </span>}</li>)}</ol>
        : <p className={pane.muted}>Nothing smaller under it yet.</p>}
    </section>
    {!top && (branch.parts.length > 0 || !under.length) && <section className={pane.section} aria-label="What Threadflo has for it">
      <div className={pane.heading}><h2>What Threadflo has for it</h2></div>
      {branch.parts.map(id => <Part key={id} id={id} snapshot={snapshot} />)}
      {!branch.parts.length && <p className={pane.muted}>Nothing named yet.</p>}
    </section>}
    {branch.note && <section className={pane.section} aria-label="Notes"><div className={pane.heading}><h2>Notes</h2></div><Words>{branch.note}</Words></section>}
    {!branch.suggested && <p className={`${pane.muted} ${styles.by}`}>Last changed {branch.updatedBy ? "by " + personName(branch.updatedBy) + " " : ""}{relativeTime(branch.updatedAt)}</p>}
    <div className={pane.bottom}>
      <span className={styles.steps}>
        {before ? <Link className={pane.text} href={openHref(before.id)} prefetch={false} aria-label={"Back to " + name(before)}><Glyph name="arrow-left" />Back</Link> : null}
        {next ? <Link className={pane.text} href={openHref(next.id)} prefetch={false} aria-label={"Next: " + name(next)}>Next<Glyph name="arrow-right" /></Link> : null}
      </span>
      <Link className={pane.primary} href={href({ problem: branch.id, edit: "1" })} prefetch={false}><Glyph name="pencil" />{top ? "Change the words" : "Change"}</Link>
    </div>
  </Pane>;
}

const partState: Record<string, string> = { implemented: "Built", partial: "Part built", proposed: "Only an idea", disabled: "Built, switched off" };
/** A part of Threadflo as the Map names it, with how far it is today. */
function partOf(id: string, snapshot: MapSnapshot) {
  const component = snapshot.registry.components.find(item => item.id === id);
  return { name: journeyByComponent[id]?.name ?? atlas[id]?.name ?? (component ? areaName(component) : id), state: component ? partState[component.status] ?? "" : "No longer on the Map", there: Boolean(component) };
}
function Part({ id, snapshot }: { id: string; snapshot: MapSnapshot }) {
  const part = partOf(id, snapshot);
  const inside = <><Glyph name={journeyByComponent[id]?.icon ?? "layers"} /><span>{part.name}</span><small>{part.state}</small></>;
  return part.there ? <Link className={pane.row} href={mapHref(id) + "&explore=1"} prefetch={false}>{inside}<Glyph name="chevron-right" /></Link> : <div className={pane.row}>{inside}</div>;
}

// ------------------------------------------------------------------ How we know

function Proofs({ branch, reload }: { branch: Branch; reload: () => void }) {
  const [adding, setAdding] = useState(false);
  const [asking, setAsking] = useState<string | null>(null);
  const { busy, problem, run } = useSave(() => { setAdding(false); setAsking(null); reload(); });
  const ends = below(branch).filter(item => !item.under.length);
  const carried = knownKinds.map(kind => [kind, ends.filter(item => howKnown(item) === kind).length] as const).filter(([, count]) => count);
  return <section className={pane.section} aria-label="How we know">
    <div className={pane.heading}><h2>How we know</h2>{!adding && <button type="button" className={pane.text} onClick={() => setAdding(true)}><Glyph name="plus" />Add what a shop said</button>}</div>
    {adding && <ProofForm busy={busy} problem={problem} close={() => setAdding(false)} save={proof => run(change(branch, { proof: [proof, ...branch.proof] }))} />}
    {branch.proof.map(item => <figure key={item.id} className={styles.proof} data-known={item.kind}>
      {item.words && <blockquote>{item.words}</blockquote>}
      <figcaption><Glyph name={knownIcon[item.kind]} /><span><b>{knownLabel[item.kind]}</b> · {item.who}</span><Out to={item.link} label="Open where this comes from" />
        {asking !== item.id && <button type="button" className={styles.small} onClick={() => setAsking(item.id)} aria-label="Take this out"><Glyph name="trash-2" /></button>}</figcaption>
      {asking === item.id && <div className={form.actions}>
        <button type="button" className={work.btn} data-danger disabled={busy} onClick={() => run(change(branch, { proof: branch.proof.filter(other => other.id !== item.id) }))}>{busy ? "Taking it out…" : "Yes, take it out"}</button>
        <button type="button" className={work.btn} onClick={() => setAsking(null)}>Keep it</button></div>}
    </figure>)}
    {!adding && problem && <p role="alert" className={form.problem}>{problem}</p>}
    {!branch.proof.length && !adding && <p className={pane.muted}>{!ends.length ? "Nobody has told us this yet. It is our own guess." : "Nothing on this one itself."}</p>}
    {carried.length > 0 && <p className={`${pane.muted} ${styles.carried}`}>The {plural(ends.length, "smallest problem")} under it: {carried.map(([kind, count]) => count + " " + { told: "a shop told us", notes: "from our notes on a shop", read: "we read", guess: "our own guess" }[kind]).join(", ")}.</p>}
  </section>;
}

function ProofForm({ busy, problem, close, save }: { busy: boolean; problem: string | null; close: () => void; save: (proof: Proof) => void }) {
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget), text = (name: string) => String(data.get(name) ?? "");
    save({ id: crypto.randomUUID(), kind: text("kind") as Proof["kind"], who: text("who"), words: text("words"), link: text("link") });
  };
  return <form className={`${form.form} ${styles.form}`} onSubmit={submit} aria-label="Add what a shop said">
    <label>Their words<textarea name="words" rows={3} maxLength={limits.words} autoFocus placeholder="As close as you can get to how they said it" /></label>
    <label>Who, and when<input name="who" required maxLength={limits.who} placeholder="Owner of a saree shop in Indore, 3 January" />
      <small>No phone number. The kind of shop, the town and the day are enough.</small></label>
    <fieldset><legend>How we know</legend>
      <div className={form.levels}>{proofKinds.map(kind => <label key={kind}><input type="radio" name="kind" value={kind} defaultChecked={kind === "told"} /><span>{knownLabel[kind]}</span></label>)}</div></fieldset>
    <label>Link (optional)<input name="link" type="url" maxLength={limits.link} placeholder="https://" /></label>
    {problem && <p role="alert" className={form.problem}>{problem}</p>}
    <div className={form.actions}>
      <button type="submit" className={work.btn} data-primary disabled={busy}>{busy ? "Saving…" : "Add it"}</button>
      <button type="button" className={work.btn} onClick={close}>Cancel</button>
    </div>
  </form>;
}

// ------------------------------------------------------------------ Adding and changing

function StatementForm({ saved }: { saved: () => void }) {
  const { busy, problem, run } = useSave(saved);
  return <form className={`${form.form} ${styles.form}`} onSubmit={event => { event.preventDefault(); run({ action: "save", name: String(new FormData(event.currentTarget).get("name") ?? "") }); }} aria-label="The problem statement">
    <label>The problem statement<textarea name="name" required rows={3} maxLength={limits.statement} /></label>
    {problem && <p role="alert" className={form.problem}>{problem}</p>}
    <div className={form.actions}><button type="submit" className={work.btn} data-primary disabled={busy}>{busy ? "Saving…" : "Save it"}</button></div>
  </form>;
}

/** Every place a problem can go: under the statement, or under any problem that is not itself or below it. */
function Under({ statement, value, without }: { statement: Branch; value: string; without?: Branch }) {
  const out = new Set(without ? [without, ...below(without)].map(branch => branch.id) : []);
  return <label>Sits under<select name="parent" defaultValue={value}>
    <option value={statement.id}>The problem statement: it is a big problem</option>
    {below(statement).filter(branch => !out.has(branch.id)).map(branch => <option key={branch.id} value={branch.id}>{"\u00a0\u00a0".repeat(branch.level - 1)}{branch.number} {branch.name}</option>)}
  </select></label>;
}

function AddForm({ under, statement, saved }: { under: Branch; statement: Branch; saved: () => void }) {
  const router = useRouter();
  const { busy, problem, run } = useSave(reply => { saved(); router.push(reply.id ? openHref(reply.id) : problemsUrl); });
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget), text = (name: string) => String(data.get(name) ?? "");
    run({ action: "save", name: text("name"), parent: text("parent"), happens: text("happens") });
  };
  return <Pane label="Add a problem" badge={<Glyph name="plus" />} small="Problems" title={under.over ? "Add a problem under " + under.number : "Add a big problem"}>
    <form className={`${form.form} ${styles.form}`} onSubmit={submit} aria-label="Add a problem">
      <label>The problem<input name="name" required maxLength={limits.name} autoFocus placeholder="In an owner’s words, in six words or so" /></label>
      <Under statement={statement} value={under.id} />
      <label>What happens (optional)<textarea name="happens" rows={3} maxLength={limits.happens} placeholder="One sentence on what goes wrong in the shop" /></label>
      <p className={pane.muted}>What shops said, what it costs and what they pay for today can go in once it is added.</p>
      {problem && <p role="alert" className={form.problem}>{problem}</p>}
      <div className={form.actions}>
        <button type="submit" className={work.btn} data-primary disabled={busy}>{busy ? "Adding…" : "Add it"}</button>
        <Link className={work.btn} href={openHref(under.id)} prefetch={false}>Cancel</Link>
      </div>
    </form>
  </Pane>;
}

const paidChoice: Record<Paid["kind"], string> = { person: "A person it hires", product: "A product it buys" };
function EditForm({ branch: latest, statement, snapshot, saved, removed }: { branch: Branch; statement: Branch; snapshot: MapSnapshot; saved: () => void; removed: (gone: { id: string; name: string; under: number }) => void }) {
  // The problem as it was when the form opened. If the other founder changes it meanwhile, this save is refused, not written over theirs.
  const [branch] = useState(latest);
  const router = useRouter(), top = !branch.over;
  const back = (reply: Reply) => { saved(); router.push(reply.id ? openHref(reply.id) : problemsUrl); };
  const { busy, problem, run } = useSave(back);
  const taking = useSave(() => { removed({ id: branch.id, name: branch.name, under: below(latest).length }); saved(); router.push(problemsUrl); });
  const [confirm, setConfirm] = useState(false);
  const [paid, setPaid] = useState<Paid["kind"] | "">(branch.paid?.kind ?? "");
  const [parts, setParts] = useState(branch.parts);
  const choices = useMemo(() => snapshot.registry.components.filter(component => component.id !== "threadflo").map(component => ({ id: component.id, name: partOf(component.id, snapshot).name }))
    .sort((a, b) => a.name.localeCompare(b.name)), [snapshot]);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget), text = (name: string) => String(data.get(name) ?? "");
    // New words of the founder's own settle what Claude proposed.
    const proposed = text("name").trim() === branch.name ? branch.proposed : null;
    run(top ? change(branch, { name: text("name"), happens: text("happens"), note: text("note"), proposed }) : change(branch, {
      name: text("name"), proposed, parent: text("parent"), happens: text("happens"), why: text("why").split("\n"), parts, note: text("note"),
      costs: text("costs") || text("costsLink") ? { text: text("costs"), link: text("costsLink") } : null,
      measure: text("measure"),
      paid: paid ? { kind: paid, what: text("paidWhat"), price: text("paidPrice"), link: text("paidLink") } : null,
    }));
  };
  const under = below(latest).length;
  return <Pane label="Change a problem" badge={top ? <Glyph name="flag" /> : branch.number} small={top ? "Problems" : "Change this problem"} title={top ? "Change the statement" : branch.name}>
    <form className={`${form.form} ${styles.form}`} onSubmit={submit} aria-label={"Change " + branch.name}>
      {top ? <label>The problem statement<textarea name="name" required rows={4} maxLength={limits.statement} defaultValue={branch.name} autoFocus /></label>
        : <label>The problem<input name="name" required maxLength={limits.name} defaultValue={branch.name} autoFocus /></label>}
      {!top && <Under statement={statement} value={branch.parent!} without={latest} />}
      <label>{top ? "About it" : "What happens"}<textarea name="happens" rows={3} maxLength={limits.happens} defaultValue={branch.happens ?? ""} /></label>
      {!top && <>
        <label>Why it happens<textarea name="why" rows={Math.max(3, branch.why.length + 1)} defaultValue={branch.why.join("\n")} /><small>One reason on each line.</small></label>
        <label>What it costs a shop<textarea name="costs" rows={2} maxLength={limits.costs} defaultValue={branch.costs?.text ?? ""} placeholder="Only a figure somebody can stand behind" /></label>
        <label>Where the figure comes from<input name="costsLink" type="url" maxLength={limits.link} defaultValue={branch.costs?.link ?? ""} placeholder="https://" /></label>
        <label>How to measure it<textarea name="measure" rows={2} maxLength={limits.measure} defaultValue={branch.measure ?? ""} placeholder="A number that gets better when this is solved" /></label>
        <fieldset><legend>What does a shop pay for today?</legend>
          <div className={form.levels}>{(["", ...paidKinds] as const).map(kind => <label key={kind}><input type="radio" name="paid" value={kind} checked={paid === kind} onChange={() => setPaid(kind)} /><span>{kind ? paidChoice[kind] : "Nobody has looked yet"}</span></label>)}</div></fieldset>
        {paid && <div className={styles.more}>
          <label>{paid === "person" ? "Who" : "What it is"}<input name="paidWhat" required maxLength={limits.what} defaultValue={branch.paid?.what ?? ""} placeholder={paid === "person" ? "A storeman" : "A bill reader for small shops"} /></label>
          <label>{paid === "person" ? "Their pay" : "Its price"}<input name="paidPrice" maxLength={limits.price} defaultValue={branch.paid?.price ?? ""} placeholder={paid === "person" ? "₹12,000 a month" : "₹999 a month"} /></label>
          <label>Link<input name="paidLink" type="url" maxLength={limits.link} defaultValue={branch.paid?.link ?? ""} placeholder="https://" /></label>
        </div>}
        <fieldset><legend>What Threadflo has for it</legend>
          {parts.length > 0 && <ul className={styles.parts}>{parts.map(id => <li key={id}><span>{partOf(id, snapshot).name}</span>
            <button type="button" className={styles.small} onClick={() => setParts(parts.filter(other => other !== id))} aria-label={"Take out " + partOf(id, snapshot).name}><Glyph name="x" /></button></li>)}</ul>}
          {parts.length < limits.parts && <select value="" aria-label="Add a part of Threadflo" onChange={event => { if (event.target.value) setParts([...parts, event.target.value]); }}>
            <option value="">Add a part from the Map…</option>{choices.filter(choice => !parts.includes(choice.id)).map(choice => <option key={choice.id} value={choice.id}>{choice.name}</option>)}</select>}
        </fieldset>
      </>}
      <label>Notes<textarea name="note" rows={3} maxLength={limits.note} defaultValue={branch.note ?? ""} /></label>
      {problem && <p role="alert" className={form.problem}>{problem}</p>}
      <div className={form.actions}>
        <button type="submit" className={work.btn} data-primary disabled={busy}>{busy ? "Saving…" : "Save"}</button>
        <Link className={work.btn} href={openHref(branch.id)} prefetch={false}>Cancel</Link>
        {!top && !confirm && <button type="button" className={work.btn} data-danger onClick={() => setConfirm(true)}>Take it off the page</button>}
      </div>
      {confirm && <div className={styles.confirm}>
        <p>{under ? "This takes off “" + branch.name + "” and the " + under + " under it." : "This takes “" + branch.name + "” off the page."} You can put it back straight after.</p>
        {taking.problem && <p role="alert" className={form.problem}>{taking.problem}</p>}
        <div className={form.actions}>
          <button type="button" className={work.btn} data-danger disabled={taking.busy} onClick={() => taking.run({ action: "remove", id: branch.id, version: branch.version, below: under })}>{taking.busy ? "Taking it off…" : under ? "Yes, take off all " + (under + 1) : "Yes, take it off"}</button>
          <button type="button" className={work.btn} onClick={() => setConfirm(false)}>Keep it</button>
        </div></div>}
    </form>
  </Pane>;
}

"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { improveTopic, indiaDay, pilotMessages, shopKindLabel, shopKinds, timeWords, type Improvement, type Link as AppLink, type PilotsView, type Problem, type Shop, type Tile } from "@/lib/hq-pilots/view";
import { journeyByComponent } from "@/lib/living-map/journeys";
import { Tag } from "./hq-work";
import { Glyph } from "./journey-icon";
import { PARTS_END } from "./journey-map";
import { detailUrl, pilotsUrl } from "./journey-model";
import type { MapSnapshot } from "./map-model";
import { sessionHref } from "./scoped-sessions";
import work from "./hq-work.module.css";
import pane from "./journey-detail.module.css";
import map from "./journey-map.module.css";
import styles from "./pilots.module.css";
import form from "./sales.module.css";

const endpoint = "/api/internal/hq-worker/pilots";

/** What the address asks the side pane to show: one problem of one shop, one thing worth improving, or the shops and the link. */
export type PilotsPane = { kind: "problem"; shop: string; topic: string } | { kind: "improve"; topic: string } | { kind: "setup"; shop: string | null } | null;
export function pilotsPane(params: { get(name: string): string | null }): PilotsPane {
  const shop = params.get("shop"), problem = params.get("problem"), improve = params.get("improve"), setup = params.get("setup");
  if (shop && problem) return { kind: "problem", shop, topic: problem };
  if (improve) return { kind: "improve", topic: improve };
  if (setup) return { kind: "setup", shop: setup === "1" ? null : setup };
  return null;
}
const href = (query: Record<string, string>) => pilotsUrl + "&" + new URLSearchParams(query);
const setupHref = (shop?: string) => href({ setup: shop ?? "1" });

async function send(body: Record<string, unknown>) {
  const response = await fetch(endpoint, { method: "POST", cache: "no-store", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const value = await response.json().catch(() => null);
  if (!response.ok) throw new Error(pilotMessages[value?.error] ?? "HQ couldn’t do that. Try again.");
  return value;
}

/**
 * Pilots (Figma page 13, frames 125, 126 and 128 to 130; docs/architecture/hq-pilots.md). One tile per shop in the pilot: what
 * works there, what does not, and what people find hard, counted by the merchant app and sent to HQ once an hour. On the
 * right, the same problems counted across shops: what is worth improving. HQ is sent counts and short codes only.
 */
export function Pilots({ snapshot }: { snapshot: MapSnapshot }) {
  const founder = Boolean(snapshot.notesAllowed && snapshot.author);
  const open = pilotsPane(useSearchParams());
  const [state, setState] = useState<{ status: "loading" | "ready" | "failed" | "unset"; view: PilotsView | null }>({ status: "loading", view: null });
  const [again, setAgain] = useState(0);
  const [hover, setHover] = useState<string | null>(null);
  const [slot, setSlot] = useState<Element | null>(null);
  const reload = useCallback(() => setAgain(value => value + 1), []);
  useEffect(() => setSlot(document.getElementById(PARTS_END)), []);
  useEffect(() => {
    if (!founder) return;
    const controller = new AbortController();
    const read = () => fetch(endpoint, { cache: "no-store", signal: controller.signal }).then(async response => {
      if (response.status === 404) return setState({ status: "unset", view: null });
      if (!response.ok) throw new Error();
      const view = await response.json() as PilotsView;
      if (!controller.signal.aborted) setState({ status: "ready", view });
    }).catch(() => { if (!controller.signal.aborted) setState(previous => previous.view ? previous : { status: "failed", view: null }); });
    void read();
    // The app reports once an hour. A quiet re-read keeps an open page from going stale.
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void read(); }, 5 * 60_000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [founder, again]);

  const plain = (title: string, text: string, retry = false) => <section className={`${map.view} ${styles.view} ${work.hq}`} aria-label="Pilots">
    <div className={styles.plain}><div className={work.calm} role="status"><strong>{title}</strong><p>{text}</p>
      {retry && <button type="button" className={work.btn} onClick={reload}>Try again</button>}</div></div></section>;
  if (!founder) return plain("Pilots is for the founders.", "Sign in as a founder to see it.");
  if (state.status === "loading") return plain("Loading Pilots…", "Reading the shops.");
  if (state.status === "unset") return plain("Pilots runs on the hosted HQ.", "Open hq.threadflo.in to use it.");
  const view = state.view;
  if (!view || state.status === "failed" || view.state === "unavailable") return plain("HQ couldn’t read Pilots just now.", "Nothing is lost. Try again in a minute.", true);
  if (view.state === "unstored") return plain("Not set up yet.", "Pilots needs its tables first. A founder runs supabase/hq/025_pilots.sql in the HQ database, then reloads this page.", true);

  const now = Date.now();
  const selected = open?.kind === "improve" ? open.topic : open?.kind === "problem" ? improveTopic(open.topic) : null;
  // The one pointed at, else the one open, is picked out on its card and on each tile. Its wires are drawn stronger;
  // with none picked, the wires of the first card are.
  const lit = hover ?? selected;
  const active = lit ?? view.improve[0]?.topic ?? null;
  const late = view.link.state === "late" || view.link.state === "failing";
  const bar = slot && createPortal(<>
    {late && <Link href={setupHref()} prefetch={false} className={styles.late}><Tag tone="warn">{view.link.state === "failing" ? "The app’s last try failed" : "Counts are from " + timeWords(view.link.reportedAt!, now)}</Tag></Link>}
    {view.window && <span title={view.window.from + " to " + view.window.to}>Last 7 days</span>}
    <Link href={setupHref()} prefetch={false} className={styles.setup} aria-current={open?.kind === "setup" ? "page" : undefined}><Glyph name="settings" />Shops and link</Link>
  </>, slot);

  const side = !open ? null
    : open.kind === "setup" ? <SetupPane key={open.shop ?? "list"} view={view} shop={open.shop} now={now} reload={reload} />
    : open.kind === "improve" ? <ImprovePane view={view} topic={open.topic} snapshot={snapshot} />
    : <ProblemPane view={view} shop={open.shop} topic={open.topic} snapshot={snapshot} />;

  if (!view.tiles.length) return <>{bar}<section className={`${map.view} ${styles.view} ${work.hq}`} aria-label="Pilots">
    <div className={styles.plain}><div className={work.calm} role="status"><strong>No shops on this page yet.</strong>
      <p>Add a shop that is in the pilot, or our own test business, and the app starts sending its counts once an hour. HQ is sent counts only: never a customer, a price or a bill.</p>
      <Link className={work.btn} data-primary href={setupHref("new")} prefetch={false}><Glyph name="plus" />Add a shop</Link></div></div>
  </section>{side}</>;

  const problemOpen = (tile: Tile, problem: Problem) => open?.kind === "problem" && open.shop === tile.shop.id && open.topic === problem.topic;
  const item = (tile: Tile, problem: Problem) => <Link key={problem.topic} className={styles.item} prefetch={false} href={href({ shop: tile.shop.id, problem: problem.topic })}
    data-problem={tile.shop.id} data-topic={improveTopic(problem.topic)} data-lit={improveTopic(problem.topic) === lit || undefined} aria-current={problemOpen(tile, problem) ? "true" : undefined}>
    <strong>{problem.title}</strong><small>{problem.text}</small></Link>;
  const dashed = view.tiles.some(tile => tile.notRecorded.length > 0);

  return <>{bar}<section className={`${map.view} ${styles.view}`} aria-label="Pilots">
    <div className={styles.land}>
      <Wires active={active} watch={JSON.stringify([view.readAt, view.tiles.map(tile => [tile.shop.id, tile.shop.version, tile.state]), view.improve.map(entry => entry.topic), Boolean(open)])} />
      <strong className={styles.trunk} data-trunk>Pilot shops</strong>
      <div className={styles.shops}>
        <h2 className={styles.caption}>Shops</h2>
        {view.tiles.map(tile => <article key={tile.shop.id} className={styles.tile} data-tile={tile.shop.id} aria-label={tile.shop.name}>
          <header>
            <span className={styles.shopIcon}><Glyph name="store" /></span>
            <div><h3>{tile.shop.name}</h3><small>{tile.shop.kind === "test" ? "Our test business · " : ""}{tile.day} · {tile.lastActive}</small></div>
            <Tag tone={tile.tag.tone}>{tile.tag.text}</Tag>
            <Link className={styles.edit} href={setupHref(tile.shop.id)} prefetch={false} aria-label={"Change " + tile.shop.name}><Glyph name="pencil" /></Link>
          </header>
          {tile.state !== "ready" ? <p className={styles.note}>{waitingWords(tile, view.link)}</p> : <>
            <div className={styles.columns}>
              <section data-column="working" aria-label="Working"><h4><Glyph name="circle-check" />Working</h4>
                {tile.working.map(entry => <div key={entry.key} className={styles.item}><strong>{entry.title}</strong><small>{entry.text}</small></div>)}
                {!tile.working.length && <p className={styles.none}>Nothing recorded this week</p>}</section>
              <section data-column="failing" aria-label="Not working"><h4><Glyph name="triangle-alert" />Not working</h4>
                {tile.failing.map(problem => item(tile, problem))}
                {!tile.failing.length && <p className={styles.none}>Nothing failed</p>}</section>
              <section data-column="hard" aria-label="People find hard"><h4><Glyph name="circle-help" />People find hard</h4>
                {tile.hard.map(problem => item(tile, problem))}
                {tile.notRecorded.map(entry => <div key={entry.key} className={styles.dashed} title={entry.why}><strong>{entry.title}</strong><small>Not recorded yet</small></div>)}
                {!tile.hard.length && !tile.notRecorded.length && <p className={styles.none}>Nothing stands out</p>}</section>
            </div>
            {tile.expected && <p className={styles.expected}>{tile.expected}</p>}
            {tile.unused.length > 0 && <footer>Not used yet: {tile.unused.join(", ")}</footer>}
          </>}
        </article>)}
        {view.unread.length > 0 && <p className={styles.key}><Link href={setupHref()} prefetch={false}>The app could not read {view.unread.length === 1 ? "one kind of record" : view.unread.length + " kinds of record"} in full this time.</Link> What is missing is unknown, not zero.</p>}
        {dashed && <p className={styles.key}><i aria-hidden="true" />Dashed: the app does not record this yet. Everything else comes from records it already keeps.</p>}
      </div>
      <div className={styles.improve}>
        <h2 className={styles.caption}>Worth improving, most shops first</h2>
        {view.improve.length ? <ol className={styles.cards}>{view.improve.map((entry, index) => <li key={entry.topic}>
          <Link href={href({ improve: entry.topic })} prefetch={false} data-improve={entry.topic} data-lit={entry.topic === lit || undefined} aria-current={open?.kind === "improve" && open.topic === entry.topic ? "true" : undefined}
            onMouseEnter={() => setHover(entry.topic)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(entry.topic)} onBlur={() => setHover(null)}>
            <span className={styles.number}>{String(index + 1).padStart(2, "0")}</span>
            <span><strong>{entry.title}</strong><small>{entry.summary}</small><em className={styles.chip}>{entry.tag}</em></span>
            <Glyph name="chevron-right" />
          </Link></li>)}</ol>
          : <p className={styles.none}>{view.tiles.some(tile => tile.shop.kind === "real" && tile.state === "ready") ? "Nothing stands out yet." : "Nothing to count yet. Only shops in the pilot are counted here, once their counts arrive."}</p>}
      </div>
    </div>
  </section>{side}</>;
}

function waitingWords(tile: Tile, link: AppLink) {
  if (tile.state === "unknown") return "The app has no business with this ID, so there is nothing to count. Check the ID with the pencil.";
  if (link.state === "no_key" || link.state === "never") return "No counts yet. The app starts sending after a founder makes a key and adds it to the app. See Shops and link.";
  if (link.state === "failing") return "No counts yet: the app’s last try failed. See Shops and link.";
  if (link.state === "late") return "No counts yet: the app has stopped sending. See Shops and link.";
  return "Its first counts arrive with the app’s next hourly run.";
}

// ------------------------------------------------------------------ Wires

type Point = { x: number; y: number };
type Wire = { start: Point; end: Point; active: boolean };

/** From "Pilot shops" to each tile, and from each problem to the card it is counted under. Drawn the way the Map draws its own. */
function Wires({ active, watch }: { active: string | null; watch: string }) {
  const canvas = useRef<SVGSVGElement>(null);
  const [lines, setLines] = useState<Wire[]>([]);
  useLayoutEffect(() => {
    const svg = canvas.current, land = svg?.parentElement;
    if (!svg || !land) return;
    function draw() {
      if (!svg || !land) return;
      // On a narrow screen the cards sit under the tiles and no wire is drawn.
      if (getComputedStyle(svg).display === "none") return setLines([]);
      const frame = land.getBoundingClientRect();
      const at = (box: DOMRect, side: "left" | "right", y = box.top + box.height / 2) => ({ x: box[side] - frame.left, y: y - frame.top });
      const wires: Wire[] = [];
      const trunk = land.querySelector<HTMLElement>("[data-trunk]");
      const tiles = Array.from(land.querySelectorAll<HTMLElement>("[data-tile]"));
      if (trunk?.offsetWidth) for (const tile of tiles) wires.push({ start: at(trunk.getBoundingClientRect(), "right"), end: at(tile.getBoundingClientRect(), "left"), active: false });
      const cards = new Map(Array.from(land.querySelectorAll<HTMLElement>("[data-improve]")).map(card => [card.dataset.improve, card]));
      for (const problem of land.querySelectorAll<HTMLElement>("[data-problem]")) {
        const card = cards.get(problem.dataset.topic), tile = problem.closest<HTMLElement>("[data-tile]");
        if (!card || !tile) continue;
        const box = problem.getBoundingClientRect();
        wires.push({ start: at(tile.getBoundingClientRect(), "right", box.top + box.height / 2), end: at(card.getBoundingClientRect(), "left"), active: problem.dataset.topic === active });
      }
      setLines(wires.sort((a, b) => Number(a.active) - Number(b.active)));
    }
    draw();
    const observer = new ResizeObserver(draw);
    [land, ...land.querySelectorAll("[data-tile],[data-improve]")].forEach(node => observer.observe(node));
    return () => observer.disconnect();
  }, [active, watch]);
  return <svg ref={canvas} data-wires aria-hidden="true" className={`${map.wires} ${styles.wires}`}>
    {lines.map(({ start, end, active: lit }, index) => {
      const dx = (end.x - start.x) * .54;
      return <g key={index} data-active={lit}><path d={`M ${start.x} ${start.y} C ${start.x + dx} ${start.y} ${end.x - dx} ${end.y} ${end.x} ${end.y}`} />
        {lit && <circle cx={start.x} cy={start.y} r={3} />}</g>;
    })}
  </svg>;
}

// ------------------------------------------------------------------ The side pane

function Pane({ label, icon, tone, small, title, children }: { label: string; icon: string; tone?: "warn"; small: string; title: string; children: ReactNode }) {
  return <aside className={pane.pane} aria-label={label}>
    <article className={`${pane.body} ${work.hq} ${styles.pane}`}>
      <div className={pane.title}>
        <span data-tone={tone}><Glyph name={icon} /></span>
        <div><small>{small}</small><h1>{title}</h1></div>
        <Link className={pane.icon} href={pilotsUrl} prefetch={false} aria-label="Close"><Glyph name="x" /></Link>
      </div>
      {children}
    </article>
  </aside>;
}

const columnName = { failing: "Not working", hard: "People find hard" };
const problemsOf = (tile: Tile) => [...tile.failing, ...tile.hard];

/** The map item a problem belongs to, when the Map has it: a link to it, and a link that starts work on it. */
function Onward({ problem, snapshot }: { problem: Problem; snapshot: MapSnapshot }) {
  const entry = problem.area ? journeyByComponent[problem.area] : undefined;
  if (!entry || !snapshot.registry.components.some(component => component.id === entry.componentId)) return null;
  return <div className={pane.bottom}>
    <Link className={pane.text} href={detailUrl(entry)} prefetch={false}><Glyph name="map" />Open {entry.name} in the map</Link>
    <Link className={pane.primary} href={sessionHref(entry.componentId, "new") + "&explore=1"} prefetch={false}><Glyph name="messages-square" />Start work</Link>
  </div>;
}

const countsOnly = <p className={`${pane.muted} ${styles.countsOnly}`}>HQ is sent counts and short codes only. The records themselves, with their names, prices and bills, stay in the app.</p>;

function ProblemPane({ view, shop, topic, snapshot }: { view: PilotsView; shop: string; topic: string; snapshot: MapSnapshot }) {
  const tile = view.tiles.find(entry => entry.shop.id === shop), problem = tile && problemsOf(tile).find(entry => entry.topic === topic);
  if (!tile || !problem) return <Pane label="One problem" icon="circle-check" small="Pilots" title="No longer on the page">
    <p>This was not in the app’s newest counts. It may be fixed, or the shop may have left the page.</p></Pane>;
  const others = view.tiles.filter(entry => entry.shop.id !== shop).flatMap(entry => problemsOf(entry).filter(other => improveTopic(other.topic) === improveTopic(topic)).map(other => ({ shop: entry.shop, problem: other })));
  return <Pane label="One problem" icon={problem.column === "failing" ? "triangle-alert" : "circle-help"} tone={problem.column === "failing" ? "warn" : undefined}
    small={tile.shop.name + " · " + columnName[problem.column]} title={problem.title}>
    <span className={pane.label}>What it is</span>
    <p>{problem.what}</p>
    <dl className={pane.status} aria-label="What the counts say">{problem.rows.map(row => <div key={row.label}><dt>{row.label}</dt><dd>{row.value}</dd></div>)}</dl>
    {problem.breakdown.length > 0 && <section className={pane.section} aria-label={problem.breakdownTitle ?? "What failed"}>
      <div className={pane.heading}><h2>{problem.breakdownTitle}</h2></div>
      <ul className={styles.lines}>{problem.breakdown.map(line => <li key={line.label}><span>{line.label}</span><small>{line.value}</small></li>)}</ul>
    </section>}
    <section className={pane.section} aria-label="Other shops">
      <div className={pane.heading}><h2>Other shops</h2></div>
      {others.map(other => <Link key={other.shop.id + other.problem.topic} className={pane.row} href={href({ shop: other.shop.id, problem: other.problem.topic })} prefetch={false}>
        <Glyph name="store" /><span>{other.shop.name}</span><small>{other.problem.text}</small><Glyph name="chevron-right" /></Link>)}
      {!others.length && <p className={pane.muted}>No other shop on this page has this.</p>}
    </section>
    {countsOnly}
    <Onward problem={problem} snapshot={snapshot} />
  </Pane>;
}

function ImprovePane({ view, topic, snapshot }: { view: PilotsView; topic: string; snapshot: MapSnapshot }) {
  const card: Improvement | undefined = view.improve.find(entry => entry.topic === topic);
  const rows = view.tiles.filter(tile => tile.shop.kind === "real").flatMap(tile => problemsOf(tile).filter(problem => improveTopic(problem.topic) === topic).map(problem => ({ shop: tile.shop, problem })));
  if (!card || !rows.length) return <Pane label="Worth improving" icon="circle-check" small="Pilots" title="No longer on the page">
    <p>No shop had this in the app’s newest counts.</p></Pane>;
  const first = rows[0].problem, pilot = view.tiles.filter(tile => tile.shop.kind === "real"), counted = pilot.filter(tile => tile.state === "ready");
  return <Pane label="Worth improving" icon={card.column === "failing" ? "triangle-alert" : "circle-help"} tone={card.column === "failing" ? "warn" : undefined}
    small={"Worth improving · " + columnName[card.column]} title={card.title}>
    <span className={pane.label}>What it is</span>
    <p>{first.what}</p>
    <dl className={pane.status} aria-label="How widespread"><div><dt>Shops</dt><dd>{card.shops.length} of {counted.length}{counted.length < pilot.length ? " that have counts" : ""}</dd></div></dl>
    <section className={pane.section} aria-label="Shops with this">
      <div className={pane.heading}><h2>Shops with this</h2></div>
      {rows.map(row => <Link key={row.shop.id + row.problem.topic} className={pane.row} href={href({ shop: row.shop.id, problem: row.problem.topic })} prefetch={false}>
        <Glyph name="store" /><span>{row.shop.name}</span><small>{row.problem.text}</small><Glyph name="chevron-right" /></Link>)}
    </section>
    {countsOnly}
    <Onward problem={first} snapshot={snapshot} />
  </Pane>;
}

// ------------------------------------------------------------------ Shops and the link

const linkWords = (link: AppLink, now: number): [string, string] => {
  if (link.state === "no_key") return ["No key yet", "The app sends nothing until a founder makes a key here and adds it to the app’s settings."];
  if (link.state === "never") return ["The app has not used the key yet", "It starts once the key is in the app’s settings and the app has been released with this link in it."];
  if (link.state === "asked") return ["Waiting for the first counts", "The app asked for the list of shops " + timeWords(link.askedAt!, now) + ". Counts follow once a shop is listed."];
  if (link.state === "failing") return ["The app’s last try failed", link.problem ?? "The app reported a problem."];
  if (link.state === "late") return ["The app has stopped sending", "Counts are due every hour. The app may be down, or its timer may be off."];
  return ["Working", "The app sends new counts once an hour."];
};

function useSave(saved: (value: Record<string, unknown>) => void) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const run = (body: Record<string, unknown>) => { setBusy(true); setProblem(null); send(body).then(saved, error => setProblem((error as Error).message)).finally(() => setBusy(false)); };
  return { busy, problem, run };
}

function SetupPane({ view, shop, now, reload }: { view: PilotsView; shop: string | null; now: number; reload: () => void }) {
  const editing = shop === "new" ? null : view.tiles.find(tile => tile.shop.id === shop)?.shop;
  const [heading, text] = linkWords(view.link, now);
  const when = (at: string | null) => at ? timeWords(at, now) : "Never";
  if (shop === "new" || editing) return <Pane label="A shop" icon="store" small="Pilots" title={editing ? "Change " + editing.name : "Add a shop"}>
    <ShopForm shop={editing ?? null} today={indiaDay(now)} reload={reload} sample={view.sample} />
  </Pane>;
  return <Pane label="Shops and link" icon="settings" small="Pilots" title="Shops and link">
    <span className={pane.label}>The link to the app</span>
    <p><strong>{heading}.</strong> {text}</p>
    <dl className={pane.status} aria-label="The link to the app">
      <div><dt>Counts last arrived</dt><dd>{when(view.link.reportedAt)}</dd></div>
      <div><dt>App last asked for the shops</dt><dd>{when(view.link.askedAt)}</dd></div>
      {view.link.failedAt && <div><dt>Last failed try</dt><dd>{when(view.link.failedAt)}</dd></div>}
      <div><dt>Key made</dt><dd>{when(view.link.keyMadeAt)}</dd></div>
    </dl>
    <KeyMaker has={view.link.state !== "no_key"} reload={reload} />
    {view.unread.length > 0 && <section className={pane.section} aria-label="Not read this time">
      <div className={pane.heading}><h2>Not read this time</h2></div>
      <p className={pane.muted}>What is missing is unknown, not zero.</p>
      <ul className={styles.lines}>{view.unread.map(line => <li key={line.label}><span>{line.label}</span><small>{line.value}</small></li>)}</ul>
    </section>}
    <section className={pane.section} aria-label="Shops">
      <div className={pane.heading}><h2>Shops</h2><Link className={pane.text} href={setupHref("new")} prefetch={false}><Glyph name="plus" />Add a shop</Link></div>
      {view.tiles.map(tile => <Link key={tile.shop.id} className={pane.row} href={setupHref(tile.shop.id)} prefetch={false}>
        <Glyph name="store" /><span>{tile.shop.name}</span><small>{tile.shop.kind === "test" ? "Our test business" : tile.day}</small><Glyph name="chevron-right" /></Link>)}
      {!view.tiles.length && <p className={pane.muted}>No shops yet.</p>}
    </section>
    {countsOnly}
  </Pane>;
}

/** Makes the one key the app calls HQ with. It is shown once: HQ keeps only what it needs to recognise it. */
function KeyMaker({ has, reload }: { has: boolean; reload: () => void }) {
  const [key, setKey] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [copied, setCopied] = useState<"" | "copied" | "failed">("");
  const { busy, problem, run } = useSave(value => { setKey(typeof value.key === "string" ? value.key : null); setConfirm(false); reload(); });
  if (key) return <div className={styles.key2} role="status">
    <strong>The new key</strong>
    <input readOnly value={key} aria-label="The new key" onFocus={event => event.currentTarget.select()} />
    <p>Copy it now. HQ does not keep it and cannot show it again. Put it in the merchant app’s Vercel settings as THREADFLO_HQ_PILOT_KEY, for Production, and nowhere else.</p>
    <div className={form.actions}>
      <button type="button" className={work.btn} data-primary onClick={() => void navigator.clipboard.writeText(key).then(() => setCopied("copied"), () => setCopied("failed"))}>{copied === "copied" ? "Copied" : "Copy the key"}</button>
      <button type="button" className={work.btn} onClick={() => setKey(null)}>Done</button>
    </div>
    {copied === "failed" && <p role="alert" className={form.problem}>Your browser blocked copying. Select the key and copy it by hand.</p>}
  </div>;
  return <div className={styles.keyRow}>
    {confirm ? <>
      <p>The key the app uses now stops working at once. The app sends nothing until the new key is in its settings.</p>
      <div className={form.actions}>
        <button type="button" className={work.btn} data-danger disabled={busy} onClick={() => run({ action: "key_make" })}>{busy ? "Making…" : "Make a new key"}</button>
        <button type="button" className={work.btn} onClick={() => setConfirm(false)}>Cancel</button>
      </div>
    </> : <button type="button" className={work.btn} disabled={busy} onClick={() => has ? setConfirm(true) : run({ action: "key_make" })}><Glyph name="key-round" />{busy ? "Making…" : has ? "Make a new key" : "Make a key"}</button>}
    {problem && <p role="alert" className={form.problem}>{problem}</p>}
  </div>;
}

function ShopForm({ shop, today, reload, sample }: { shop: Shop | null; today: string; reload: () => void; sample: boolean }) {
  const router = useRouter();
  // Back to the page once it is saved: the tile shows the change.
  const { busy, problem, run } = useSave(() => { reload(); router.push(pilotsUrl); });
  const [kind, setKind] = useState(shop?.kind ?? "real");
  const [confirm, setConfirm] = useState(false);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget), text = (name: string) => String(data.get(name) ?? "");
    run({ action: "shop_save", id: shop?.id, version: shop?.version, name: text("name"), business: text("business"), kind, startedOn: text("startedOn"), agreedOn: kind === "real" ? text("agreedOn") : "" });
  };
  return <form className={`${form.form} ${styles.form}`} onSubmit={submit} aria-label={shop ? "Change " + shop.name : "Add a shop"}>
    <label>Name<input name="name" required maxLength={40} defaultValue={shop?.name ?? ""} autoFocus />
      <small>What you call the shop. The app never sends a name.</small></label>
    <label>Business ID<input name="business" required maxLength={36} defaultValue={shop?.business ?? ""} placeholder="1a2b3c4d-1234-4abc-8def-1234567890ab" className={styles.mono} spellCheck={false} autoComplete="off" />
      <small>The shop’s ID in the app’s database: table businesses, column id. The app counts only the businesses listed here.</small></label>
    <fieldset><legend>What it is</legend>
      <div className={styles.kinds}>{shopKinds.map(value => <label key={value}><input type="radio" name="kind" value={value} checked={kind === value} onChange={() => setKind(value)} /><span>{shopKindLabel[value]}</span></label>)}</div></fieldset>
    <label>The pilot started on<input name="startedOn" type="date" required defaultValue={shop?.startedOn ?? today} /></label>
    {kind === "real" && <label>The shop agreed on<input name="agreedOn" type="date" required max={today} defaultValue={shop?.agreedOn ?? ""} />
      <small>The day the shop agreed that Threadflo may see these counts. Without it a shop cannot be added.</small></label>}
    {problem && <p role="alert" className={form.problem}>{problem}</p>}
    {sample && <p className={form.problem}>This is the design preview. Nothing is saved here.</p>}
    <div className={form.actions}>
      <button type="submit" className={work.btn} data-primary disabled={busy}>{busy ? "Saving…" : "Save"}</button>
      <Link className={work.btn} href={pilotsUrl} prefetch={false}>Cancel</Link>
      {shop && !confirm && <button type="button" className={work.btn} data-danger disabled={busy} onClick={() => setConfirm(true)}>Take off the page</button>}
    </div>
    {shop && confirm && <div className={styles.confirm}>
      <p>{shop.name} leaves this page, HQ removes its counts, and the app stops reading it at its next run.</p>
      <div className={form.actions}>
        <button type="button" className={work.btn} data-danger disabled={busy} onClick={() => run({ action: "shop_remove", id: shop.id })}>{busy ? "Removing…" : "Take it off"}</button>
        <button type="button" className={work.btn} onClick={() => setConfirm(false)}>Keep it</button>
      </div>
    </div>}
  </form>;
}

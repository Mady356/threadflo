"use client";

import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { JOURNEYS, journeyByComponent, type Journey } from "@/lib/living-map/journeys";
import { mapRoute } from "@/lib/living-map/component-workspace";
import { directoryFor, directoryKeys, directories, directoryUrl, detailUrl, journeyState, mapUrl, pathFor, todayUrl, workUrl, salesUrl, logisticsUrl, researchUrl, connectUrl, pilotsUrl } from "./journey-model";
import { Glyph } from "./journey-icon";
import type { MapSnapshot } from "./map-model";
import { SearchHq } from "./hq-search";
import styles from "./journey-map.module.css";

type Selection = ReturnType<typeof journeyState>;
export type Place = "today" | "sales" | "map" | "work" | "logistics" | "research" | "connect";
const places = [
  ["today", "Today", "sun", todayUrl],
  ["sales", "Sales", "store", salesUrl],
  ["map", "Map", "map", directoryUrl("modules")],
  ["work", "Work", "repeat-2", workUrl],
  ["logistics", "Logistics", "briefcase", logisticsUrl],
  ["research", "Research", "book-open", researchUrl],
];

function Tools({ id }: { id?: string }) {
  const menu = useRef<HTMLDetailsElement>(null);
  const scope = id ? "&component=" + encodeURIComponent(id) : "";
  return <details ref={menu} className={styles.tools} onKeyDown={event => {
    if (event.key === "Escape" && menu.current) {
      menu.current.open = false;
      menu.current.querySelector("summary")?.focus();
    }
  }} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget as Node)) event.currentTarget.open = false;
  }}>
    <summary>Tools</summary>
    <nav aria-label="Workspace tools" onClick={() => { if (menu.current) menu.current.open = false; }}>
      <Link href={mapRoute + "?catalog=1"} prefetch={false}>Component index</Link>
      <Link href={mapRoute + "?area=designs" + scope} prefetch={false}>Designs</Link>
      <Link href={mapRoute + "?area=audit"} prefetch={false}>Audit</Link>
      <Link href={mapRoute + "?area=relationships" + scope} prefetch={false}>Relationships</Link>
      <Link href={mapRoute + "?area=improvements" + scope} prefetch={false}>Improvements</Link>
      <Link href={mapRoute + "?area=history" + scope} prefetch={false}>History</Link>
      <Link href={mapRoute + "?area=connections"} prefetch={false}>Local readiness</Link>
      <Link href="/internal/control-room" prefetch={false}>Operations evidence</Link>
    </nav>
  </details>;
}

/** Where a page under the Map puts a few words at the right end of the tab bar (Pilots: the days its counts cover). */
export const PARTS_END = "hq-parts-end";

export function JourneyShell({ selection, place, detail, children, fixture, snapshot, waiting = 0, sales = 0, logistics = 0, pilots = false, split = false }: {
  selection: Selection; place: Place; detail?: string; children: ReactNode; fixture?: boolean; snapshot?: MapSnapshot | null;
  /** The Pilots page is on screen: the sixth tab beside the Map's five parts (Figma page 13, frame 125). */
  pilots?: boolean;
  /** The page on screen has a reading pane of its own open, laid out like an item's. */
  split?: boolean;
  /** What waits on a founder: Today's "Waiting on you". Shown beside Today wherever the founder is in HQ. */
  waiting?: number;
  /** WhatsApp chats that wait for a reply or a follow-up. Shown beside Sales. */
  sales?: number;
  /** Renewals, accounts and settings to look at. Shown beside Logistics. */
  logistics?: number;
}) {
  const founders = snapshot?.today?.founders ?? [];
  const map = place === "map";
  const item = detail ? journeyByComponent[detail] : undefined;
  const group = item ? directoryFor(item.id) : selection.group;
  // The path ends at the open item. With nothing open it ends at the branch on screen.
  const path = !map || pilots ? [] : pathFor(item && item.id !== group ? item.id : selection.parent.id);
  const shell = useRef<HTMLDivElement>(null);
  const previous = useRef(detail);
  useEffect(() => {
    if (previous.current && !detail && map) {
      const prior = journeyByComponent[previous.current];
      const node = prior && Array.from(shell.current?.querySelectorAll<HTMLElement>("[data-branch],[data-child]") ?? [])
        .find(el => el.dataset.branch === prior.id || el.dataset.child === prior.id);
      (node || shell.current?.querySelector<HTMLElement>("[data-detail]"))?.focus({ preventScroll: true });
    }
    previous.current = detail;
  }, [detail, map]);
  // On a phone the tabs scroll sideways. The one on screen is brought into view.
  const tabs = useRef<HTMLElement>(null);
  useEffect(() => {
    const nav = tabs.current, current = nav?.querySelector<HTMLElement>("[aria-current]");
    if (!nav || !current) return;
    const box = nav.getBoundingClientRect(), tab = current.getBoundingClientRect();
    if (tab.right > box.right) nav.scrollLeft += tab.right - box.right + 3;
    else if (tab.left < box.left) nav.scrollLeft -= box.left - tab.left + 3;
  }, [group, pilots, map]);
  const crumbs = path.map((id, i) => {
    const entry = JOURNEYS[id];
    const label = i ? entry.name : directories[group].name;
    const url = i ? mapUrl(entry) : directoryUrl(group);
    return <span key={id}><Glyph name="chevron-right" />
      {i === path.length - 1 && (i === 0 || id === item?.id)
        ? <strong aria-current="page">{label}</strong>
        : <Link prefetch={false} href={url}>{label}</Link>}
    </span>;
  });

  return <div ref={shell} className={styles.shell} data-split={Boolean(detail) || split}>
    <header className={styles.top}>
      <Link href={todayUrl} className={styles.brand} prefetch={false}><strong>threadflo</strong><span>HQ</span></Link>
      <nav aria-label="Threadflo HQ">{places.map(([key, label, icon, url]) =>
        <Link key={key} href={url} prefetch={false} aria-current={key === place ? "page" : undefined}>
          <Glyph name={icon} />{label}
          {key === "today" && waiting > 0 && <span className={styles.count} data-waiting={waiting}
            aria-label={waiting === 1 ? "1 thing waits on you" : waiting + " things wait on you"}>{waiting > 99 ? "99+" : waiting}</span>}
          {key === "sales" && sales > 0 && <span className={styles.count} data-waiting={sales}
            aria-label={sales === 1 ? "1 WhatsApp chat waits" : sales + " WhatsApp chats wait"}>{sales > 99 ? "99+" : sales}</span>}
          {key === "logistics" && logistics > 0 && <span className={styles.count} data-waiting={logistics}
            aria-label={logistics === 1 ? "1 thing to look at" : logistics + " things to look at"}>{logistics > 99 ? "99+" : logistics}</span>}
        </Link>)}</nav>
      {fixture && <span className={styles.tag}>Sample data</span>}
      <div className={styles.aside}>
        <SearchHq snapshot={snapshot ?? null} />
        <Link href={connectUrl} className={styles.connect} prefetch={false} aria-current={place === "connect" ? "page" : undefined}><Glyph name="plug" /><span>Connections</span></Link>
        {founders.length > 0 && <ul className={styles.people} aria-label="Founders">{founders.map((founder, index) =>
          <li key={index} aria-label={founder.name} title={founder.name}>{founder.name[0].toUpperCase()}</li>)}</ul>}
        <Tools id={detail} />
      </div>
    </header>
    <div className={styles.room}>
      {map && <div className={styles.parts}>
        <nav ref={tabs} aria-label="Map directories">{directoryKeys.map(key =>
          <Link key={key} href={directoryUrl(key)} prefetch={false} aria-current={!pilots && key === group ? "page" : undefined}>
            {directories[key].name}
          </Link>)}
          <Link href={pilotsUrl} prefetch={false} aria-current={pilots ? "page" : undefined}>Pilots</Link></nav>
        <nav aria-label="Component path">
          <Link href={directoryUrl("modules")} prefetch={false}>Map</Link>
          {pilots ? <span><Glyph name="chevron-right" /><strong aria-current="page">Pilots</strong></span> : crumbs}
          {!pilots && item?.id === "modules" && <span><Glyph name="chevron-right" /><strong>Product goal</strong></span>}
        </nav>
        <div id={PARTS_END} className={styles.partsEnd} />
      </div>}
      {children}
    </div>
  </div>;
}

type Point = { x: number; y: number };
type Wire = { start: Point; end: Point; active: boolean; future: boolean };
const trunks: Record<string, string> = { modules: "Threadflo app" };
function Wires({ focus, childrenKey, leaf }: {
  focus: string; childrenKey: string; leaf?: string;
}) {
  const canvasRef = useRef<SVGSVGElement>(null);
  const [lines, setLines] = useState<Wire[]>([]);
  useLayoutEffect(() => {
    const map = canvasRef.current?.parentElement;
    if (!map) return;
    const trunk = map.querySelector<HTMLElement>("[data-trunk]");
    const branches = Array.from(map.querySelectorAll<HTMLElement>("[data-branch]"));
    const selected = branches.find(el => el.dataset.branch === focus);
    const children = Array.from(map.querySelectorAll<HTMLElement>("[data-child]"));
    if (!selected) return;
    function draw() {
      if (!map || !selected) return;
      const canvas = map.getBoundingClientRect();
      function anchor(node: HTMLElement, side: "left" | "right") {
        const box = node.getBoundingClientRect();
        return { x: box[side] - canvas.left, y: box.top + box.height / 2 - canvas.top };
      }
      const connectors: Wire[] = [];
      if (trunk && trunk.offsetWidth) {
        for (const node of branches) connectors.push({ start: anchor(trunk, "right"), end: anchor(node, "left"),
          active: node === selected, future: node.dataset.future === "true" && node !== selected });
      }
      for (const child of children) connectors.push({
        start: anchor(selected, "right"), end: anchor(child, "left"), active: !leaf || leaf === child.dataset.child, future: false,
      });
      setLines(connectors.sort((a, b) => Number(a.active) - Number(b.active)));
    }
    draw();
    const observer = new ResizeObserver(draw);
    [map, ...branches, ...children].forEach(node => observer.observe(node));
    return () => observer.disconnect();
  }, [focus, childrenKey, leaf]);
  return <svg ref={canvasRef} data-wires aria-hidden="true" className={styles.wires}>
    {lines.map(({ start, end, active, future }, i) => {
      const dx = (end.x - start.x) * .54;
      return <g key={i} data-active={active}><path strokeDasharray={future ? "4 4" : undefined}
        d={`M ${start.x} ${start.y} C ${start.x + dx} ${start.y} ${end.x - dx} ${end.y} ${end.x} ${end.y}`} />
        {active && <circle cx={start.x} cy={start.y} r={3} />}</g>;
    })}
  </svg>;
}

const flows = new Set(["newpurchase", "supplierreturn", "transfers", "jobreceive", "sell", "orders", "exchanges"]);

export function JourneyMap({ selection, snapshot, detail }: { selection: Selection; snapshot: MapSnapshot; detail?: string }) {
  const { parent, focus } = selection;
  const registered = new Set(snapshot.registry.components.map(item => item.id));
  const children = (item: Journey) => item.kids.map(id => JOURNEYS[id]).filter(k => registered.has(k.componentId));
  const siblings = children(parent);
  const next = children(focus);
  const leaf = next.find(node => node.id === detail);
  const top = directoryKeys.some(key => key === parent.id);
  const goal = snapshot.itemGoals?.[focus.componentId];
  // "Goal needed" stops showing once a founder has approved a goal for the item.
  const badge = (item: Journey) => item.goal === null && snapshot.itemGoals?.[item.componentId]?.revision ? "" : item.badge;
  const score = snapshot.assessments?.[focus.componentId];
  if (!registered.has(focus.componentId)) return <p role="status">This branch is unavailable.</p>;
  return <section className={styles.view} aria-label="Journey map">
    <div className={styles.land} data-many={siblings.length > 5}>
      <Wires focus={focus.id} leaf={leaf?.id} childrenKey={siblings.concat(next).map(k => k.id).join(",")} />
      {!registered.has(parent.componentId) ? <strong className={styles.trunk} data-trunk>{parent.name}</strong>
        : <Link prefetch={false} className={styles.trunk} data-trunk aria-current={parent.id === detail ? "true" : undefined} href={top ? detailUrl(parent) : mapUrl(parent)}>
          {!top && <Glyph name="arrow-left" />}{trunks[parent.id] ?? parent.name}</Link>}
      <div className={styles.stack}>
        {siblings.map(item => <Link prefetch={false} className={styles.node} key={item.id}
          data-branch={item.id} data-via={item.id === focus.id && !!leaf} data-future={item.badge === "Unfinished" || item.badge === "Planned" || undefined}
          aria-current={item.id === (detail || focus.id) ? "true" : undefined} href={detailUrl(item)}>
          <Glyph name={item.icon} /><span>{item.name}{badge(item) && <small>{badge(item)}</small>}</span>
        </Link>)}
      </div>
      <div className={styles.stack} data-next>
        {next.map((child, index) => <Link key={child.id} prefetch={false}
          className={styles.node} data-child={child.id} aria-current={child.id === detail ? "true" : undefined} href={detailUrl(child)}>
          {!detail && flows.has(focus.id) ? <span className={styles.number}>{String(index + 1).padStart(2, "0")}</span> : <Glyph name={child.icon} />}
          <span>{child.name}</span><Glyph name="chevron-right" />
        </Link>)}
      </div>
    </div>
    {!detail && <div className={styles.focus} aria-live="polite">
      <h2>{focus.name}<span>· {goal?.revision ? "Approved goal" : "Goal"}{score && " · " + score.assessment.score + "/5"}</span></h2>
      <p>{goal?.revision ? goal.text : focus.goal ?? "No goal written yet."}</p>
      <Link prefetch={false} data-detail={focus.id} href={detailUrl(focus)} aria-label={"Details for " + focus.name}>
        Details <Glyph name="arrow-up-right" /></Link>
    </div>}
  </section>;
}

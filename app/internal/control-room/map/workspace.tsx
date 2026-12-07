"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useDeferredValue, useEffect, useState } from "react";
import { containsOrigin, mapHref, mapRoute, type Component, type ComponentOrigin } from "@/lib/living-map/component-workspace";
import type { ComponentGoal } from "@/lib/living-map/component-workspace-server";
import { formatTime, label } from "../control-room-model";
import { originHref } from "../linked-engineering";
import { goalHref } from "../goals/workspace-location";
import { ComponentInspector, ComponentKnowledge, GoalCard, Reference, inspectorTabs } from "./inspector";
import { activeGoal, goalGroup, implementationLabel, verificationLabel, type Area, type Inspector, type MapSnapshot } from "./map-model";
import { FounderReadiness } from "./founder-readiness";
import { ScopedSessionPanel, SessionIndex } from "./scoped-sessions";
import styles from "./workspace.module.css";

const areas: readonly { id: Area; name: string; subtitle: string }[] = [
  { id: "map", name: "Map", subtitle: "Explore what exists, what is verified and what needs attention." },
  { id: "improvements", name: "Improvements", subtitle: "Findings, investigations and engineering goals." },
  { id: "history", name: "History", subtitle: "Changes, decisions and revision-bound results." },
];
const productOrder = ["purchase", "inventory", "production", "sales", "masters", "vision", "intelligence", "bridge", "accounting", "observability"]
  .map(id => "module:" + id);
const attention = (component: Component, snapshot: MapSnapshot) =>
  component.status !== "implemented" || component.state !== "verified" ||
  snapshot.registry.findings.some(finding => component.findings.includes(finding.id) && finding.status !== "resolved");

export function LivingMapWorkspace() {
  const params = useSearchParams();
  const [data, setData] = useState<MapSnapshot | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [loadState, setLoadState] = useState("loading");
  const [query, setQuery] = useState("");
  const search = useDeferredValue(query.trim().toLowerCase());
  const [list, setList] = useState(false);
  const [attentionOnly, setAttention] = useState(false);
  const [historyScope, setHistoryScope] = useState(false);
  const [compactBrowse, setCompactBrowse] = useState(false);
  const area = areas.find(item => item.id === params.get("area")) ?? areas[0];
  const requestedId = params.get("component");
  const session = params.get("session");
  const selectedId = requestedId ?? "module:observability";
  const component = data?.registry.components.find(item => item.id === selectedId);
  const view = inspectorTabs.find(tab => tab.id === params.get("inspector"))?.id ?? "overview";
  const parent = data?.registry.edges.find(edge => edge.kind === "belongs_to" && edge.from === selectedId)?.to;
  const group = data?.registry.components.find(item => item.id === (params.get("group") ?? parent));

  useEffect(() => {
    const request = new AbortController();
    fetch("/api/internal/living-map/workspace", { cache: "no-store", signal: request.signal }).then(async response => {
      if (!response.ok) throw new Error(response.status === 404 ? "denied" : "unavailable");
      const result = await response.json();
      if (!request.signal.aborted) { setData(result); setLoadState("ready"); }
    }).catch(error => {
      if (request.signal.aborted) return;
      if (error.message === "denied") setData(null);
      setLoadState(error.message === "denied" ? "denied" : "unavailable");
    });
    return () => request.abort();
  }, [refresh]);

  function navigate(id: string, nextArea = area.id, nextTab = view, nextGroup = group?.id) {
    const href = mapHref(id, nextArea, nextTab) + (nextGroup ? "&group=" + encodeURIComponent(nextGroup) : "");
    if (location.pathname + location.search !== href) window.history.pushState(null, "", href);
  }

  const select = (id: string) => {
    setCompactBrowse(false);
    const container = data?.registry.edges.find(edge => edge.kind === "belongs_to" && edge.from === id)?.to;
    navigate(id, area.id, view, group?.id === id ? id : container ?? "");
  };
  const goals = data?.work.goals ?? [];
  const relevant = component ? goals.filter(goal => containsOrigin(component, goal.origin)) : [];
  const primary = area.id === "history" ? "Open map" : "Prepare scoped work";
  const root = data?.registry.components.filter(item => item.kind === "module") ?? [];
  const sorted = [...root].sort((a, b) => {
    const order = (id: string) => productOrder.includes(id) ? productOrder.indexOf(id) : productOrder.length;
    return order(a.id) - order(b.id) || a.name.localeCompare(b.name);
  });
  const choices = !data ? [] : group ? data.registry.components.filter(item =>
    data.registry.edges.some(edge => edge.kind === "belongs_to" && edge.from === item.id && edge.to === group.id))
    : search || list ? data.registry.components : sorted;
  const visible = choices.filter(item => (!attentionOnly || attention(item, data!)) &&
    (!search || [item.name, item.summary, item.id].some(text => text.toLowerCase().includes(search))));
  const listLayout = list || Boolean(search) || Boolean(group) || attentionOnly || visible.length > 11;

  return <main className={styles.workspace}>
    <div className={styles.shell}>
      <aside className={styles.rail}>
        <Link className={styles.brand} href="/internal/control-room" prefetch={false}>threadflo<small>Control Room</small></Link>
        <nav aria-label="Living Map areas">
          {areas.map(item => <button key={item.id} type="button" aria-current={item.id === area.id ? "page" : undefined}
            onClick={() => navigate(selectedId, item.id, view === "notes" ? "overview" : view)}>{item.name}</button>)}
        </nav>
        <div className={styles.railEnd}>Private workspace</div>
      </aside>
      <div className={styles.content}>
        <header className={styles.header}>
          <div><h1>{session ? "Scoped session" : area.id === "map" ? "Living Map" : area.name}</h1>
            <p>{area.id === "map" && component ? "System / " + component.name : area.subtitle}</p></div>
          {!session && <div className={styles.controls}>
            <button type="button" onClick={() => { setLoadState("loading"); setRefresh(value => value + 1); }}>Refresh</button>
            <button type="button" className={styles.primary} disabled={!component}
              onClick={() => area.id === "history" ? navigate(selectedId, "map") : navigate(selectedId, area.id, "work")}>{primary}</button>
          </div>}
        </header>
        {loadState !== "ready" && <p className={styles.status} role="status">
          {loadState === "loading" ? data ? "Refreshing. Displaying the last snapshot." : "Loading Living Map…"
            : loadState === "denied" ? "Operator access is required." : data ? "Refresh failed. The displayed workspace is stale." : "Living Map is unavailable."}
        </p>}
        {data && <FounderReadiness component={component} version={refresh} />}
        {data && session ? component && data.notesAllowed
          ? <ScopedSessionPanel key={session} selection={session} selected={component} components={data.registry.components} />
          : <p role="status" className={styles.status}>Founder access and a registered component are required.</p>
          : data && <div className={styles.columns}>
          <section className={styles.canvas} aria-label={area.id === "map" ? "Component map" : area.name}>
            {view === "notes" && component
              ? <ComponentKnowledge component={component} snapshot={data} goals={relevant} />
              : area.id === "map" && <>
              <button className={styles.compactBrowse} type="button" aria-expanded={compactBrowse || !component}
                onClick={() => setCompactBrowse(value => !value)}>{compactBrowse ? "Hide components" : "Browse components"}</button>
              <div className={styles.mapBody} data-compact-open={compactBrowse || !component}>
              <div className={styles.tools}>
                {group && <button onClick={() => navigate(group.id, "map", view, "")}>All product areas</button>}
                <div className={styles.segment} role="group" aria-label="Component view">
                  <button type="button" aria-pressed={!list} onClick={() => setList(false)}>Map</button>
                  <button type="button" aria-pressed={list} onClick={() => setList(true)}>List</button>
                </div>
                <label className={styles.search}><span>Search components</span><input type="search" placeholder="Search components"
                  value={query} onChange={event => setQuery(event.target.value)} /></label>
                <label className={styles.attention}><input type="checkbox" checked={attentionOnly} onChange={event => setAttention(event.target.checked)} /> Needs attention</label>
              </div>
              <div className={styles.mapHeading}>
                <div><h2>{group?.name ?? (search ? "Search results" : list ? "Registered components" : "App components")}</h2>
                  <p>{visible.length} {visible.length === 1 ? "component" : "components"}</p></div>
                {component && data.registry.edges.some(edge => edge.kind === "belongs_to" && edge.to === component.id) &&
                  <button type="button" onClick={() => navigate(component.id, "map", view, component.id)}>Explore workflows</button>}
              </div>
              {!visible.length ? <p className={styles.notice}>No components match this view.</p>
                : <ComponentLayout components={visible} selected={selectedId} snapshot={data} goals={goals}
                  list={listLayout} select={select} />}
              <p className={styles.caption}>Direct dependencies are highlighted for the selected component.</p>
              </div>
            </>}
            {area.id === "improvements" && view !== "notes" && <>
              {data.notesAllowed && <SessionIndex area="improvements" />}
              <Improvements data={data} component={component} select={select} />
            </>}
            {area.id === "history" && view !== "notes" && <>
              <div className={styles.controls}>
                <button type="button" aria-pressed={!historyScope} onClick={() => setHistoryScope(false)}>All activity</button>
                <button type="button" disabled={!component} aria-pressed={historyScope}
                  onClick={() => setHistoryScope(true)}>{component?.name ?? "Selected component"}</button>
              </div>
              <h2>Recorded changes and evidence</h2>
              {data.notesAllowed && <SessionIndex key={historyScope ? component?.id : "all"} area="history" component={historyScope ? component?.id : undefined} />}
              {!data.work.available && <p>Local founder access and the available ledger are required for engineering history.</p>}
              {data.work.available && (historyScope ? relevant : goals).length === 0 && <p>No recorded engineering activity in this view.</p>}
              {(historyScope ? relevant : goals).map(goal => {
                const parent = componentFor(data, goal.origin, component);
                return <HistoryGoal key={goal.id} goal={goal} component={parent} select={select} />;
              })}
              {data.registry.decisions.map(decision => <article className={styles.card} key={decision.id}>
                <h3><Reference reference={decision.reference} revision={null}>{decision.title}</Reference></h3>
                <p className={styles.meta}>{decision.id} · {decision.revision} · Approved Brain direction</p>
                <p>{decision.rationale}</p>
              </article>)}
              <p className={styles.caption}>Historical receipts keep their original source, scope and environment.</p>
            </>}
          </section>
          {component ? <ComponentInspector key={component.id} component={component} active={view}
            setTab={tab => navigate(component.id, area.id, tab)} snapshot={data} goals={relevant} select={select} />
            : <aside className={styles.inspector} aria-label="Component inspector">
              <h2>Component unavailable</h2><p>This ID does not resolve to a registry record.</p>
              <Link href={mapRoute}>Open registered components</Link>
            </aside>}
        </div>}
      </div>
    </div>
  </main>;
}

function ComponentLayout({ components, selected, snapshot, goals, list, select }: {
  components: Component[]; selected: string; snapshot: MapSnapshot; goals: ComponentGoal[]; list: boolean; select: (id: string) => void;
}) {
  const connected = new Set(snapshot.registry.edges.filter(edge => edge.kind === "depends_on" && edge.from === selected).map(edge => edge.to));
  const rows = list ? [] : [components.slice(0, 4), components.slice(4, 7), components.slice(7)].filter(row => row.length);
  const placements = rows.flatMap((row, y) => row.map((component, x) =>
    ({ component, x: row.length === 4 ? (x + .5) * 25 : (x + 1) * 100 / (row.length + 1), y: 13 + y * 33 })));
  const indexes = new Map(placements.map(item => [item.component.id, item]));
  const edges = list ? [] : snapshot.registry.edges.filter(edge => edge.kind === "depends_on" && indexes.has(edge.from) && indexes.has(edge.to));
  const tile = (component: Component, placement?: { x: number; y: number }) => {
    const hasWork = goals.some(goal => activeGoal(goal) && containsOrigin(component, goal.origin));
    return <button key={component.id} type="button" className={styles.node} aria-current={component.id === selected ? "true" : undefined}
      data-dependency={connected.has(component.id) || undefined} data-component={component.id}
      style={placement ? { "--node-x": placement.x + "%", "--node-y": placement.y + "%" } as React.CSSProperties : undefined}
      onClick={() => select(component.id)}>
      <strong>{component.name}</strong><span>{component.summary}</span>
      <small>{implementationLabel(component)} · {verificationLabel[component.state]}</small>
      {hasWork && <small className={styles.signal}>Active engineering work</small>}
      {connected.has(component.id) && <small className={styles.signal}>Direct dependency</small>}
    </button>;
  };
  if (list) return <div className={styles.list}>{components.map(item => tile(item))}</div>;
  return <div className={styles.graph} data-mode="map">
    {edges.length > 0 && <svg className={styles.edges} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      {edges.map(edge => {
        const from = indexes.get(edge.from)!;
        const to = indexes.get(edge.to)!;
        return <line key={edge.from + edge.to} x1={from.x} x2={to.x} y1={from.y} y2={to.y}
          className={edge.from === selected ? styles.activeEdge : undefined} vectorEffect="non-scaling-stroke" />;
      })}
    </svg>}
    {placements.map(item => tile(item.component, item))}
  </div>;
}

function componentFor(data: MapSnapshot, origin: ComponentOrigin, current?: Component) {
  if (current && containsOrigin(current, origin)) return current;
  return data.registry.components.find(item => item.kind === "module" && containsOrigin(item, origin))
    ?? data.registry.components.find(item => containsOrigin(item, origin));
}

function Improvements({ data, component, select }: { data: MapSnapshot; component?: Component; select: (id: string) => void }) {
  const [filter, setFilter] = useState(false);
  const match = (origin: ComponentOrigin) => !filter || Boolean(component && containsOrigin(component, origin));
  const goals = data.work.goals.filter(goal => match(goal.origin));
  const findings = data.registry.findings.filter(item => item.status !== "resolved" && match({ kind: "finding", id: item.id }));
  const investigations = data.registry.investigations.filter(item => match({ kind: "investigation", id: item.id }));
  const approvals = new Set(data.registry.approvals.map(item => item.finding));
  function inspect(origin: ComponentOrigin) {
    const target = componentFor(data, origin, component);
    return target ? <button type="button" onClick={() => select(target.id)}>{target.name}</button> : <small>Component mapping unavailable</small>;
  }
  return <>
    <div className={styles.controls}>
      <button type="button" aria-pressed={!filter} onClick={() => setFilter(false)}>All components</button>
      <button type="button" aria-pressed={filter} disabled={!component} onClick={() => setFilter(true)}>{component?.name ?? "Selected component"}</button>
    </div>
    {!data.work.available && <p className={styles.caption}>Linked goals require the local founder workspace. Repository findings remain available.</p>}
    {["Needs attention", "In progress", "Ready for review", "Verified results", "Recorded work"].map(group => {
      const eligible = goals.filter(goal => goalGroup(goal) === group);
      const work = group === "Needs attention" ? findings.filter(item => !approvals.has(item.id))
        : group === "Ready for review" ? findings.filter(item => approvals.has(item.id)) : [];
      const reports = group === "Needs attention" ? investigations.filter(item => item.status !== "accepted")
        : group === "Recorded work" ? investigations.filter(item => item.status === "accepted") : [];
      return <section className={styles.queue} key={group}>
        <h2>{group}</h2>
        {!eligible.length && !work.length && !reports.length && <p>No records in this group.</p>}
        {eligible.map(goal => <div key={goal.id}>
          <GoalCard goal={goal} component={componentFor(data, goal.origin, component)?.id ?? ""} receipts={group === "Verified results"} />
          <div className={styles.rowAction}>{inspect(goal.origin)}</div>
        </div>)}
        {work.map(item => {
          const origin = { kind: "finding" as const, id: item.id };
          return <article className={styles.card} key={item.id}>
            <h3><Link href={originHref(origin)}>{item.id} · {item.summary}</Link></h3>
            <p className={styles.meta}>{item.severity} · {item.status} · {item.owner}{approvals.has(item.id) && " · Founder review"}</p>
            <p>{item.action}</p>{inspect(origin)}
          </article>;
        })}
        {reports.map(item => {
          const origin = { kind: "investigation" as const, id: item.id };
          return <article className={styles.card} key={item.id}><h3><Link href={originHref(origin)}>{item.id} · {item.title}</Link></h3>
            <p className={styles.meta}>{label(item.status)}</p><p>{item.summary}</p>{inspect(origin)}</article>;
        })}
      </section>;
    })}
  </>;
}

function HistoryGoal({ goal, component, select }: { goal: ComponentGoal; component?: Component; select: (id: string) => void }) {
  const { observation, origin, candidates, events } = goal.history;
  return <article className={styles.card}>
    <h3><Link href={goalHref(goal.id, component?.id)} prefetch={false}>{goal.objective}</Link></h3>
    <p className={styles.meta}>{goal.origin.id} · {label(goal.status)} · {goal.updatedAt ? formatTime(new Date(goal.updatedAt).toISOString()) : "Time unavailable"}</p>
    <div className={styles.controls}>
      {component && <button type="button" onClick={() => select(component.id)}>{component.name}</button>}
      <Link href={originHref(goal.origin)}>Open originating record</Link>
    </div>
    <details><summary>Evidence chain</summary>
      <ol className={styles.timeline}>
        {observation && <li><strong>Observation captured</strong><p>{formatTime(observation.at)} · {label(observation.state)} · {label(observation.environment)} · {label(observation.scope)}</p></li>}
        {origin && <li><strong>{goal.origin.id} captured</strong><p>{formatTime(origin.at)} · {label(origin.state)} · <code>{origin.revision}</code></p></li>}
        {events.map((event, index) => <li key={event.kind + event.at + index}>
          <strong>{event.summary}</strong><p>{formatTime(event.at)}{event.result && " · " + label(event.result)}
            {event.revision && <> · <code>{event.revision}</code></>}</p>
          {event.contract && <small>Contract <code>{event.contract}</code></small>}
          {event.artifact && <small>Artifact <code>{event.artifact}</code></small>}
        </li>)}
      </ol>
      {candidates.length > 0 && <details><summary>Candidate checks</summary><ul>{candidates.map((candidate, index) =>
        <li key={candidate.artifact + index}>{candidate.passed ? "Passed" : "Failed"} · {candidate.checkCount} checks
          {candidate.at && " · " + formatTime(candidate.at)} · Source <code>{candidate.revision}</code>
          <small>Artifact <code>{candidate.artifact}</code></small></li>)}</ul></details>}
    </details>
  </article>;
}

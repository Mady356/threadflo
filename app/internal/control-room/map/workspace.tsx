"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useDeferredValue, useEffect, useState } from "react";
import { containsOrigin, mapHref, mapRoute, type Component } from "@/lib/living-map/component-workspace";
import { ComponentInspector, ComponentKnowledge, inspectorTabs } from "./inspector";
import { type Area, type Inspector, type MapSnapshot, areaName } from "./map-model";
import { FounderReadiness } from "./founder-readiness";
import { ScopedSessionPanel } from "./scoped-sessions";
import { ActivityWorkspace } from "./activity";
import { newGoalHref } from "../goals/workspace-location";
import styles from "./workspace.module.css";

const areas = [
  { id: "map", name: "Map", subtitle: "Your system at a glance" },
  { id: "improvements", name: "Improvements", subtitle: "Work that needs a decision or review" },
  { id: "history", name: "History", subtitle: "Decisions, changes and verified results" },
  { id: "connections", name: "Workspace connections", subtitle: "Private settings and readiness" },
] as const;

const productOrder = ["purchase", "inventory", "production", "sales", "masters", "vision", "intelligence", "bridge", "accounting", "observability"];
const summaries: Record<string, string> = {
  purchase: "Supplier to stock", inventory: "Pieces and movement", production: "Job work, issue and receive",
  sales: "Order to fulfilment", masters: "Products and relationships", vision: "Capture and matching",
  intelligence: "Evidence and advice", bridge: "Desktop connections", accounting: "Entries and reconciliation",
  observability: "System evidence and checks",
};

export function LivingMapWorkspace() {
  const params = useSearchParams();
  const [data, setData] = useState<MapSnapshot | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [loadState, setLoadState] = useState("loading");
  const [query, setQuery] = useState("");
  const [mobileSearch, setMobileSearch] = useState(false);
  const search = useDeferredValue(query.trim().toLowerCase());
  const area = areas.find(item => item.id === params.get("area")) ?? areas[0];
  const requestedId = params.get("component");
  const session = params.get("session");
  const component = data?.registry.components.find(item => item.id === requestedId);
  const view = inspectorTabs.find(tab => tab.id === params.get("inspector"))?.id ?? "overview";
  const group = data?.registry.components.find(item => item.id === params.get("group"));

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

  function go(href: string) {
    if (location.pathname + location.search + location.hash !== href) window.history.pushState(null, "", href);
  }

  function areaHref(target: Area) {
    if (target === "map") return mapRoute;
    const query = new URLSearchParams({ area: target });
    if (component && target !== "connections") query.set("component", component.id);
    return mapRoute + "?" + query;
  }

  function select(id: string, tab: Inspector = "overview", within = "") {
    go(mapHref(id, "map", tab) + (within ? "&group=" + encodeURIComponent(within) : ""));
    window.scrollTo(0, 0);
  }

  function browseAll() { setQuery(""); setMobileSearch(false); go(mapRoute); }
  const goals = data?.work.goals ?? [];
  const relevant = component ? goals.filter(goal => containsOrigin(component, goal.origin)) : [];
  const nodes = data?.registry.components ?? [];
  const edges = data?.registry.edges ?? [];
  const roots = productOrder.flatMap(id => nodes.find(item => item.kind === "module" && item.id === "module:" + id) ?? []);
  const choices = search ? nodes.filter(item => [areaName(item), item.summary, item.id, summaries[item.id.slice(7)] ?? ""]
    .some(value => value.toLowerCase().includes(search)))
    : group ? nodes.filter(item => edges.some(edge => edge.kind === "belongs_to" && edge.from === item.id && edge.to === group.id)) : roots;
  const notes = area.id === "map" && view === "notes" && component;
  const map = area.id === "map" && !session && !notes;
  const title = session ? "Engineering session" : notes ? "Notes & decisions" : map ? "Living Map" : area.name;
  const subtitle = session && component ? areaName(component) + " / Scoped work"
    : notes ? areaName(notes) + " / Shared context"
      : map && component ? "System / " + areaName(component) : area.subtitle;
  const activeNav = session ? "improvements" : area.id === "connections" ? "map" : area.id;

  return <main className={styles.workspace}>
    <div className={styles.shell}>
      <aside className={styles.rail} data-detail={Boolean(component && map)}>
        <div className={styles.brandRow}>
          <Link className={styles.brand} href="/internal/control-room" prefetch={false}>threadflo<small>Control Room</small></Link>
          <Link className={styles.mobilePrivate} href={areaHref("connections")} aria-label="Workspace connections" prefetch={false}>Private</Link>
        </div>
        <nav aria-label="Living Map areas">
          {areas.slice(0, 3).map(item => <Link key={item.id} href={areaHref(item.id)} prefetch={false}
            aria-current={item.id === activeNav ? "page" : undefined} onClick={() => setQuery("")}>{item.name}</Link>)}
        </nav>
        <div className={styles.railEnd}>
          <span>Private workspace</span>
          <Link href={areaHref("connections")} prefetch={false} aria-current={area.id === "connections" ? "page" : undefined}>Workspace connections ›</Link>
        </div>
      </aside>
      <div className={styles.content}>
        <header className={styles.header} data-mobile-map={map}>
          <div><h1>{title}</h1><p>{subtitle}</p></div>
          {area.id === "improvements" && data?.notesAllowed && !session &&
            <Link className={styles.primary} href={newGoalHref(component?.id)} prefetch={false}>New goal</Link>}
        </header>
        {loadState !== "ready" && <div className={styles.status} role="status">
          {loadState === "loading" ? data ? "Refreshing. Displaying the last snapshot." : "Loading Living Map…"
            : loadState === "denied" ? "Operator access is required." : data ? "Refresh failed. The displayed workspace is stale." : "Living Map is unavailable."}
          {loadState === "unavailable" && <button type="button" onClick={() => { setLoadState("loading"); setRefresh(value => value + 1); }}>Retry</button>}
        </div>}
        {data && (session ? component && data.notesAllowed
          ? <ScopedSessionPanel key={session} selection={session} selected={component} components={nodes} />
          : <p role="status" className={styles.status}>Founder access and a registered component are required.</p>
          : area.id === "connections" ? <FounderReadiness />
          : area.id !== "map" ? <ActivityWorkspace key={area.id} area={area.id} data={data} component={component}
            selected={params.get("record")} select={id => {
              const next = new URLSearchParams(params.toString());
              if (id) next.set("record", id);
              else next.delete("record");
              go(mapRoute + "?" + next);
            }} />
          : notes ? <ComponentKnowledge key={notes.id} component={notes} snapshot={data} goals={relevant} />
          : <div className={component ? styles.mapSelection : styles.mapOverview} data-selected={Boolean(component && !group)}>
            <section className={styles.mapCanvas} data-search-open={mobileSearch} aria-label="Component map">
              {component && <div className={styles.mapBack}>
                <button type="button" className={styles.textButton} onClick={browseAll}>‹ &nbsp;All areas</button>
                <AreaSearch value={query} change={setQuery} />
              </div>}
              <div className={styles.mapIntro}>
                <div><h2>{group ? areaName(group) : search ? "Search results" : "Your system"}</h2>
                  <p>{group ? "Browse components in this area." : component ? "Select any area to explore its current work."
                    : <><span>Explore Threadflo by area.</span><span className={styles.desktopOnly}> Select a component to see what matters.</span></>}</p>
                </div>
                {!component && <AreaSearch value={query} change={setQuery} />}
              </div>
              {!component && <div className={styles.mapCount}><span>{search ? "Registered components" : "Product areas"}</span>
                <span>{choices.length} {search ? "results" : "areas"}</span></div>}
              {requestedId && !component && <p role="status">This component is unavailable. Choose a registered area below.</p>}
              {choices.length ? <div className={styles.productGrid}>
                {choices.map(item => <button key={item.id} type="button" className={styles.node}
                  aria-current={item.id === component?.id ? "true" : undefined} data-component={item.id}
                  onClick={() => { setQuery(""); select(item.id); }}>
                  <strong>{areaName(item)}</strong>
                  <span>{component && item.id !== component.id && !group && !search ? "Explore area" : summaries[item.id.slice(7)] ?? item.summary}</span>
                  <b aria-hidden="true">›</b>
                </button>)}
              </div> : <p className={styles.notice}>No areas or components match this search.</p>}
              <p className={styles.caption}>{component ? "The map stays focused. Technical evidence lives in the selected area." :
                <><span className={styles.desktopOnly}>Choose an area to view its workflows, decisions and current work.</span><span className={styles.mobileOnly}>Select any area to view its details.</span></>}</p>
              {!component && <button className={styles.mobileSearch} type="button" aria-expanded={mobileSearch}
                onClick={() => { setMobileSearch(value => !value); setQuery(""); }}>
                {mobileSearch ? "Close search" : "Search all components"}
              </button>}
            </section>
            {component && <ComponentInspector key={component.id} component={component} active={view}
              setTab={tab => select(component.id, tab, group?.id)} snapshot={data} goals={relevant} select={id => select(id)}
              browseAll={browseAll} browseMembers={() => select(component.id, "overview", group?.id === component.id ? "" : component.id)} />}
          </div>)}
      </div>
    </div>
  </main>;
}

function AreaSearch({ value, change }: { value: string; change: (query: string) => void }) {
  return <label className={styles.search}><span>Search areas and components</span>
    <input type="search" placeholder="⌕ Search areas" value={value} onChange={event => change(event.target.value)} />
  </label>;
}

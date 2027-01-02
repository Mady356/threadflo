"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useDeferredValue, useEffect, useState } from "react";
import { containsOrigin, mapHref, mapRoute, type Component } from "@/lib/living-map/component-workspace";
import { ComponentInspector, ComponentKnowledge, inspectorTabs } from "./inspector";
import { DirectoryCard, DirectoryInspector, GoalProgressGuide } from "./directory";
import { companyGoal, directories, directoryItems, directoryOf, type Directory } from "./directory-model";
import { atlas, ROOT_ID, trail } from "@/lib/living-map/atlas";
import { JourneyShell, JourneyMap } from "./journey-map";
import { JourneyDetail } from "./journey-detail";
import { journeyState } from "./journey-model";
import { journeyByComponent } from "@/lib/living-map/journeys";
import { useReviewFeed } from "./github-changes";
import { Work } from "./overview";
import { Today } from "./today";
import { Logistics } from "./logistics";
import { Sales } from "./sales";
import { Research } from "./research";
import { Problems, problemsPane } from "./problems";
import { useWorkerQueue } from "./hq-work";
import { useWaitingBadge } from "./hq-notify";
import { attentionCount, logisticsCount, salesCount } from "@/lib/living-map/hq-today";
import { manifestoFor } from "@/lib/living-map/manifesto";
import { AtlasIndex } from "./atlas-index";
import { AtlasPage, explorerHref } from "./atlas-page";
import { KnowledgeDialog } from "./knowledge-dialog";
import { type Area, type Inspector, type MapSnapshot, areaName } from "./map-model";
import { FounderReadiness } from "./founder-readiness";
import { ScopedSessionPanel } from "./scoped-sessions";
import { Connections, connectionsHref } from "./connections";
import { Connect } from "./connect";
import { Gmail } from "./gmail";
import { ActivityWorkspace } from "./activity";
import { newGoalHref } from "../goals/workspace-location";
import styles from "./workspace.module.css";

const areas = [
  { id: "map", name: "Map", subtitle: "Your system at a glance" },
  { id: "improvements", name: "Improvements", subtitle: "Work that needs a decision or review" },
  { id: "history", name: "History", subtitle: "Decisions, changes and verified results" },
  { id: "connections", name: "Workspace connections", subtitle: "Private settings and readiness" },
  { id: "designs", name: "Designs", subtitle: "Figma frames and reviewed app captures" },
  { id: "audit", name: "Coverage audit", subtitle: "Implementation, verification and missing evidence" },
  { id: "relationships", name: "Connections", subtitle: "Living Map / Connections" },
] as const;

const directoryIds = Object.keys(directories) as Directory[];
const directoryHref = (directory: Directory) => mapRoute + "?catalog=1" + (directory === "products" ? "" : "&directory=" + directory);

export function LivingMapWorkspace() {
  const params = useSearchParams();
  const [data, setData] = useState<MapSnapshot | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [loadState, setLoadState] = useState("loading");
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [menu, setMenu] = useState(false);
  const [guide, setGuide] = useState(false);
  const search = useDeferredValue(query.trim().toLowerCase());
  const area = areas.find(item => item.id === params.get("area")) ?? areas[0];
  const requestedId = params.get("component");
  const session = params.get("session");
  const savedSession = session !== "new" ? session : null;
  const work = !session && params.get("area") === "work";
  const sales = !session && params.get("area") === "sales";
  const logistics = !session && params.get("area") === "logistics";
  const research = !session && params.get("area") === "research";
  const connect = !session && params.get("area") === "connect";
  const gmail = !session && params.get("area") === "gmail";
  // Problems is a tab of the Map, not a place of its own (Figma page 13, frame 131).
  const problems = !session && params.get("area") === "problems";
  // The HQ opens on Today. A part, branch, component or tool has to be named to leave it.
  const home = !["area", "component", "group", "catalog", "directory", "branch"].some(key => params.has(key));
  const inbox = !session && (params.get("area") === "overview" || home);
  const requestedFocus = params.get("focus");
  const focus = requestedFocus === "goal" || requestedFocus === "assessment" || requestedFocus === "audit" ? requestedFocus : undefined;
  const overview = requestedId === ROOT_ID;
  const directory = directoryIds.find(id => id === params.get("directory")) ?? directoryOf(requestedId ?? "");
  const directoryInfo = directories[directory];
  const component = data?.registry.components.find(item => item.id === requestedId);
  const view = inspectorTabs.find(tab => tab.id === params.get("inspector"))?.id ?? "overview";
  const group = data?.registry.components.find(item => item.id === params.get("group"));

  const onAccessChanged = useCallback(() => {
    setData(null);
    setLoadState("access_changed");
  }, []);

  useEffect(() => {
    const request = new AbortController();
    // A different founder may sign in while this tab is hidden. Clear the entire
    // inbox, including paged rows and engineering reviews, before revalidating.
    const resetInbox = () => {
      request.abort();
      setData(null);
      setLoadState("loading");
      if (document.visibilityState === "visible") setRefresh(value => value + 1);
    };
    if (inbox) {
      document.addEventListener("visibilitychange", resetInbox);
      setData(null);
      setLoadState("loading");
    }
    // Opening Today records the founder's visit, once. Every other load, and each refresh below, only reads.
    const visit = inbox ? { method: "POST", headers: { "content-type": "application/json" }, body: "{}" } : {};
    if (!inbox || document.visibilityState === "visible") fetch("/api/internal/living-map/workspace", { ...visit, cache: "no-store", signal: request.signal }).then(async response => {
      if (!response.ok) throw new Error(response.status === 404 ? "denied" : "unavailable");
      const result = await response.json();
      if (!request.signal.aborted) { setData(result); setLoadState("ready"); }
    }).catch(error => {
      if (request.signal.aborted) return;
      if (error.message === "denied") setData(null);
      setLoadState(error.message === "denied" ? "denied" : "unavailable");
    });
    return () => {
      request.abort();
      document.removeEventListener("visibilitychange", resetInbox);
    };
  }, [refresh, savedSession, inbox]);

  // A refresh replaces the snapshot without remounting any draft editor.
  // The session view owns its own version and never receives polling writes.
  // The page 10 explorer is the default view of a component. The earlier V2 shell
  // is reached explicitly through Tools → Component index (catalog=1) or explore=0.
  const explore = params.get("explore") !== "0" && params.get("catalog") !== "1";
  const monitoring = Boolean(data?.author && !session && (inbox || sales || work || logistics || research || connect || gmail || problems || (explore && requestedId)));
  const viewer = data?.author;
  useEffect(() => {
    if (!monitoring) return;
    let request: AbortController | undefined;
    let dirty = false;
    async function reload() {
      if (document.visibilityState !== "visible") return;
      if (request) { dirty = true; return; }
      const controller = new AbortController();
      request = controller;
      try {
        const res = await fetch("/api/internal/living-map/workspace", { cache: "no-store", signal: controller.signal });
        if (controller.signal.aborted) return;
        if ([401, 403, 404].includes(res.status)) return onAccessChanged();
        if (!res.ok) throw new Error();
        const next: MapSnapshot = await res.json();
        if (controller.signal.aborted) return;
        if (next.author !== viewer || !next.notesAllowed) return onAccessChanged();
        // "Since you were last here" stays measured from the visit that opened the page.
        setData(previous => previous?.today && next.today ? { ...next, today: { ...next.today, since: previous.today.since } } : next);
        setLoadState("ready");
      } catch {
        if (!controller.signal.aborted) setLoadState("unavailable");
      } finally {
        request = undefined;
        if (dirty && !controller.signal.aborted) { dirty = false; void reload(); }
      }
    }
    const timer = window.setInterval(reload, 60_000);
    window.addEventListener("threadflo:map-change", reload);
    if (!inbox) document.addEventListener("visibilitychange", reload);
    return () => {
      request?.abort();
      window.clearInterval(timer);
      window.removeEventListener("threadflo:map-change", reload);
      document.removeEventListener("visibilitychange", reload);
    };
  }, [monitoring, viewer, inbox, onAccessChanged]);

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
    const href = mapHref(id, "map", tab);
    go(href + (within ? "&group=" + encodeURIComponent(within) : ""));
    window.scrollTo(0, 0);
  }

  function browse(target: Directory = directory) {
    setQuery("");
    setSearchOpen(false);
    go(directoryHref(target));
    window.scrollTo(0, 0);
  }

  const goals = data?.work.goals ?? [];
  const relevant = component ? goals.filter(goal => containsOrigin(component, goal.origin)) : [];
  const nodes = data?.registry.components ?? [];
  const edges = data?.registry.edges ?? [];
  const choices = search ? nodes.filter(item => [areaName(item), item.summary, item.id].some(value => value.toLowerCase().includes(search)))
    : group ? nodes.filter(item => edges.some(edge => edge.kind === "belongs_to" && edge.from === item.id && edge.to === group.id))
      : directoryItems(directory, nodes);
  const notes = area.id === "map" && view === "notes" && component;
  const manage = notes && params.get("manage") === "notes";
  const map = area.id === "map" && !savedSession && !manage;
  const exploring = map && !session && view === "overview" && !group && component && Object.hasOwn(atlas, component.id) &&
    explore;
  const pathway = component && exploring ? trail(component.id) : [];
  const title = savedSession ? "Scoped session / " + (component ? areaName(component) : "Living Map") :
    manage ? "Notes & decisions" : map ? "Living Map / " + directoryInfo.name : area.id === "relationships" ? area.subtitle : area.name;
  const subtitle = savedSession && component ? areaName(component) + " / Scoped work"
    : manage && component ? areaName(component) + " / Shared context"
      : map && component ? directoryInfo.name + " / " + areaName(component) : area.subtitle;

  useEffect(() => { setMenu(false); }, [requestedId, directory, area.id]);

  const notice = loadState !== "ready" && <div className={styles.status} role="status">
          {loadState === "loading" ? data ? "Refreshing. Displaying the last snapshot." : "Loading Living Map…"
            : loadState === "access_changed" ? "Account access changed. Reload to check your current permissions."
            : loadState === "denied" ? "Operator access is required." : data ? "Refresh failed. The displayed workspace is stale." : "Living Map is unavailable."}
          {(loadState === "unavailable" || loadState === "access_changed") && <button type="button" onClick={() => { setLoadState("loading"); setRefresh(value => value + 1); }}>Retry</button>}
        </div>;
  const catalog = params.get("catalog") === "1";
  const journey = !catalog && exploring && component && journeyByComponent[component.id];
  const reviews = useReviewFeed(Boolean(data && (inbox || work || exploring)), onAccessChanged);
  const landing = !catalog && map && !requestedId && !session && !group;
  // One read of the Mac queue for the whole HQ page, on the snapshot's refresh: Today, Work, the count beside Today
  // and the tab title all show the same jobs.
  const queue = useWorkerQueue(Boolean(data?.notesAllowed && data.author && (inbox || landing || journey)), null, data);
  // Today's "Waiting on you": the count beside Today and in the tab title. Sales and Logistics have their own counts.
  const waiting = queue.status === "ready" && queue.data ? attentionCount(queue.data, id => manifestoFor(id)?.revision) : 0;
  useWaitingBadge(waiting);
  if (inbox || landing || journey) {
    const selection = journeyState(params.get("directory"), journey ? journey.id : params.get("branch"));
    return <main className={styles.workspace}>
      <JourneyShell selection={selection} place={inbox ? "today" : sales ? "sales" : work ? "work" : logistics ? "logistics" : research ? "research" : connect || gmail ? "connect" : "map"} waiting={waiting}
        sales={queue.status === "ready" && queue.data ? salesCount(queue.data) : 0} logistics={queue.status === "ready" && queue.data ? logisticsCount(queue.data) : 0}
        detail={journey ? component?.id : undefined} fixture={data?.designFixture} snapshot={data} problems={problems} split={problems && Boolean(data) && problemsPane(params) !== null}>
        {notice}
        {data && (inbox ? <Today reviews={reviews} snapshot={data} queue={queue} />
          : work ? <Work reviews={reviews} snapshot={data} queue={queue} job={params.get("job")} macs={params.get("macs") === "1"} />
          : sales ? <Sales snapshot={data} queue={queue} />
          : logistics ? <Logistics snapshot={data} queue={queue} />
          : research ? <Research snapshot={data} queue={queue} />
          : connect ? <Connect snapshot={data} queue={queue} />
          : gmail ? <Gmail snapshot={data} />
          : problems ? <Problems snapshot={data} />
          : <>
            <JourneyMap selection={selection} snapshot={data} detail={journey ? journey.id : undefined} />
            {journey && component && <JourneyDetail key={JSON.stringify([component.id, data.author])}
              item={component} reviews={reviews} snapshot={data} goals={relevant} showScale={() => setGuide(true)} />}
          </>)}
        {guide && <GoalProgressGuide close={() => setGuide(false)} />}
      </JourneyShell>
    </main>;
  }

  return <main className={styles.workspace}>
    <div className={styles.shell}>
      <aside className={styles.rail} data-menu={menu} data-exploring={Boolean(exploring)} data-detail={Boolean(component && map)}>
        <div className={styles.brandRow}>
          <Link className={styles.brand} href="/internal/control-room" prefetch={false}>threadflo<small>Control Room</small></Link>
          {exploring && <button type="button" className={styles.mapMenu} aria-expanded={menu}
            aria-controls="map-directories map-records" onClick={() => setMenu(value => !value)}>{menu ? "Close" : "Menu"}</button>}
          <Link className={styles.mobilePrivate} href={areaHref("connections")} aria-label="Workspace connections" prefetch={false}>Private</Link>
        </div>
        <nav id="map-directories" aria-label="Map directories">
          <Link href={mapRoute} prefetch={false}>Living Map</Link>
          <Link href={mapRoute + "?area=overview"} prefetch={false}>Overview</Link>
          {directoryIds.map(id => <Link href={directoryHref(id)} key={id} prefetch={false}
            aria-current={area.id === "map" && !overview && directory === id ? "page" : undefined} onClick={event => {
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
              event.preventDefault();
              browse(id);
            }}>{directories[id].name}</Link>)}
          <Link href={connectionsHref()} prefetch={false} aria-current={area.id === "relationships" ? "page" : undefined}>Connections</Link>
          <Link href={mapRoute + "?area=designs"} prefetch={false} aria-current={area.id === "designs" ? "page" : undefined}>Designs</Link>
          <Link href={mapRoute + "?area=audit"} prefetch={false} aria-current={area.id === "audit" ? "page" : undefined}>Audit</Link>
        </nav>
        <div id="map-records" className={styles.railEnd}>
          <nav aria-label="Workspace records">
            {areas.slice(1, 3).map(item => <Link key={item.id} href={areaHref(item.id)} prefetch={false}
              aria-current={item.id === area.id ? "page" : undefined}>{item.name}</Link>)}
          </nav>
          <span>Private workspace</span>
          <Link href={areaHref("connections")} prefetch={false} aria-current={area.id === "connections" ? "page" : undefined}>Workspace connections ›</Link>
        </div>
      </aside>
      <div className={styles.content}>
        {exploring ? <header className={styles.pathHeader}>
          <nav aria-label="Component path">{pathway.map((id, index) => {
            const label = index === 0 ? "Living Map" : atlas[id].name;
            return index === pathway.length - 1 ? <strong key={id} aria-current="page">{label}</strong>
              : <Link key={id} href={explorerHref(id)} prefetch={false}>{label}</Link>;
          })}</nav>
          {data?.designFixture && <span className={styles.pill}>Design preview · sample data</span>}
        </header> : <header className={styles.header} data-mobile-map={map} data-directory={map}>
          <div><h1>{title}</h1>{!map && !savedSession && area.id !== "relationships" && <p>{subtitle}</p>}</div>
          {data?.designFixture && <span className={styles.pill}>Design preview · sample data</span>}
          {area.id === "improvements" && data?.notesAllowed && !session &&
            <Link className={styles.primary} href={newGoalHref(component?.id)} prefetch={false}>New goal</Link>}
        </header>}
        {notice}
        {data && (savedSession ? component && data.notesAllowed
          ? <ScopedSessionPanel key={savedSession + ":" + component.id + ":" + data.author} selection={savedSession} selected={component} components={nodes} focus={focus} backToMap={explore} />
          : <p role="status" className={styles.status}>Founder access and a registered component are required.</p>
          : area.id === "designs" || area.id === "audit" ? <AtlasIndex key={area.id + requestedId} mode={area.id} component={requestedId ?? undefined} snapshot={data} />
          : area.id === "connections" ? <FounderReadiness />
          : area.id === "relationships" ? <Connections registry={data.registry} selected={component} />
          : area.id !== "map" ? <ActivityWorkspace key={area.id} area={area.id} data={data} component={component}
            filter={id => {
              const next = new URLSearchParams({ area: area.id });
              if (id) next.set("component", id);
              go(mapRoute + "?" + next);
            }} selected={params.get("record")} select={id => {
              const next = new URLSearchParams(params.toString());
              if (id) next.set("record", id);
              else next.delete("record");
              go(mapRoute + "?" + next);
            }} />
          : exploring && component ? <>
              <AtlasPage feed={reviews.feed} key={component.id + ":" + data.author} snapshot={data} item={component} goals={relevant} showScale={() => setGuide(true)} />
              {guide && <GoalProgressGuide close={() => setGuide(false)} />}
            </>
          : manage && notes ? <ComponentKnowledge key={notes.id} component={notes} snapshot={data} goals={relevant} />
          : <div className={styles.directoryLayout} data-selected={Boolean(component && !group)}>
            <section className={styles.directoryCanvas} aria-label="Component map">
              <div className={styles.directoryCatalog}>
                <div className={styles.directoryFrame}>
                  <div className={styles.directoryIntro}>
                    <h2>{group ? areaName(group) : search ? "Search results" : directoryInfo.name}</h2>
                    <p>{group ? "Browse components in this area." : directoryInfo.description}</p>
                  </div>
                  {!group && !search && <div className={styles.hqCompanyGoal}>
                    <a href={companyGoal.source} target="_blank" rel="noreferrer">{data.itemGoals?.[ROOT_ID]?.revision ? "Company goal · approved" : "Company goal"}</a>
                    <p>{data.itemGoals?.[ROOT_ID]?.text ?? atlas[ROOT_ID].goal ?? companyGoal.text}</p>
                  </div>}
                  {searchOpen && <label className={styles.directorySearch}>Search areas and components
                    <input type="search" value={query} onChange={event => setQuery(event.target.value)} />
                  </label>}
                  {group && <button type="button" className={styles.textButton} onClick={() => browse()}>‹ &nbsp;All areas</button>}
                  {requestedId && !component && <p role="status">This component is unavailable. Choose a registered item below.</p>}
                  {choices.length ? <div className={styles.directoryGrid}>
                    {choices.map(item => <DirectoryCard key={item.id} item={item} selected={item.id === component?.id} fixture={data.designFixture} approved={data.assessments?.[item.id]}
                      open={() => { setQuery(""); setSearchOpen(false); go(explorerHref(item.id)); window.scrollTo(0, 0); }} />)}
                  </div> : <p className={styles.notice}>No areas or components match this search.</p>}
                </div>
                <div className={styles.directoryTools}>
                  <button type="button" className={styles.textButton} aria-expanded={searchOpen}
                    onClick={() => {
                      setSearchOpen(value => !value);
                      setQuery("");
                      window.scrollTo(0, 0);
                    }}>{searchOpen ? "Close search" : "Search workflows and components"}</button>
                  <button type="button" className={styles.textButton} onClick={() => setGuide(true)}>Goal progress guide</button>
                </div>
              </div>
            </section>
            {component && (view === "overview" || notes) && <DirectoryInspector key={"directory:" + component.id} item={component} directory={directory}
              snapshot={data} goals={relevant} close={() => browse()} showScale={() => setGuide(true)}
              showConnections={() => go(connectionsHref(component.id))} select={id => {
                if (id === "capability:stock-reservations") {
                  go(mapHref(id, "map", "evidence") + "&directory=agents");
                  window.scrollTo(0, 0);
                } else select(id);
              }}
              setTab={tab => select(component.id, tab)} browseMembers={() => select(component.id, "overview", component.id)} />}
            {component && view !== "overview" && !notes && <ComponentInspector key={"evidence:" + component.id} component={component} active={view}
              setTab={tab => select(component.id, tab)} snapshot={data} goals={relevant} select={select}
              browseAll={() => browse()} browseMembers={() => select(component.id, "overview", component.id)} />}
            {notes && <KnowledgeDialog key={"knowledge:" + notes.id} item={notes} enabled={data.notesAllowed} close={() => select(notes.id)} />}
            {session === "new" && component && data.notesAllowed &&
              <ScopedSessionPanel agents={data.activity?.[component.id]?.agents} revised={Boolean(data.itemGoals?.[component.id]?.revision)} key={"new:" + component.id + ":" + focus + ":" + data.author} selection="new" selected={component} components={nodes} focus={focus} backToMap={explore} close={() => explore ? go(explorerHref(component.id)) : select(component.id)} />}
            {guide && <GoalProgressGuide close={() => setGuide(false)} />}
          </div>)}
      </div>
    </div>
  </main>;
}

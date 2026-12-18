"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { atlas } from "@/lib/living-map/atlas";
import {
  type CoverageIndex, type DesignRow, type RouteKind, designFrame, designMatches, designRevision, designSource, hasDesign,
} from "@/lib/living-map/atlas-index";
import { mapHref, mapRoute } from "@/lib/living-map/component-workspace";
import { type MapSnapshot, verificationLabel } from "./map-model";
import styles from "./atlas-index.module.css";

type Props = { mode: "designs" | "audit"; component?: string; snapshot: MapSnapshot };
const explore = (id: string) => mapHref(id) + "&explore=1";
const designs = mapRoute + "?area=designs";
const audit = mapRoute + "?area=audit";
const routeIndex = audit + "&view=routes";
const step = 24;
const unique = <T,>(values: T[]) => Array.from(new Set(values));
const entries = Object.entries(atlas);
const owners = (row: DesignRow) => entries.filter(([, entry]) => hasDesign(entry, row));
const external = (href: string, label: string) => <a href={href} target="_blank" rel="noreferrer">{label} ↗</a>;

export function AtlasIndex(props: Props) {
  const params = useSearchParams();
  const [index, setIndex] = useState<CoverageIndex>();
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const request = new AbortController();
    fetch("/api/internal/living-map/atlas", { cache: "no-store", signal: request.signal })
      .then(async response => {
        if (!response.ok) throw new Error("unavailable");
        const data: CoverageIndex = await response.json();
        if (!request.signal.aborted) setIndex(data);
      }).catch(() => { if (!request.signal.aborted) setFailed(true); });
    return () => request.abort();
  }, [retry]);

  if (!index) return <section className={styles.loading} role="status">
    {failed ? <>The design review could not be loaded. <button type="button"
      onClick={() => { setFailed(false); setRetry(n => n + 1); }}>Retry</button></> : "Opening the design review…"}
  </section>;

  return <div className={styles.index}>
    {props.mode === "designs"
      ? <Designs key={params.toString()} index={index} component={props.component} page={params.get("page")}
        unlinked={params.get("view") === "unlinked"} />
      : params.get("view") === "routes" ? <Routes index={index} revision={props.snapshot.registry.revision} />
      : <Audit snapshot={props.snapshot} index={index} />}
  </div>;
}

function Designs({ index, component, page, unlinked }: {
  index: CoverageIndex; component?: string; page: string | null; unlinked: boolean;
}) {
  const [query, setQuery] = useState("");
  const [area, setArea] = useState("");
  const [family, setFamily] = useState("");
  const [limit, setLimit] = useState(step);
  const scoped = component !== undefined || page !== null || unlinked;
  const item = component !== undefined && Object.hasOwn(atlas, component) ? atlas[component] : undefined;
  const route = page ? index.routes.find(row => row.path === page) : undefined;
  const source = index.rows.filter(row => (component === undefined || (item && hasDesign(item, row))) &&
    (page === null || route?.frames.includes(row.id)) && (!unlinked || !owners(row).length));
  const section = source.filter(row => !area || area === row.area);
  const results = section.filter(row => (!family || String(row.family) === family) &&
    designMatches(row, index.families[row.family], query));
  function reset() { setArea(""); setFamily(""); setQuery(""); setLimit(step); }

  return <>
    <section className={styles.main} aria-label="Design index">
      {item && component && <Link href={explore(component)} prefetch={false}>← {item.name}</Link>}
      {page && <Link href={routeIndex} prefetch={false}>← Pages and handlers</Link>}
      {unlinked && <Link href={audit} prefetch={false}>← Coverage audit</Link>}
      <h2>{item ? item.name + " designs" : unlinked ? "Unlinked screens" : route?.path ?? "Merchant screens"}</h2>
      <p className={styles.lead}>Open a Figma frame or compare the exported design with the app at the time of review.</p>
      {source.length > 0 ? <>
        <div className={styles.filters}>
          <label>Find a screen<input type="search" placeholder="Name, workflow or Figma ID" value={query}
            onChange={event => { setQuery(event.target.value); setLimit(step); }} /></label>
          <label>Area<select value={area} onChange={event => {
            setArea(event.target.value); setFamily(""); setLimit(step);
          }}>
            <option value="">All areas</option>
            {unique(source.map(row => row.area)).map(name => <option key={name}>{name}</option>)}
          </select></label>
          <label>Screen family<select value={family} onChange={event => { setFamily(event.target.value); setLimit(step); }}>
            <option value="">All screen families</option>
            {unique(section.map(row => row.family)).map(id => <option key={id} value={id}>{index.families[id]}</option>)}
          </select></label>
        </div>
        <div className={styles.bar}>
          <span role="status">Showing {Math.min(limit, results.length)} of {results.length} matches</span>
          <button type="button" onClick={reset}>Reset filters</button>
        </div>
        <div className={styles.paper}>
          {results.slice(0, limit).map(row => <Design key={row.id} row={row} family={index.families[row.family]} />)}
          {!results.length && <p>No matching screens. Try fewer words or another screen family.</p>}
        </div>
        {results.length > limit && <button type="button" className={styles.more}
          onClick={() => setLimit(n => n + step)}>Show {Math.min(step, results.length - limit)} more</button>}
      </> : <p className={styles.paper} role="status">{unlinked ? "Every screen has a map link." : "No designs found for this selection."}</p>}
    </section>
    <aside className={styles.side}>
      <h3>Design review</h3>
      <p>The November 30, 2026 review covered {index.rows.length} states in {index.families.length} screen families.
        A passing screen check can still leave release questions open.</p>
      {scoped && <Link href={designs} prefetch={false}>Browse all designs →</Link>}
      <Link href={mapRoute + "?area=audit"} prefetch={false}>View coverage audit →</Link>
      {external(designSource + "verification.md", "Review method")}
    </aside>
  </>;
}

function Design({ row, family }: { row: DesignRow; family: string }) {
  const links = owners(row);
  return <article className={styles.row}>
    <small>{row.area} / {family}</small>
    <h3>{row.title}</h3>
    <div className={styles.links}>
      {external(designFrame(row.id), "Figma " + row.id)}
      {external(designSource + "reference/" + row.id.replace(":", "-") + ".png", "Design export")}
      {row.captures.map((path, i) => <span key={path}>
        {external(designSource + path, row.captures.length === 1 ? "App capture" : "App capture " + (i + 1))}
      </span>)}
    </div>
    <details>
      <summary>Release readiness · {row.readiness.toLowerCase()}</summary>
      <p>Visual review · {row.visual.toLowerCase()} &nbsp; Functionality · {row.functional.toLowerCase()}</p>
      {row.dependency && <p>{row.dependency}</p>}
      {links.length ? <div className={styles.links}>Linked to {links.map(([id, entry]) =>
        <Link key={id} href={explore(id)} prefetch={false}>{entry.name}</Link>)}</div>
        : <p>Awaiting a component link.</p>}
    </details>
  </article>;
}

function Audit({ snapshot, index }: { snapshot: MapSnapshot; index: CoverageIndex }) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("");
  const [limit, setLimit] = useState(step);
  const { components, edges, revision } = snapshot.registry;
  const coverage = components.map(item => {
    const entry = atlas[item.id];
    const frames = entry ? index.rows.filter(row => hasDesign(entry, row)).length : 0;
    return { item, entry, frames, rated: Boolean(snapshot.assessments?.[item.id]) };
  });
  const orders = coverage.filter(({ item }) => ["workflow:sales.orders", "workflow:purchase.orders"].includes(item.id));
  const gaps = [
    { title: "All components", list: coverage },
    { title: "No visible rating", list: coverage.filter(row => !row.rated) },
    { title: "No merchant frame", list: coverage.filter(row => !row.frames) },
    { title: "Stale or failing", list: coverage.filter(row => ["stale", "failing"].includes(row.item.state)) },
    { title: "Proposals", list: coverage.filter(row => row.item.status === "proposed") },
  ];
  const matches = (gaps.find(group => group.title === filter) ?? gaps[0]).list.filter(({ item, entry }) =>
    [entry?.name, item.name, item.id, item.summary, item.status, item.state].join(" ").toLowerCase().includes(query.toLowerCase().trim()));
  const unlinked = index.rows.filter(row => !owners(row).length);
  const uncovered = unique(unlinked.map(row => row.family));
  const unreviewed = index.rows.filter(row => row.readiness === "UNASSESSED").length;
  const unverified = index.rows.filter(row => row.readiness === "UNVERIFIED").length;
  return <>
    <section className={styles.main} aria-label="Coverage audit">
      <h2>Component coverage</h2>
      <p className={styles.lead}>Review the links between implementation, design and evidence. Founder ratings stay independent.</p>
      <div className={styles.callout}>
        <strong>{components.length} components · {edges.length} relationships</strong>
        <p>{index.rows.length - unlinked.length} of {index.rows.length} merchant screen states have at least one map link.</p>
        {unlinked.length > 0 && <details><summary>Review {unlinked.length} unlinked states in {uncovered.length} families</summary>
          <Link href={designs + "&view=unlinked"} prefetch={false}>Browse unlinked designs →</Link>
          {uncovered.map(id => <p key={id}>{index.families[id]} · {unlinked.filter(row => row.family === id).length}</p>)}
        </details>}
        <div className={styles.links}>
          <Link href={routeIndex} prefetch={false}>Inspect {index.routes.length} pages and handlers →</Link>
        </div>
      </div>
      <div className={styles.filters}>
        <label>Find a component<input type="search" value={query} placeholder="Name or component ID"
          onChange={event => { setQuery(event.target.value); setLimit(step); }} /></label>
        <label>Review<select value={filter} onChange={event => { setFilter(event.target.value); setLimit(step); }}>
          {gaps.map(({ title, list }) => <option key={title} value={title}>{title} ({list.length})</option>)}
        </select></label>
      </div>
      <div className={styles.bar}>
        <span role="status">Showing {Math.min(limit, matches.length)} of {matches.length} matches</span>
        <button type="button" onClick={() => { setFilter(""); setQuery(""); setLimit(step); }}>Reset filters</button>
      </div>
      <div className={styles.paper}>
        {!matches.length && <p>No components match this search.</p>}
        {matches.slice(0, limit).map(({ item, entry, frames, rated }) => <article className={styles.row} key={item.id}>
          <h3><Link href={explore(item.id)} prefetch={false}>{entry?.name ?? item.name}</Link></h3>
          <p>{item.status === "proposed" ? "Proposal" : "Code · " + item.status} &nbsp; {verificationLabel[item.state] ?? "Unverified"}</p>
          {item.gap && <p>{item.gap}</p>}
          <div className={styles.links}>
            {frames ? <Link href={designs + "&component=" + encodeURIComponent(item.id)} prefetch={false}>
              {frames} {frames === 1 ? "state" : "states"} →
            </Link> : "No merchant frame"}
            <span>{rated ? "Approved rating" : "No visible rating"}</span>
            <Link href={mapHref(item.id, "map", "evidence")} prefetch={false}>Evidence →</Link>
          </div>
        </article>)}
      </div>
      {matches.length > limit && <button type="button" className={styles.more}
        onClick={() => setLimit(n => n + step)}>Show {Math.min(step, matches.length - limit)} more</button>}
    </section>
    <aside className={styles.side}>
      {orders.length > 0 && <><h3>Order workflows</h3>
        {orders.map(({ item, frames }) => <div key={item.id}>
          <Link href={explore(item.id)} prefetch={false}>{item.name} →</Link>
          <p>{item.status === "proposed" ? "Proposed" : "Code · " + item.status}
            {frames ? " · " + frames + " screen states" : " · No linked frame"}.</p>
        </div>)}</>}
      <h3>Evidence boundaries</h3>
      <p>{revision ? "Workspace revision " + revision.slice(0, 8) : "Workspace revision unknown"}. Code status comes from the component registry.</p>
      <p>Some services and models have no merchant-facing screen. A frame may be linked to several components.</p>
      <h3>November 30, 2026 review</h3>
      <p>Release readiness was unassessed for {unreviewed} states and unverified for {unverified}. Fresh checks are required for a new release.</p>
      <Link href={designs} prefetch={false}>Browse all designs →</Link>
      {external(designSource + "README.md", "Historical evidence")}
    </aside>
  </>;
}

const routeLabels: Record<RouteKind, string> = {
  page: "Page", redirect: "Redirect", unavailable: "Unavailable", api: "API", handler: "Other handler",
};
function Routes({ index: { routes }, revision }: { index: CoverageIndex; revision: string | null }) {
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState("");
  const [coverage, setCoverage] = useState("");
  const [limit, setLimit] = useState(step);
  const total = (filter: string) => routes.filter(row => row.kind === filter).length;
  const pages = total("page") + total("redirect") + total("unavailable");
  const covered = routes.filter(row => row.kind === "page" && row.frames.length).length;
  const terms = query.trim().toLowerCase().split(/\s+/);
  const source = revision && /^[0-9a-f]{40}$/.test(revision) ? revision : designRevision;
  const matches = routes.filter(row => {
    const text = [row.path, row.file, routeLabels[row.kind], row.destination].join(" ").toLowerCase();
    return (!kind || row.kind === kind) && terms.every(word => text.includes(word))
      && (!coverage || (row.kind === "page" && Boolean(row.frames.length) === (coverage === "covered")));
  });
  return <>
    <section className={styles.main} aria-label="Page and handler index">
      <Link href={audit} prefetch={false}>← Component coverage</Link>
      <h2>Pages and handlers</h2>
      <p className={styles.lead}>{pages} page files, {total("api")} API handlers and {total("handler")} other handlers.
        Open the source or inspect designs captured at the same path.</p>
      <div className={styles.filters}>
        <label>Find a route<input type="search" value={query} placeholder="Name, file or destination"
          onChange={event => { setQuery(event.target.value); setLimit(step); }} /></label>
        <label>Type<select value={kind} onChange={event => {
          setKind(event.target.value); setCoverage(""); setLimit(step);
        }}>
          <option value="">All types</option>
          {Object.entries(routeLabels).map(([key, label]) =>
            <option key={key} value={key}>{label} ({total(key)})</option>)}
        </select></label>
        {(!kind || kind === "page") && <label>Historical captures<select value={coverage}
          onChange={event => { setCoverage(event.target.value); setLimit(step); }}>
          <option value="">Any</option><option value="covered">Pages with a match</option>
          <option value="uncovered">Pages without a match</option>
        </select></label>}
      </div>
      <div className={styles.bar}>
        <span role="status">Showing {Math.min(limit, matches.length)} of {matches.length} matches</span>
        <button type="button" onClick={() => { setQuery(""); setKind(""); setCoverage(""); setLimit(step); }}>Reset filters</button>
      </div>
      <div className={styles.paper}>
        {!matches.length && <p>No files match this search.</p>}
        {matches.slice(0, limit).map(row => <article className={styles.row} key={row.file}>
          <small>{routeLabels[row.kind]}{row.destination && " → " + row.destination}</small>
          <h3>{row.path}</h3>
          <div className={styles.links}>
            {source === designRevision && row.file === "app/api/internal/living-map/atlas/route.ts"
              ? <span>{row.file} · New in this branch</span>
              : external("https://github.com/Mady356/threadflo/blob/" + source + "/" + row.file, row.file)}
            {row.frames.length > 0 ? <Link href={designs + "&page=" + encodeURIComponent(row.path)} prefetch={false}>
              {row.frames.length} {row.frames.length === 1 ? "matching design" : "matching designs"} →
            </Link> : row.kind === "page" && <span>No matching capture</span>}
          </div>
        </article>)}
      </div>
      {matches.length > limit && <button type="button" className={styles.more}
        onClick={() => setLimit(n => n + step)}>Show {Math.min(step, matches.length - limit)} more</button>}
    </section>
    <aside className={styles.side}>
      <h3>Navigation coverage</h3>
      <p>Threadflo redirects {total("redirect")} pages and marks {total("unavailable")} unavailable.
        Access rules can still restrict the other {total("page")} pages.</p>
      <p>{covered} of those {total("page")} pages match a path in the November review. A matching path alone
        cannot tell us whether the workflow still works.</p>
      <h3>Source files</h3>
      <p>Source links point to {source === designRevision ? "the reviewed revision" : "the workspace revision"} {source.slice(0, 8)}.
        Brackets mark a variable part of a route.</p>
      <Link href={designs} prefetch={false}>Browse all designs →</Link>
    </aside>
  </>;
}

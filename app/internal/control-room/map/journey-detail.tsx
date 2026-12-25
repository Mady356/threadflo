"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Maximize2, Minimize2, X } from "lucide-react";
import { atlas, childrenOf, ROOT_ID } from "@/lib/living-map/atlas";
import { JOURNEYS, journeyByComponent, journeyReferences, type Journey } from "@/lib/living-map/journeys";
import { figmaClient, hasJourneyPreview, journeyFrames, nextCheck, prototypeEmbed, prototypeOpen } from "@/lib/living-map/journey-links";
import { screenBelongs, screenItem } from "@/lib/living-map/design-screens";
import { journeyEvidence } from "@/lib/living-map/journey-evidence";
import { mapHref, mapRoute, type Component } from "@/lib/living-map/component-workspace";
import { itemGoal } from "@/lib/living-map/directory-items";
import { decisionStatusLabel } from "@/lib/living-map/scoped-session";
import type { ComponentGoal } from "@/lib/living-map/component-workspace-server";
import type { MapSnapshot } from "./map-model";
import { componentReviews, possibleLinks } from "@/lib/living-map/github-changes";
import { ChangeIcon, ReviewStamp, type Reviews } from "./github-changes";
import { ComponentWorkPanel } from "./work-queue";
import { evidenceChanges } from "@/lib/living-map/work-queue";
import { AuditReview } from "./purchase-review";
import { ComponentNotes } from "./notes";
import { useDecisionHistory, useSessionIndex, sessionHref } from "./scoped-sessions";
import { explorerHref } from "./atlas-page";
import { goalScale } from "./directory";
import { backToMap, dependencies, detailUrl, directories, directoryFor, partLabel } from "./journey-model";
import { Glyph } from "./journey-icon";
import { manifestoFor } from "@/lib/living-map/manifesto";
import type { AgentVerdict } from "@/lib/living-map/manifesto-verdict";
import { useWorkerQueue } from "./hq-work";
import { SlackBlock } from "./hq-slack";
import { NotesBlock } from "./hq-slack-notes";
import { AgentVerdictBlock, ManifestoSection, VerdictCountsLine } from "./manifesto-view";
import styles from "./journey-detail.module.css";

type Props = { reviews: Reviews; item: Component; snapshot: MapSnapshot; goals: ComponentGoal[]; showScale: () => void };
type Frames = ReturnType<typeof journeyFrames>;

function relatedWork(entry: Journey) {
  const links = new Set(entry.related);
  for (const other of Object.values(JOURNEYS)) {
    if (other.related.includes(entry.id) || (other.kids.includes(entry.id) &&
      directoryFor(entry.id) !== directoryFor(other.id))) links.add(other.id);
  }
  return Array.from(links).filter(id => !entry.kids.includes(id));
}

function Preview({ frame, full = false }: { frame: Frames[number]; full?: boolean }) {
  const [failed, setFailed] = useState(false);
  if (!hasJourneyPreview(frame.id)) return full ? <p className={styles.muted}>This design is available in Figma.</p> : <Glyph name="images" />;
  if (failed) return full ? <p className={styles.muted}>Preview unavailable. Open the original frame below.</p> : <Glyph name="images" />;
  // The optimizer cannot forward operator cookies. Read the small, authenticated WebP directly.
  // eslint-disable-next-line @next/next/no-img-element
  return <img alt={full ? frame.title : ""} src={"/api/internal/living-map/atlas?frame=" + encodeURIComponent(frame.id)}
    loading={full ? "eager" : "lazy"} onError={() => setFailed(true)} />;
}

function Gallery({ frames, selected, select }: { frames: Frames; selected?: number; select: (index: number) => void }) {
  const frame = selected === undefined ? null : frames[selected];
  return <>
    {frame && <>
      <h2>{frame.title}</h2>
      <p className={styles.muted}>Figma · {frame.id.replace("-", ":")}</p>
      <figure className={styles.preview}><Preview key={frame.id} frame={frame} full /></figure>
      <a className={styles.external} href={frame.href} target="_blank" rel="noreferrer">Open in Figma <Glyph name="arrow-up-right" /></a>
    </>}
    <div className={styles.thumbnails}>
      {(frame ? frames : frames.slice(0, 3)).map((design, index) =>
        <button key={design.href} type="button" className={styles.thumb} onClick={() => select(index)}
          data-frame={design.id} aria-label={"Preview " + design.title} aria-pressed={frame ? selected === index : undefined}>
          <span><Preview frame={design} /></span>{design.label}
        </button>)}
    </div>
  </>;
}

/**
 * The item's approved design as a prototype to click through (Figma page 13, frame 111). Figma shows it only to someone
 * signed in to Figma in this browser who can open the file, so the saved picture of every screen stays one click away.
 *
 * When HQ's Figma client id is set, Figma tells this page which screen is showing. A screen that belongs to another
 * item gets one line under the prototype that leads to that item's page. The page itself never changes under a click.
 */
function Prototype({ frames, name, picture, component, visible }: { frames: Frames; name: string; picture: (index: number) => void; component: string; visible: ReadonlySet<string> }) {
  const [at, setAt] = useState(0);
  const [round, setRound] = useState(0);
  const [shown, setShown] = useState<string | null>(null);
  const [signIn, setSignIn] = useState(false);
  const view = useRef<HTMLIFrameElement>(null);
  const frame = frames[Math.min(at, frames.length - 1)];
  const embed = frame && prototypeEmbed(frame.id, figmaClient());
  useEffect(() => {
    // Only Figma's own window inside this frame is believed, and only for which screen it shows.
    function hear(event: MessageEvent) {
      if (event.origin !== "https://www.figma.com" || !view.current || event.source !== view.current.contentWindow) return;
      const message = event.data as { type?: unknown; data?: { presentedNodeId?: unknown } } | null;
      if (message?.type === "LOGIN_SCREEN_SHOWN") setSignIn(true);
      else if (message?.type === "INITIAL_LOAD") setSignIn(false);
      else if (message?.type === "PRESENTED_NODE_CHANGED" && typeof message.data?.presentedNodeId === "string" && screenItem(message.data.presentedNodeId)) setShown(message.data.presentedNodeId);
    }
    window.addEventListener("message", hear);
    return () => window.removeEventListener("message", hear);
  }, []);
  useEffect(() => { setShown(null); setSignIn(false); }, [frame?.id, round]);
  const there = shown && !screenBelongs(shown, component) ? screenItem(shown) : null;
  const elsewhere = there && there.componentId !== component && visible.has(there.componentId) ? there : null;
  return <section className={styles.design} aria-label="Design">
    <div className={styles.heading}><h2>Design</h2>
      {frame && <a className={styles.text} href={prototypeOpen(frame.id) ?? frame.href} target="_blank" rel="noreferrer">Open in Figma <Glyph name="arrow-up-right" /></a>}</div>
    {!frame ? <p className={styles.muted}>No design is linked to {name} yet.</p> : <>
      {frames.length > 1 && <div className={styles.screens} role="group" aria-label="Start from">
        {frames.map((design, index) => <button key={design.id} type="button" aria-pressed={index === at} data-frame={design.id} onClick={() => setAt(index)}>{design.label}</button>)}
      </div>}
      <div className={styles.device}>
        {embed ? <iframe ref={view} key={frame.id + round} src={embed} title={"Design of " + frame.title + ", to click through"} loading="lazy" allowFullScreen referrerPolicy="no-referrer" />
          : <Preview frame={frame} full />}
      </div>
      {elsewhere && <p className={styles.follow} role="status"><span>You’re on <strong>{elsewhere.name}</strong></span>
        <Link href={detailUrl(elsewhere)} prefetch={false}>Open its page <Glyph name="chevron-right" /></Link></p>}
      <p className={styles.muted}>{signIn ? "Figma is asking you to sign in. Sign in there with an account that can open the Threadflo design file."
        : "Click through it as in the app. If it stays empty, sign in to Figma in this browser."}</p>
      <div className={styles.links}>
        <button type="button" className={styles.text} onClick={() => setRound(value => value + 1)}>Start again</button>
        <button type="button" className={styles.text} onClick={() => picture(Math.min(at, frames.length - 1))}>See it as a picture</button>
      </div>
    </>}
  </section>;
}

function PullRequests({ entry, reports }: { entry: Journey; reports: Reviews }) {
  const reviews = componentReviews(entry, reports.feed);
  const matches = possibleLinks(entry, reports.feed);
  return <section className={styles.section}>
    <div className={styles.rowHeading}>
      <h2>{reviews[0]?.inherited ? "Related pull requests" : "Pull requests"}</h2>
      {(reviews.length > 0 || matches.length > 0) && <ReviewStamp {...reports} />}
    </div>
    {!reviews.length && <p className={styles.muted}>No pull requests linked yet.</p>}
    {reviews.map(pr => <a key={pr.number} className={styles.row} href={pr.href} rel="noreferrer" target="_blank" data-state={pr.state}>
      <ChangeIcon state={pr.state} />
      <span>{pr.title}{pr.changes.length > 0 &&
        <em className={styles.change}>{pr.changes.join(" · ")} · Recheck evidence</em>}</span><small>#{pr.number}</small><small>{pr.absorbedBy ? "Closed · on main via #" + pr.absorbedBy : pr.state}</small><Glyph name="arrow-up-right" />
    </a>)}
    {matches.length > 0 && <details className={styles.matches}>
      <summary>{matches.length === 1 ? "1 possible link" : matches.length + " possible links"}</summary>
      <p>Check whether this work affects the goal before using it as evidence.</p>
      {matches.map(p => <a key={p.number} target="_blank" rel="noreferrer"
        href={"https://github.com/Mady356/threadflo/pull/" + p.number + "/files"}>#{p.number} · {p.state} · {p.basedOn ? "Based on #" + p.basedOn : "Touches this item's files"} ↗</a>)}
    </details>}
  </section>;
}

export function JourneyDetail({ item, snapshot, goals, showScale, reviews }: Props) {
  const { id } = item;
  const entry = journeyByComponent[id];
  const record = atlas[id];
  const allowed = Boolean(snapshot.notesAllowed && snapshot.author);
  const { data, failed } = useSessionIndex(id, allowed, snapshot.checkedAt);
  const sessions = data?.sessions.filter(s => s.components.includes(id) && s.status !== "archived") ?? [];
  const active = sessions.find(s => s.status === "active" && s.writable?.includes(id));
  const session = sessionHref(id, active?.id ?? "new") + "&explore=1";
  const approved = snapshot.assessments[id];
  const registered = itemGoal(item);
  const goal = snapshot.itemGoals?.[id];
  const effective = goal?.text ?? registered;
  const evidence = journeyEvidence[entry.id];
  const changed = evidenceChanges(id, reviews.feed).length > 0 || item.state === "stale" || item.state === "failing";
  const suggested = !approved && !goal?.revision && !changed ? evidence?.score : undefined;
  const outcome = goal?.revision ? goal.text : approved?.assessment.goal ?? entry.goal;
  const check = approved?.assessment.milestone || nextCheck(entry);
  const visible = new Set(snapshot.registry.components.map(c => c.id));
  const visibleKids = (ids: string[]) => ids.map(key => JOURNEYS[key]).filter(node => visible.has(node.componentId));
  const children = visibleKids(entry.kids);
  const related = visibleKids(relatedWork(entry));
  const attached = new Set([...children, ...related].map(child => child.componentId));
  const other = childrenOf(id).filter(key => visible.has(key) && !attached.has(key));
  const frames = journeyFrames(entry, visible);
  const part = directories[directoryFor(entry.id)].name;
  const kind = item.kind[0].toUpperCase() + item.kind.slice(1);
  const links = dependencies(entry);
  // Only a recorded observation may describe a connection. Without one, say nobody checked.
  const connection = item.kind !== "integration" && directoryFor(entry.id) !== "integrations" ? null
    : record.connection ?? [["Connection", "Not checked"] as [string, string]];
  const design = mapRoute + "?area=designs&component=" + encodeURIComponent(id);
  // The manifesto is the item's README in the repository. Agents judge the item against it; founders approve ratings.
  const manifesto = manifestoFor(id);
  const queue = useWorkerQueue(allowed, null, snapshot, id);
  const listed = queue.data?.verdicts?.find(verdict => verdict.component === id);
  const verdict = listed?.criteria ? { ...listed, criteria: listed.criteria, gaps: listed.gaps ?? [], nextCheck: listed.nextCheck ?? "" } as AgentVerdict : null;
  // An item opens as a full page: its design beside its readme. The map comes back beside it on request.
  const [expanded, setExpanded] = useState(true);
  const [page, setPage] = useState<number | "history" | null>(null);
  // The session index truncates before ranking. Read the same scoped page as History.
  const history = useDecisionHistory(id, allowed && page === "history");
  const panel = useRef<HTMLElement>(null);
  const close = useRef<HTMLAnchorElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const origin = useRef<HTMLElement | null>(null);

  function open(target: number | "history") {
    if (page === null) origin.current = document.activeElement as HTMLElement;
    setPage(target);
  }
  useEffect(() => {
    if (panel.current) panel.current.scrollTop = 0;
    if (page !== null) {
      back.current?.focus({ preventScroll: true });
      if (window.matchMedia("(max-width: 665px)").matches) window.scrollTo(0, 0);
    } else if (origin.current) {
      origin.current.focus({ preventScroll: true });
      origin.current.scrollIntoView({ block: "nearest" });
      origin.current = null;
    } else if (window.matchMedia("(max-width: 665px)").matches) close.current?.focus({ preventScroll: true });
  }, [page]);
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented || document.querySelector("dialog[open]") ||
          (event.target instanceof Element && event.target.closest("form,summary"))) return;
      if (page !== null) setPage(null);
      else if (expanded) setExpanded(false);
      else close.current?.click();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [page, expanded]);

  function reach(list: Journey[], label: string) {
    const shown = list.filter(node => visible.has(node.componentId));
    return shown.length ? <section className={styles.section}>
      <div className={styles.rowHeading}><h2>{label}</h2></div>
      {shown.map(node => <Link href={detailUrl(node)} key={node.id} prefetch={false} className={styles.row}>
        <Glyph name={node.icon} /><span>{node.name}<small>{partLabel(node)}</small></span><Glyph name="chevron-right" />
      </Link>)}
    </section> : null;
  }
  function connections(list: Journey[], label: string) {
    return list.length ? <>
      <h3>{label}</h3>
      {list.map(child => <Link href={detailUrl(child)} key={child.id} prefetch={false} className={styles.row}>
        <Glyph name={child.icon} /><span>{child.name}</span><Glyph name="chevron-right" />
      </Link>)}
    </> : null;
  }

  const status = connection && <dl className={styles.status} aria-label="Connection status">
    {connection.map(([label, value]) => <div key={label}><dt>{label}</dt>
      <dd data-unknown={record.connection ? undefined : true}>{value}</dd></div>)}
  </dl>;

  return <aside className={styles.pane} ref={panel} data-expanded={expanded} aria-label="Component details">
    <article className={styles.body} aria-label="Component overview" data-atlas-id={id}>
      <Link className={styles.back} href={backToMap(id)} prefetch={false}><Glyph name="arrow-left" />Back to map</Link>
      <div className={styles.title}>
        <span><Glyph name={entry.icon} /></span>
        <div><small>{part === kind ? part : part + " · " + kind}</small>
          <h1 aria-live="polite">{entry.name}</h1></div>
        <button type="button" className={styles.icon} aria-label={expanded ? "Restore sidebar" : "Expand details"}
          onClick={() => setExpanded(value => !value)}>{expanded ? <Minimize2 /> : <Maximize2 />}</button>
        <Link ref={close} className={styles.icon} href={backToMap(id)} prefetch={false} aria-label="Close details"><X /></Link>
      </div>
      {page !== null && <section className={styles.subpage}>
        <button type="button" ref={back} className={styles.text} onClick={() => setPage(null)}><Glyph name="arrow-left" />Back to details</button>
        {typeof page === "number" ? <Gallery frames={frames} selected={page} select={open} /> : <>
          <h2>Sessions &amp; decisions</h2>
          {failed && <p role="status">The session ledger is unavailable.</p>}
          {!failed && !data && <p role="status">Loading sessions…</p>}
          {data && !sessions.length && <p className={styles.muted}>No active or paused sessions for {entry.name}.</p>}
          {sessions.map(s => <Link className={styles.row} key={s.id} href={sessionHref(id, s.id) + "&explore=1"} prefetch={false}>
            <Glyph name="messages-square" /><span>{s.title}</span><small>{s.status === "active" ? "Active" : "Paused"}</small><Glyph name="chevron-right" /></Link>)}
          {active && <Link className={styles.text} href={sessionHref(id, "new") + "&explore=1"} prefetch={false}>Start another session</Link>}
          <h3>Recent decisions</h3>
          {history.failed ? <p role="status">Decision history is unavailable.</p>
            : history.pending !== false ? <p role="status">Loading decisions…</p>
            : !history.decisions.length && <p className={styles.muted}>No decisions yet for {entry.name}.</p>}
          {history.decisions.slice(0, 5).map(d => <Link className={styles.row} key={d.id}
            href={sessionHref(id, d.sessionId) + "&explore=1#decision-" + d.id} prefetch={false}>
            <span>{d.text}<small>{decisionStatusLabel(d)}</small></span><Glyph name="chevron-right" /></Link>)}
          <Link prefetch={false} href={mapHref(id, "history")} className={styles.external}>Full history <Glyph name="chevron-right" /></Link>
        </>}
      </section>}

      <div hidden={page !== null}>
        <div className={styles.top}>
          <Prototype key={id} frames={frames} name={entry.name} picture={open} component={id} visible={visible} />
          <div className={styles.readme}>
            {/* An integration shows its connection status before its rating. */}
            {manifesto ? <ManifestoSection manifesto={manifesto} verdict={verdict} title="Readme">
              {entry.badge && <p className={styles.muted}>{entry.badge}</p>}
              {goal?.revision && <p className={styles.muted}><strong>Approved goal</strong> · {goal.text}</p>}
              {status}
            </ManifestoSection> : <>
              <div className={styles.heading}><h2 className={styles.label}>{goal?.revision ? "Approved goal" : "Goal"}</h2>
                {entry.badge && entry.goal !== null && <span className={styles.muted}>{entry.badge}</span>}</div>
              {outcome ? <p className={styles.goal}>{outcome}</p> : <p className={styles.muted}>No goal written yet.</p>}
              {status}
            </>}
          </div>
        </div>
        <section className={styles.section} aria-label="Rating">
          <div className={styles.heading}><h2>Rating</h2>
            {/* Only an approved score is the item's rating. A suggestion always says so. */}
            <span className={styles.rated}>{approved || !suggested ? <strong data-assessment>{approved ? approved.assessment.score + "/5 · Approved" : "Not rated"}</strong>
              : <><strong>{suggested}/5</strong><span data-suggested>Suggested</span></>}</span>
            <button className={styles.text} type="button" onClick={showScale}>Rating guide</button>
          </div>
          <ol className={styles.ladder} aria-label="The five levels">{goalScale.map(([name, meaning], index) => {
            const level = index + 1, at = approved?.assessment.score ?? suggested ?? 0;
            return <li key={name} data-met={level <= at || undefined} data-suggested={!approved && level <= at || undefined} aria-current={level === at ? "step" : undefined}>
              <b>{level}</b><strong>{name}</strong><span>{meaning}</span></li>;
          })}</ol>
          <p className={styles.muted}>{approved ? "A founder approved this rating." : suggested ? "A suggestion from the review below. Only a founder’s approval makes it the rating." : "No founder has approved a rating for this item yet."}</p>
          {approved && <div className={styles.evidence}><p>{approved.rationale}</p>
            <Link prefetch={false} href={sessionHref(id, approved.sessionId) + "&explore=1#decision-" + approved.id}>View approved revision</Link></div>}
          <p className={styles.next}><strong className={styles.label}>{approved?.assessment.milestone ? "Next milestone" : "Next check"}</strong> {check}</p>
          {changed && <p role="note">Evidence needs a fresh check. The audit below describes its original revision.</p>}
          <details className={styles.progress}>
            <summary><strong>Evidence and how it is judged</strong><Glyph name="chevron-down" /></summary>
            <div className={styles.evidence}>
              {effective && effective !== outcome && <p><strong>Assessment goal</strong> · {effective}</p>}
              {evidence && <><h3>Evidence review</h3><p>{evidence.observed}</p>
                <a href={evidence.url} target="_blank" rel="noreferrer">View evidence · 12 Dec 2026 ↗</a></>}
              {!manifesto && entry.check !== check && <><h3>Success check</h3><p>{entry.check}</p></>}
              {!manifesto && !!record.criteria.length && <ul>{record.criteria.map(c => <li key={c}>{c}</li>)}</ul>}
              {!evidence && (manifesto || (entry.check === check && !record.criteria.length)) && !(effective && effective !== outcome) && <p>No evidence review is recorded yet.</p>}
              {allowed && registered && <div className={styles.links}>
                <Link href={session + "&focus=goal"} prefetch={false}>Suggest goal edit</Link>
                <Link href={session + "&focus=assessment"} prefetch={false}>Propose assessment</Link>
              </div>}
            </div>
          </details>
          <AgentVerdictBlock id={id} manifesto={manifesto} status={allowed ? queue.status : "unset"} data={queue.data} founder={allowed}
            rateable={Boolean(registered)} reload={queue.reload} />
          {id === ROOT_ID && allowed && <>
            <p className={styles.muted} style={{ marginTop: 14 }}>Agent verdicts across the map, apart from founder-approved ratings</p>
            <VerdictCountsLine items={Object.values(JOURNEYS).map(node => node.componentId).filter(key => visible.has(key))} data={queue.data} status={queue.status} />
          </>}
        </section>
        <section className={styles.section} aria-label="Notes">
          {allowed && snapshot.author ? <ComponentNotes checkedAt={snapshot.checkedAt} component={{ ...item, name: entry.name }} author={snapshot.author} goals={goals} sidebar />
            : <><div className={styles.heading}><h2>Notes</h2></div><p className={styles.muted}>Founder access is required for notes and sessions.</p></>}
          {/* Decisions, questions, to-dos and job drafts the founders sent to HQ about this item, and what they said in Slack. Hidden when there are none. */}
          {allowed && <NotesBlock queue={queue} snapshot={snapshot} />}
          {allowed && <SlackBlock queue={queue} snapshot={snapshot} />}
        </section>
        <details className={styles.related}>
          <summary>Work, pull requests and connections <Glyph name="chevron-down" /></summary>
          <ComponentWorkPanel id={id} snapshot={snapshot} feed={reviews.feed} />
          <AuditReview key={id} id={id} revised={Boolean(goal?.revision)} />
          {reach(links.dependsOn, "Depends on")}
          {reach(links.usedBy, "Used by")}
          <PullRequests entry={entry} reports={reviews} />
        </details>
        <details className={styles.related}>
          <summary>Related work &amp; sources <Glyph name="chevron-down" /></summary>
          {connections(children, "Inside " + entry.name)}
          {connections(related, "Also connected to")}
          {other.map(key => <Link key={key} className={styles.row} href={explorerHref(key)} prefetch={false}>
            <span>{atlas[key].name}</span><Glyph name="chevron-right" /></Link>)}
          <div className={styles.evidence}>
            <p>{record.overview}</p>
            <div className={styles.links}>
              {journeyReferences(entry).map(ref => <a href={ref.href} key={ref.href} rel="noreferrer" target="_blank">{ref.label} ↗</a>)}
              <span className={styles.muted}>Brain {String(entry.book).padStart(2, "0")}</span>
              {record.sources.map(s => <a key={s.href} href={s.href} target="_blank" rel="noreferrer">{s.label} ↗</a>)}
            </div>
          </div>
          <div className={styles.links}>
            <Link href={mapHref(id)} prefetch={false}>Open inspector</Link>
            {(record.frames.length > 0 || record.families.length > 0) && <Link prefetch={false} href={design}>Browse linked designs</Link>}
            {allowed && <Link href={mapHref(id, "map", "notes") + "&manage=notes"} prefetch={false}>Manage notes</Link>}
            <Link href={mapHref(id, "history")} prefetch={false}>History</Link>
            <Link href={mapHref(id, "improvements")} prefetch={false}>Improvements</Link>
            <Link href={mapHref(id, "map", "evidence")} prefetch={false}>Verification and deployment</Link>
          </div>
        </details>
        {allowed && <div className={styles.bottom}>
          <button type="button" className={styles.text} onClick={() => open("history")}><Glyph name="history" />Sessions &amp; decisions</button>
          <Link className={styles.primary} href={session} prefetch={false}><Glyph name="messages-square" />{active ? "Resume session" : "Start work"}</Link>
          {failed && <p className={styles.muted} role="status">Session history is unavailable.</p>}
        </div>}
      </div>
    </article>
  </aside>;
}

"use client";

import Link from "next/link";
import { atlas, childrenOf, frameTitles } from "@/lib/living-map/atlas";
import { designFrame } from "@/lib/living-map/atlas-index";
import { JOURNEYS, journeyReferences, journeyByComponent, type Journey } from "@/lib/living-map/journeys";
import { journeyEvidence } from "@/lib/living-map/journey-evidence";
import { mapHref, mapRoute, type Component } from "@/lib/living-map/component-workspace";
import { itemGoal } from "@/lib/living-map/directory-items";
import type { ComponentGoal } from "@/lib/living-map/component-workspace-server";
import type { MapSnapshot } from "./map-model";
import { ComponentNotes } from "./notes";
import { useSessionIndex, sessionHref } from "./scoped-sessions";
import { explorerHref } from "./atlas-page";
import { backToMap, directoryFor, mapUrl } from "./journey-model";
import { Glyph } from "./journey-icon";
import styles from "./journey-detail.module.css";

type Props = { item: Component; snapshot: MapSnapshot; goals: ComponentGoal[]; showScale: () => void };

function relatedWork(entry: Journey) {
  // Also expose incoming dependencies, without including unrelated siblings.
  const links = new Set(entry.related);
  for (const other of Object.values(JOURNEYS)) {
    if (other.related.includes(entry.id) || (other.kids.includes(entry.id) &&
      directoryFor(entry.id) !== directoryFor(other.id))) links.add(other.id);
  }
  return Array.from(links).filter(id => !entry.kids.includes(id));
}

export function JourneyDetail({ item, snapshot, goals, showScale }: Props) {
  const { id } = item;
  const entry = journeyByComponent[id];
  const record = atlas[id];
  const allowed = snapshot.notesAllowed;
  const { data, failed } = useSessionIndex(id, allowed);
  const sessions = data?.sessions.filter(s => s.status !== "archived") ?? [];
  const active = sessions.find(s => s.status === "active" && s.writable?.includes(id));
  const session = sessionHref(id, active?.id ?? "new") + "&explore=1";
  const approved = snapshot.assessments[id];
  const registered = itemGoal(item);
  const goal = snapshot.itemGoals?.[id];
  const effective = goal?.text ?? registered;
  const evidence = journeyEvidence[entry.id];
  const visible = new Set(snapshot.registry.components.map(c => c.id));
  const visibleKids = (ids: string[]) => ids.map(key => JOURNEYS[key]).filter(node => visible.has(node.componentId));
  const children = visibleKids(entry.kids);
  const related = visibleKids(relatedWork(entry));
  const attached = new Set([...children, ...related].map(child => child.componentId));
  const other = childrenOf(id).filter(key => visible.has(key) && !attached.has(key));
  const sourceLinks = journeyReferences(entry);
  const chapter = "Brain " + String(entry.book).padStart(2, "0");
  const additional = record.frames.filter(node => node.replace(":", "-") !== entry.frame);
  const design = mapRoute + "?area=designs&component=" + encodeURIComponent(id);
  const section = directoryFor(entry.id);
  const label = section === "agents" ? "Related work" : section === "tech" && entry.id !== "vision" ? "Where it applies" : "Inside " + entry.name;

  function connections(list: Journey[], title: string) {
    return list.length ? <section className={styles.section}>
      <h2>{title}</h2>
      {list.map(child => <Link href={mapUrl(child)} key={child.id} prefetch={false} className={styles.row}>
        <Glyph name={child.icon} />{child.name}<Glyph name="chevron-right" />
      </Link>)}
    </section> : null;
  }

  return <article className={styles.body} aria-label="Component overview" data-atlas-id={id}>
    <div className={styles.pair}>
      <Link prefetch={false} href={backToMap(id)}><Glyph name="arrow-left" /> Back to map</Link>
      <Link prefetch={false} href={mapHref(id)}>Open inspector</Link>
    </div>
    <span className={styles.label}>{goal?.revision ? "Approved goal" : effective === entry.goal ? "Registered goal" : "Proposed goal"}
      {entry.badge && " · " + entry.badge}</span>
    <h1>{entry.name}</h1>
    <p className={styles.goal}>{goal?.revision ? goal.text : entry.goal}</p>
    <details className={styles.progress}>
      <summary><span className={styles.scale} aria-hidden="true">{[1,2,3,4,5].map(n =>
        <i key={n} data-met={n <= (approved?.assessment.score ?? 0)} />)}</span>
        <span data-assessment>{approved ? approved.assessment.score + "/5 · Approved" : "Not rated"}</span>
        <Glyph name="chevron-down" />
      </summary>
      {effective && <p><strong>Assessment goal</strong> · {effective}</p>}
      <p>{approved?.rationale ?? (registered ? "No founder-approved rating yet." : "Agree on a goal before rating this work.")}</p>
      {approved && <Link prefetch={false} href={sessionHref(id, approved.sessionId) + "#decision-" + approved.id}>View approved revision</Link>}
      {!!record.criteria.length && <ul>{record.criteria.map(criterion => <li key={criterion}>{criterion}</li>)}</ul>}
      <div className={styles.links}>
        <button type="button" onClick={showScale}>Rating guide</button>
        {allowed && registered && <>
          <Link href={session + "&focus=goal"} prefetch={false}>Suggest goal edit</Link>
          <Link href={session + "&focus=assessment"} prefetch={false}>Propose assessment</Link>
        </>}
      </div>
    </details>
    <section className={styles.section}>
      <h2>How to check</h2>
      <p>{entry.check}</p>
      <div className={styles.links}>
        {sourceLinks.map(ref => <a href={ref.href} key={ref.href} rel="noreferrer" target="_blank">{ref.label}<Glyph name="arrow-up-right" /></a>)}
        <span className={styles.caption}>{chapter}</span>
        {(record.frames.length > 0 || record.families.length > 0) && <Link prefetch={false} href={design}>Browse linked designs</Link>}
      </div>
      {!!additional.length && <details><summary>More Figma references · {additional.length}</summary>
        <div className={styles.links}>{additional.map(node =>
          <a key={node} href={designFrame(node)} target="_blank" rel="noreferrer">{frameTitles[node] ?? node} ↗</a>)}</div>
      </details>}
      {!entry.frame && !record.frames.length && <p>No exact Figma frame linked yet.</p>}
    </section>
    {evidence && <section className={styles.section}>
      <h2>Evidence review</h2>
      <p>{evidence.observed}</p>
      <p className={styles.caption}>12 Dec 2026 · {evidence.score && !goal?.revision && !approved
        ? "Suggested " + evidence.score + "/5 for the proposed outcome · Unpublished" : "Evidence only"}
        {" · "}<a href={evidence.url} target="_blank" rel="noreferrer">View source ↗</a></p>
    </section>}
    {connections(children, label)}
    {connections(related, "Also connected to")}
    <section className={styles.section}>
      <div className={styles.pair}><h2>Discussion</h2>
        {allowed && <Link prefetch={false} href={session}>{active ? "Resume session" : "Start session"}</Link>}
      </div>
      {!allowed && <p>Founder access is required for notes and sessions.</p>}
      {failed && <p role="status">Session history is unavailable.</p>}
      {allowed && snapshot.author && <ComponentNotes component={item} author={snapshot.author} goals={goals} compact />}
      {sessions.length > 0 && <details><summary>Sessions · {sessions.length}</summary>
        {sessions.map(s => <Link key={s.id} className={styles.row} href={sessionHref(id, s.id) + "&explore=1"} prefetch={false}>{s.title}</Link>)}
        <Link href={sessionHref(id, "new") + "&explore=1"} prefetch={false}>Start another session</Link>
      </details>}
      <div className={styles.links}>
        {allowed && <Link href={mapHref(id, "map", "notes") + "&manage=notes"} prefetch={false}>Notes &amp; decisions</Link>}
        <Link prefetch={false} href={mapHref(id, "history")}>History</Link>
        <Link prefetch={false} href={mapHref(id, "improvements")}>Improvements</Link>
      </div>
    </section>
    <details><summary>Technical context and roadmap</summary>
      <p>{record.overview}</p>
      {other.map(key => <Link key={key} className={styles.row} href={explorerHref(key)} prefetch={false}>{atlas[key].name}</Link>)}
      <div className={styles.links}>
        <Link href={mapHref(id, "map", "evidence")} prefetch={false}>Verification and deployment</Link>
        {record.sources.map(s => <a key={s.href} href={s.href} target="_blank" rel="noreferrer">{s.label} ↗</a>)}
      </div>
    </details>
  </article>;
}

"use client";

import Link from "next/link";
import { atlas, childrenOf, frameTitles, ROOT_ID } from "@/lib/living-map/atlas";
import { designFrame } from "@/lib/living-map/atlas-index";
import { mapHref, mapRoute, type Component } from "@/lib/living-map/component-workspace";
import type { ComponentGoal } from "@/lib/living-map/component-workspace-server";
import { itemGoal } from "@/lib/living-map/directory-items";
import { itemAssessment } from "./directory-model";
import { implementationLabel, verificationLabel, type MapSnapshot } from "./map-model";
import { sessionHref, useSessionIndex } from "./scoped-sessions";
import { ComponentNotes } from "./notes";
import { itemPossibleLinks, type ReviewFeed } from "@/lib/living-map/github-changes";
import { ComponentWorkPanel } from "./work-queue";
import { AuditReview } from "./purchase-review";
import styles from "./atlas-page.module.css";

export const explorerHref = (id: string) => mapHref(id) + "&explore=1";

type Props = { feed: ReviewFeed; item: Component; snapshot: MapSnapshot; goals: ComponentGoal[]; showScale: () => void };

function Children({ ids, snapshot }: { ids: string[]; snapshot: MapSnapshot }) {
  return <div className={styles.list}>
    {ids.map(id => {
      const child = atlas[id];
      const approved = snapshot.assessments?.[id];
      const score = itemAssessment(id, approved, snapshot.designFixture);
      return <Link className={styles.row} key={id} href={explorerHref(id) + "&catalog=1"} prefetch={false}>
        <span><strong>{child.name}</strong><small>{child.overview}</small></span>
        <span data-proposed={child.proposed}>{child.proposed ? "Proposed" : score.label}
          {score.status === "Provisional" && <small>Sample</small>}</span>
        <span aria-hidden="true">›</span>
      </Link>;
    })}
  </div>;
}

export function AtlasPage({ feed, item, snapshot, goals, showScale }: Props) {
  const { id } = item;
  const entry = atlas[id];
  const parent = entry.parent;
  const root = id === ROOT_ID;
  const ids = childrenOf(id);
  const current = snapshot.itemGoals?.[id];
  const registered = itemGoal(item);
  const goal = current?.text ?? registered ?? entry.goal;
  const approved = snapshot.assessments?.[id];
  const score = itemAssessment(id, approved, snapshot.designFixture);
  const allowed = snapshot.notesAllowed;
  const { data, failed } = useSessionIndex(id, allowed, snapshot.checkedAt);
  const sessions = data?.sessions.filter(s => s.status !== "archived") ?? [];
  const active = sessions.find(s => s.status === "active" && s.writable?.includes(id));
  const session = sessionHref(id, active?.id ?? "new") + "&explore=1";
  const design = mapRoute + "?area=designs&component=" + encodeURIComponent(id);
  const related = [...new Set(snapshot.registry.edges.flatMap(edge => {
    if (edge.kind === "belongs_to") return [];
    return edge.from === id ? [edge.to] : edge.to === id ? [edge.from] : [];
  }))].filter(key => Object.hasOwn(atlas, key));
  const visible = new Set(snapshot.registry.components.map(node => node.id));
  const directories = [
    { prefix: "module:", name: "Modules", href: mapRoute, description: "Follow the work from a supplier invoice to a sale." },
    { prefix: "agent:", name: "Agents", href: mapRoute + "?directory=agents", description: "See what each assistant can do and where a person decides." },
    { prefix: "model:", name: "Technologies", href: mapRoute + "?directory=models", description: "Inspect the models behind capture, recognition and intelligence." },
  ];
  const next = entry.proposed ? "What to decide" : "Next check";
  const designed = entry.frames.length > 0 || entry.families.length > 0;
  const review = current?.revision ? "Approved goal" : entry.proposed || !registered ? "Proposed goal" : "Registered goal";
  // Recent pull requests that touch this item's declared paths, for items with or without a journey.
  const possible = itemPossibleLinks(id, feed);

  return <div className={styles.layout}>
    <article className={styles.page} aria-label="Component overview" data-atlas-id={id}>
      <div className={styles.pair}>
        <Link prefetch={false} href={parent ? explorerHref(parent) : mapRoute}>← {parent ? atlas[parent].name : "All modules"}</Link>
        <Link prefetch={false} href={mapHref(id)}>Open inspector</Link>
      </div>
      <div className={styles.title}>
        <h1>{entry.name}</h1>
        {entry.proposed && <span>Proposed</span>}
      </div>
      <p className={styles.intro}>{entry.overview}</p>
      <div className={styles.goal}>
        <div className={styles.pair}><strong>{review}</strong>
          {allowed && registered && <Link href={session + "&focus=goal"} prefetch={false}>Suggest edit</Link>}
        </div>
        <p>{goal ?? "Agree on the outcome before rating this work."}</p>
      </div>
      <a className={styles.jump} href="#progress">Goal progress · {score.label} ↓</a>
      <ComponentWorkPanel snapshot={snapshot} id={id} feed={feed} />
      <AuditReview key={id} id={id} revised={Boolean(current?.revision)} />
      {root ? <>
        <section className={styles.section}><h2>Explore Threadflo</h2>
          <div className={styles.list}>{directories.map(d => <Link key={d.prefix} className={styles.row} href={d.href} prefetch={false}>
            <span><strong>{d.name}</strong><small>{d.description}</small></span>
            <span>{ids.filter(key => key.startsWith(d.prefix) && visible.has(key)).length}</span><span aria-hidden="true">›</span>
          </Link>)}</div>
        </section>
        <section className={styles.section}><h2>Open questions</h2>
          <div className={styles.list}>
            {["workflow:purchase.return", "workflow:purchase.orders", "module:accounting"].filter(key => visible.has(key)).map(key =>
              <Link key={key} className={styles.row} href={explorerHref(key) + "&catalog=1"} prefetch={false}>
                <span><strong>{atlas[key].name}</strong><small>{atlas[key].next}</small></span>
                <span>{atlas[key].proposed ? "Proposed" : "Review"}</span><span aria-hidden="true">›</span>
              </Link>)}
          </div>
        </section>
      </> : ids.length > 0 && <section className={styles.section}>
        <h2>{entry.proposed ? "Proposed steps" : "Inside " + entry.name}</h2>
        <Children ids={ids.filter(key => visible.has(key))} snapshot={snapshot} />
      </section>}
      {!ids.length && <section className={styles.section}><h2>{next}</h2><p className={styles.panel}>{entry.next}</p></section>}

      <section className={styles.section}>
        <div className={styles.pair}><h2>Designs</h2>
          {root && <Link prefetch={false} href={mapRoute + "?area=designs"}>All merchant designs →</Link>}
          {!root && designed && <Link prefetch={false} href={design}>Browse linked designs →</Link>}
        </div>
        {root ? <p>Browse Figma screens and the corresponding app captures.</p> : entry.frames.length > 0 ? <div className={styles.frames}>
          {entry.frames.slice(0, 4).map(node => <a key={node} target="_blank" rel="noreferrer" aria-label={"Open in Figma · " + (frameTitles[node] ?? node)} href={designFrame(node)}>{frameTitles[node] ?? node} →</a>)}
        </div> : <p>{designed ? "See related screens and reviewed app captures." : "No exact Figma frame linked yet."}</p>}
      </section>
      <div className={styles.more}>
        <details><summary>Code, tests and sources</summary>
          {entry.sources.map(source => <a key={source.href} target="_blank" rel="noreferrer" href={source.href}>{source.label} →</a>)}
          <Link prefetch={false} href={mapHref(id, "map", "evidence")}>Verification and deployment evidence →</Link>
        </details>
        {possible.length > 0 && <details><summary>{possible.length === 1 ? "1 possible pull request" : possible.length + " possible pull requests"}</summary>
          {possible.map(p => <a key={p.number} target="_blank" rel="noreferrer" href={"https://github.com/Mady356/threadflo/pull/" + p.number + "/files"}>
            #{p.number} · {p.state} · {p.basedOn ? "Based on #" + p.basedOn : "Touches this item's files"} →</a>)}
        </details>}
        {related.length > 0 && <details><summary>Connected components · {related.length}</summary>
          {related.filter(key => visible.has(key)).map(key => <Link prefetch={false} key={key} href={explorerHref(key) + "&catalog=1"}>{atlas[key].name} →</Link>)}
        </details>}
      </div>
    </article>

    <aside className={styles.side} aria-label="Progress and discussion" id="progress">
      <div className={styles.progress}>
        <div className={styles.pair}><h2>Goal progress</h2>
          <button type="button" onClick={showScale}>Rating guide →</button>
        </div>
        <strong data-assessment>{score.label}{score.status && " · " + score.status}</strong>
        <div className={styles.scale} aria-hidden="true">{[1, 2, 3, 4, 5].map(n => <i key={n} data-met={n <= score.score} />)}</div>
        <p>{approved ? approved.rationale : !registered ? "Agree on the goal before rating this work." :
          score.status ? "This score is a design example." : "No approved assessment for this goal yet."}</p>
        {approved && <Link prefetch={false} href={sessionHref(id, approved.sessionId) + "#decision-" + approved.id}>View assessment and evidence →</Link>}
        {entry.criteria.length > 0 && <details>
          <summary>How to assess this goal</summary>
          <p>{current?.revision ? "Check that these suggested criteria still fit the approved goal." : "Suggested checks for this goal"}</p>
          <ul>{entry.criteria.map(criterion => <li key={criterion}>{criterion}</li>)}</ul>
          <p>Rate the whole outcome against the evidence. Each child keeps its own score.</p>
        </details>}
        {allowed && registered && <Link prefetch={false} href={session + "&focus=assessment"}>Propose assessment →</Link>}
      </div>
      <section><h3>What we know</h3>
        <p>{entry.proof}</p>
        <small>{implementationLabel(item)} · {verificationLabel[item.state] ?? "Unverified"}</small>
      </section>
      {ids.length > 0 && <section><h3>{next}</h3><p>{entry.next}</p></section>}
      {allowed && snapshot.author && <ComponentNotes checkedAt={snapshot.checkedAt} component={item} author={snapshot.author} goals={goals} compact />}
      {allowed ? <section>
        <h3>Discussion</h3>
        {failed && <p role="status">Session history is unavailable.</p>}
        <Link className={styles.primary} href={session} prefetch={false}>{active ? "Resume session" : "Start session"}</Link>
        {sessions.length > 0 && <details><summary>Sessions · {sessions.length}</summary>
          {sessions.map(s => <Link key={s.id} href={sessionHref(id, s.id) + "&explore=1"} prefetch={false}>{s.title}</Link>)}
          <Link href={sessionHref(id, "new") + "&explore=1"} prefetch={false}>Start a new session</Link>
        </details>}
        <div className={styles.pair}>
          <Link prefetch={false} href={mapHref(id, "map", "notes") + "&manage=notes"}>Notes &amp; decisions</Link>
          <Link prefetch={false} href={mapHref(id, "history")}>History →</Link>
        </div>
      </section> : <section><p>Founder access is required for notes and sessions.</p></section>}
    </aside>
  </div>;
}

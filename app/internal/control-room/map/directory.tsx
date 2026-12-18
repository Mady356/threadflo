"use client";

import Link from "next/link";
import { mapHref, type Component } from "@/lib/living-map/component-workspace";
import type { ComponentGoal } from "@/lib/living-map/component-workspace-server";
import type { MapSnapshot, Inspector } from "./map-model";
import { areaName } from "./map-model";
import { cardDescription, itemGoal } from "@/lib/living-map/directory-items";
import type { ApprovedAssessment } from "@/lib/living-map/scoped-session";
import { brainGoalSource, directories, itemAssessment, itemBrief, type Directory } from "./directory-model";
import { ComponentNotes } from "./notes";
import { MapDialog } from "./map-dialog";
import { sessionHref, useSessionIndex } from "./scoped-sessions";
import styles from "./workspace.module.css";

export function DirectoryCard({ item, selected, fixture, approved, open }: {
  item: Component; selected: boolean; fixture?: boolean; approved?: ApprovedAssessment; open: () => void;
}) {
  const [desktop, mobile] = cardDescription(item);
  const assessment = itemAssessment(item.id, approved, fixture);
  return <button type="button" className={styles.directoryCard} aria-current={selected || undefined} data-component={item.id} onClick={open}>
    <strong>{areaName(item)}</strong>
    <span className={styles.cardAssessment} data-rated={Boolean(assessment.status)}>{assessment.label}</span>
    <span className={styles.cardDescription}><span className={styles.desktopOnly}>{desktop}</span><span className={styles.mobileOnly}>{mobile}</span></span>
    <span className={styles.cardArrow} aria-hidden="true">›</span>
  </button>;
}

export function DirectoryInspector({ item, directory, snapshot, goals, close, showScale, select, setTab, browseMembers, showConnections }: {
  item: Component; directory: Directory; snapshot: MapSnapshot; goals: ComponentGoal[];
  close: () => void; showScale: () => void; select: (id: string) => void; setTab: (tab: Inspector) => void;
  browseMembers: () => void; showConnections: () => void;
}) {
  const { data: knowledge, failed } = useSessionIndex(item.id, snapshot.notesAllowed);
  const saved = knowledge?.sessions.filter(session => session.status !== "archived") ?? [];
  const writable = saved.find(session => session.status === "active" && session.writable?.includes(item.id));
  const approved = snapshot.assessments?.[item.id];
  const assessment = itemAssessment(item.id, approved, snapshot.designFixture);
  const brief = itemBrief(item.id);
  const currentGoal = snapshot.itemGoals?.[item.id];
  const registeredGoal = itemGoal(item);
  const source = brainGoalSource(item.id);
  const hasMembers = snapshot.registry.edges.some(edge => edge.to === item.id && edge.kind === "belongs_to");
  const session = sessionHref(item.id, writable?.id ?? "new");
  const assessmentHref = approved ? sessionHref(item.id, approved.sessionId) + "#decision-" + approved.id : session + "&focus=assessment";
  const outputs = knowledge?.outputs ?? [];

  return <aside className={styles.directoryInspector} aria-label="Component inspector" id="component-inspector">
    <button type="button" className={styles.directoryBack} onClick={close}>‹ &nbsp;All {directories[directory].name.toLowerCase()}</button>
    <div className={styles.hqSectionHeading}>
      <h2>{areaName(item)}</h2>
      <button type="button" className={styles.textButton} onClick={showConnections}>Connections →</button>
    </div>
    <Link href={mapHref(item.id) + "&explore=1&catalog=1"} prefetch={false}>Explore {areaName(item)} →</Link>
    {snapshot.notesAllowed && <Link className={styles.hqPrimary} href={session} prefetch={false}>Open scoped session</Link>}
    <div className={styles.hqProgress}>
      <div className={styles.hqSectionHeading}>
        <div className={styles.hqScore}>
          <strong data-assessment>{assessment.label}{assessment.status && <span className={styles.visuallyHidden}> · {assessment.status}</span>}</strong>
          <button type="button" className={styles.textButton} onClick={showScale} aria-label="Open goal progress scale">Goal progress</button>
        </div>
        {snapshot.notesAllowed && registeredGoal && <Link href={assessmentHref} prefetch={false}>{approved ? "View assessment →" : "Propose assessment →"}</Link>}
      </div>
      <div className={styles.hqMeter} aria-hidden="true">{[1, 2, 3, 4, 5].map(level => <i key={level} data-met={level <= assessment.score} />)}</div>
      <p>{approved ? approved.assessment.milestone ?? "Goal met." :
        currentGoal ? "Review evidence against the updated goal." : brief?.milestone ?? "Review evidence against this goal."}</p>
    </div>
    <section className={styles.hqInspectorSection}>
      <h3>Overarching goal</h3>
      <p>{currentGoal?.text ?? registeredGoal ?? item.summary}</p>
      <div className={styles.hqSectionHeading}>
        {currentGoal ? <span className={styles.meta}>Approved HQ wording</span> : source &&
          <a href={source.href} target="_blank" rel="noreferrer">{source.label}</a>}
        {snapshot.notesAllowed && registeredGoal && <Link href={session + "&focus=goal"} prefetch={false}>Suggest edit</Link>}
      </div>
    </section>
    <div className={styles.hqInspectorSection}>
      {snapshot.author ? <ComponentNotes component={item} author={snapshot.author} goals={goals} compact /> :
        <section><h3>Notes</h3><p>Founder access is required to view notes.</p></section>}
    </div>
    <section className={styles.hqInspectorSection}>
      <h3>Output</h3>
      {outputs.map(output => <article key={output.sessionId + output.id} className={styles.hqOutput}>
        <strong>{output.title}</strong>
        <p>{output.summary}</p>
        {output.source && <a href={output.source} rel="noreferrer" target="_blank">Open artifact</a>}
        <Link href={sessionHref(item.id, output.sessionId) + "#output-" + output.id} prefetch={false}>Open source session →</Link>
      </article>)}
      {!outputs.length && <p role="status">{!snapshot.notesAllowed ? "Founder access is required to view output." : failed ? "Saved output is unavailable." :
        !knowledge ? "Loading output…" : "No output saved for this item yet."}</p>}
    </section>
    {brief?.showAssessmentReview && <dl className={styles.hqReview}>
      <div><dt>Review status</dt><dd>{approved ? "Assessment approved" : "Awaiting assessment"}</dd></div>
      {brief.rows.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}
    </dl>}
    {approved && <details><summary>{approved.assessment.fixture ? "Test fixture · Assessment rationale and evidence" : "Assessment rationale and evidence"}</summary>
      <p>{approved.rationale}</p>
      <ul>{approved.evidence.map(url => <li key={url}><a href={url} target="_blank" rel="noreferrer">{url}</a></li>)}</ul>
      <Link href={assessmentHref} prefetch={false}>Open approved assessment</Link>
    </details>}
    <div className={styles.hqInspectorLinks}>
      <details><summary>Evidence and related work</summary>
        {brief && <>
          {!brief.showAssessmentReview && <dl className={styles.facts}>
            {(snapshot.designFixture ? brief.fixtureRows ?? brief.rows : brief.rows).map(([name, value]) =>
              <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}
          </dl>}
          <p><a href={brief.reference.url} target="_blank" rel="noreferrer">{brief.reference.title}</a></p>
          <button type="button" className={styles.textButton} onClick={() => brief.relation.id ? select(brief.relation.id) : setTab("work")}>
            {brief.relation.name}
          </button>
        </>}
        <button className={styles.textButton} type="button" onClick={() => setTab("evidence")}>View verification, deployment and source evidence</button>
        <button className={styles.textButton} type="button" onClick={() => setTab("work")}>View related work</button>
        {hasMembers && <button className={styles.textButton} type="button" onClick={browseMembers}>Browse workflows and components</button>}
        {snapshot.notesAllowed && <Link href={mapHref(item.id, "map", "notes") + "&manage=notes"} prefetch={false}>Manage component notes</Link>}
      </details>
      {snapshot.notesAllowed && <button type="button" className={styles.textButton} onClick={() => setTab("notes")}>Notes &amp; decisions</button>}
      {saved.length > 0 && <details><summary>Resume a session</summary>
        <ul>{saved.map(record => <li key={record.id}><Link href={sessionHref(item.id, record.id)} prefetch={false}>{record.title}</Link></li>)}</ul>
      </details>}
      {snapshot.notesAllowed && <Link href={sessionHref(item.id, "new")} prefetch={false}>Start session</Link>}
    </div>
  </aside>;
}

export const goalScale = [
  ["Goal defined", "Most of the work is still ahead."],
  ["Early progress", "A limited example works. Major gaps remain."],
  ["Core path works", "The main use case works under known conditions."],
  ["Close to goal", "The intended use is proven. Specific gaps remain."],
  ["Goal met", "Evidence meets every agreed success criterion."],
];

export function GoalProgressGuide({ close }: { close: () => void }) {
  return <MapDialog label="Goal progress" close={close}>
    <span className={styles.eyebrow}>Living Map</span>
    <h2>Goal progress</h2>
    <p>How close is this item to its stated goal?</p>
    <ol className={styles.scaleGuide}>{goalScale.map(([name, description], index) =>
      <li key={name}><strong>{index + 1}</strong><div><strong>{name}</strong><p>{description}</p></div></li>)}</ol>
    <p>Not rated means a review is still needed. Prototype scores are provisional examples.</p>
    <div className={styles.dialogActions}><button type="button" onClick={close}>Close</button></div>
  </MapDialog>;
}

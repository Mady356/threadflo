"use client";

import Link from "next/link";
import type { Component } from "@/lib/living-map/component-workspace";
import { mapHref } from "@/lib/living-map/component-workspace";
import type { MapSnapshot, Inspector } from "./map-model";
import { areaName } from "./map-model";
import { cardDescription, itemGoal } from "@/lib/living-map/directory-items";
import type { ApprovedAssessment } from "@/lib/living-map/scoped-session";
import { directories, itemAssessment, itemBrief, itemType, type Directory } from "./directory-model";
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

export function DirectoryInspector({ item, directory, snapshot, close, showScale, select, setTab, browseMembers }: {
  item: Component; directory: Directory; snapshot: MapSnapshot; close: () => void; showScale: () => void;
  select: (id: string) => void; setTab: (tab: Inspector) => void; browseMembers: () => void;
}) {
  const { data: knowledge, failed } = useSessionIndex(item.id, snapshot.notesAllowed);
  const focus = knowledge?.decisions.find(record => record.status === "approved" && !record.assessment && record.authority && record.components.includes(item.id));
  const saved = knowledge?.sessions.filter(session => session.status !== "archived") ?? [];
  const brief = itemBrief(item.id);
  const approved = snapshot.assessments?.[item.id];
  const assessment = itemAssessment(item.id, approved, snapshot.designFixture);
  const relation = brief?.relation;
  const target = relation?.id;
  const title = areaName(item);
  const hasMembers = snapshot.registry.edges.some(edge => edge.to === item.id && edge.kind === "belongs_to");
  const focusLink = focus && sessionHref(item.id, focus.sessionId) + "#decision-" + focus.id;
  return <aside className={styles.directoryInspector} aria-label="Component inspector" id="component-inspector">
    <button type="button" className={styles.directoryBack} onClick={close}>‹ &nbsp;All {directories[directory].name.toLowerCase()}</button>
    <span className={styles.eyebrow}>{itemType(item)}</span>
    <h2>{title}</h2>
    <p className={styles.directoryGoal}>Goal · {itemGoal(item) ?? item.summary}</p>
    <button className={styles.scaleControl} type="button" onClick={showScale} aria-label="Open goal progress scale">
      <strong>Goal progress</strong><span data-assessment>{assessment.label}{assessment.status && " · " + assessment.status}</span><span>Scale ›</span>
    </button>
    <section className={styles.directoryEvidence}>
      <h3 className={styles.eyebrow}>{brief?.evidenceTitle ?? "Evidence"}</h3>
      {brief ? <>
        <dl>
          {brief.showAssessmentReview && <div>
            <dt>Review status</dt><dd>{approved ? "Assessment approved" : "Awaiting assessment"}</dd>
          </div>}
          {(snapshot.designFixture ? brief.fixtureRows ?? brief.rows : brief.rows).map(([name, value]) =>
            <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}
        </dl>
        <p className={styles.directoryReference}><a href={brief.reference.url} target="_blank" rel="noreferrer">
          {brief.reference.title} &nbsp;›
        </a></p>
      </> : <>
        <p>{item.gap ?? "Review the registered sources and verify the workflow against the stated goal."}</p>
        <button type="button" className={styles.textButton} onClick={() => setTab("evidence")}>Open source evidence ›</button>
      </>}
    </section>
    <section className={styles.directoryRelation}>
      <h3 className={styles.eyebrow}>{relation?.title ?? "Related work"}</h3>
      {relation && <button type="button" className={styles.relationCard} onClick={() => target ? select(target) : setTab("work")}>
        {relation.name}<span aria-hidden="true">›</span>
      </button>}
      {focus && !failed && focusLink && !snapshot.designFixture ? <p>
        <Link href={focusLink} prefetch={false}>{focus.text}</Link>
        <small>{focus.authority?.mode === "fixture" ? "Test fixture · Verified wording" : "Direction approved"}</small>
      </p> : <p>{relation?.detail ?? (failed ? "Decision records are unavailable." : "No verified direction is recorded for this area.")}</p>}
    </section>
    <section className={styles.directoryMilestone}>
      <h3 className={styles.eyebrow}>{approved ? "Next milestone" : brief?.milestoneTitle ?? "First review"}</h3>
      <p>{approved ? approved.assessment.milestone ?? "Goal met." :
        brief?.milestone ?? "Review the current evidence and agree on a next milestone for this goal."}</p>
      {approved && <details>
        <summary>{approved.assessment.fixture ? "Test fixture · Assessment rationale and evidence" : "Assessment rationale and evidence"}</summary>
        <p>{approved.rationale}</p>
        <ul>{approved.evidence.map(url => <li key={url}><a href={url} target="_blank" rel="noreferrer">{url}</a></li>)}</ul>
        <Link href={sessionHref(item.id, approved.sessionId) + "#decision-" + approved.id} prefetch={false}>Open approved assessment</Link>
      </details>}
    </section>
    <section className={styles.directoryNext}>
      <h3 className={styles.eyebrow}>Next action</h3>
      <div className={styles.directoryActions}>
        {snapshot.notesAllowed && <Link className={styles.primary} href={sessionHref(item.id, "new")} prefetch={false}>Start session</Link>}
        <button type="button" onClick={() => setTab("notes")}>Notes &amp; decisions</button>
      </div>
    </section>
    <div className={styles.directoryExtra}>
      {saved.length > 0 && <details>
        <summary>Resume a session</summary>
        <ul>{saved.map(session => <li key={session.id}><Link href={sessionHref(item.id, session.id)} prefetch={false}>{session.title}</Link></li>)}</ul>
      </details>}
      <details>
        <summary>More area details</summary>
        <div className={styles.areaLinks}>
          <button className={styles.textButton} type="button" onClick={() => setTab("evidence")}>View verification, deployment and source evidence</button>
          <button className={styles.textButton} type="button" onClick={() => setTab("work")}>View related work</button>
          {hasMembers && <button className={styles.textButton} type="button" onClick={browseMembers}>Browse workflows and components</button>}
          {snapshot.notesAllowed && <Link href={mapHref(item.id, "map", "notes") + "&manage=notes"} prefetch={false}>Manage component notes</Link>}
        </div>
      </details>
    </div>
  </aside>;
}

const scale = [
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
    <ol className={styles.scaleGuide}>{scale.map(([name, description], index) =>
      <li key={name}><strong>{index + 1}</strong><div><strong>{name}</strong><p>{description}</p></div></li>)}</ol>
    <p>Not rated means a review is still needed. Prototype scores are provisional examples.</p>
    <div className={styles.dialogActions}><button type="button" onClick={close}>Close</button></div>
  </MapDialog>;
}

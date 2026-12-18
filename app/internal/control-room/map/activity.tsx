"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { atlas } from "@/lib/living-map/atlas";
import { containsOrigin, mapHref, type Component, type ComponentOrigin } from "@/lib/living-map/component-workspace";
import type { ComponentGoal } from "@/lib/living-map/component-workspace-server";
import { decisionStatusLabel, decisionRecordedTime } from "@/lib/living-map/scoped-session";
import { formatTime, label } from "../control-room-model";
import { FollowUpEvidence, originHref, type FollowUp } from "../linked-engineering";
import { goalHref } from "../goals/workspace-location";
import { activeGoal, areaName, type MapSnapshot } from "./map-model";
import { Reference } from "./inspector";
import { sessionHref, useDecisionHistory, useSessionIndex } from "./scoped-sessions";
import styles from "./workspace.module.css";

type Queue = "Needs you" | "In progress" | "Suggested";
type RecordRow = {
  id: string;
  title: string;
  summary: string;
  source: "Session" | "Decision" | "Goal" | "Finding" | "Investigation";
  components: string[];
  href: string;
  action: string;
  next: string;
  group?: Queue;
  at?: string;
  timeLabel?: "Last changed" | "Created";
  evidence?: ReactNode;
};

const recordTime = (value: string) => value.length === 10 ? value : formatTime(value);
const openWork = (goal: ComponentGoal) => !["completed", "cancelled"].includes(goal.status) || goal.followUp?.state === "awaiting_integration";

export function ActivityWorkspace({ area, data, component, selected, select, filter }: {
  area: "improvements" | "history"; data: MapSnapshot; component?: Component; selected: string | null; select: (id: string | null) => void; filter: (id: string) => void;
}) {
  const componentFilter = component?.id ?? "";
  const [sourceFilter, setSourceFilter] = useState("");
  const [compare, setCompare] = useState(false);
  const history = area === "history";
  const { data: knowledge, failed } = useSessionIndex(undefined, data.notesAllowed);
  const decisionHistory = useDecisionHistory(componentFilter, history && data.notesAllowed);
  const components = (origin: ComponentOrigin) => data.registry.components.filter(item => containsOrigin(item, origin));
  const moduleFor = (nodes: Component[]) => nodes.find(item => item.id === component?.id)
    ?? nodes.find(item => item.kind === "module") ?? nodes[0];
  const nextFor = (goal: ComponentGoal) => goal.followUp?.state === "awaiting_integration" ? "Review the candidate and its integration evidence."
    : goal.status === "awaiting_approval" ? "Review the exact engineering plan and its verification requirements."
      : goal.status === "human_review" ? "Review the recorded candidate and the verification results."
        : goal.blockedBy ? "Review the blocking goal before continuing."
          : activeGoal(goal) ? "Open the goal to inspect the current stage and required checks."
            : "Open the goal to review its scope and the next available action.";
  const goals: ComponentGoal[] = data.work.goals;
  const goalRows = goals.flatMap<RecordRow>(goal => {
    const nodes = components(goal.origin), target = moduleFor(nodes), href = goalHref(goal.id, target?.id);
    const shared = {
      source: "Goal" as const, components: target ? [target.id, ...nodes.filter(item => item !== target).map(item => item.id)] : [],
      href, action: "Open goal", next: nextFor(goal),
    };
    if (!history) return openWork(goal) ? [{ ...shared, id: "goal:" + goal.id, title: goal.objective, summary: label(goal.status),
      group: activeGoal(goal) && !["awaiting_approval", "human_review"].includes(goal.status) ? "In progress" : "Needs you",
      evidence: <GoalEvidence goal={goal} /> }] : [];
    const saved = { ...shared, id: "goal:" + goal.id, title: goal.objective, summary: label(goal.status),
      at: goal.updatedAt ? new Date(goal.updatedAt).toISOString() : undefined, evidence: <GoalEvidence goal={goal} /> };
    return [saved, ...goal.history.events.map((event, index) => ({
      ...shared, id: "event:" + goal.id + ":" + index, title: event.summary, summary: goal.objective, at: event.at,
      next: "This event retains the result recorded at the time.",
      evidence: <><p>{event.result ? label(event.result) : "Result not recorded"}</p>{event.revision && <code>{event.revision}</code>}
        <details><summary>Original event details</summary>{event.contract && <p>Contract <code>{event.contract}</code></p>}
          {event.artifact && <p>Artifact <code>{event.artifact}</code></p>}
          <Link href={originHref(goal.origin)} prefetch={false}>Open originating record</Link></details></>,
    }))];
  });
  const sessionRows: RecordRow[] = (knowledge?.sessions ?? []).filter(item => history || item.status !== "archived").map(item => ({
    id: "session:" + item.id, title: item.title, summary: history ? "Saved session · " + label(item.status) : item.objective,
    source: "Session", components: item.components, at: item.updated, href: sessionHref(item.components.includes(componentFilter) ? componentFilter : item.components[0], item.id),
    action: "Open session", next: item.status === "paused" ? "Resume the saved session when you’re ready." : "Open the session to review its objective and pinned context.",
    group: item.status === "active" ? "In progress" : "Needs you",
    evidence: <p>Open the session activity to inspect its pinned revision and recorded changes.</p>,
  }));
  const visibleDecisions = history ? decisionHistory.decisions
    : (knowledge?.decisions ?? []).filter(item => !["approved", "superseded"].includes(item.status));
  const decisions: RecordRow[] = visibleDecisions.map(item => {
    const time = history ? decisionRecordedTime(item.updated, item.created) : undefined;
    return {
      id: "decision:" + item.id, title: item.text, summary: decisionStatusLabel(item),
      source: "Decision", components: item.components, href: sessionHref(item.components.includes(componentFilter) ? componentFilter : item.components[0], item.sessionId) + "#decision-" + item.id,
      action: "Open decision", next: item.status === "awaiting_approval" ? "Review the exact proposed wording."
        : item.status.startsWith("sync_") ? "Review the exact Brain write and its current authority."
          : "Open the original session for the record and its history.",
      group: item.status === "draft" ? "In progress" : "Needs you",
      at: time?.at,
      timeLabel: time?.label,
      evidence: item.authority ? <><p>Original wording revision</p><code>{item.authority.revision}</code>
        {item.authority.reference && <p><Reference reference={item.authority.reference} revision={null}>View Brain source</Reference></p>}</> :
        <p>Verified authority is unavailable for this record.</p>,
    };
  });
  const findings: RecordRow[] = history ? [] : data.registry.findings.filter(item => item.status !== "resolved").map(item => {
    const origin = { kind: "finding" as const, id: item.id };
    const nodes = components(origin), target = moduleFor(nodes);
    return { id: "finding:" + item.id, title: item.summary, summary: item.id + " · " + label(item.status),
      source: "Finding", components: target ? [target.id, ...nodes.map(node => node.id)] : [], href: originHref(origin),
      action: "Open finding", next: item.action, group: data.registry.approvals.some(record => record.finding === item.id) ? "Needs you" : "Suggested",
      evidence: <p>{item.id} · {label(item.severity)} · {item.owner}</p> };
  });
  const investigations: RecordRow[] = data.registry.investigations.filter(item => history || item.status !== "accepted").map(item => {
    const origin = { kind: "investigation" as const, id: item.id }, nodes = components(origin), target = moduleFor(nodes);
    return { id: "investigation:" + item.id, title: item.title, summary: item.id + " · " + label(item.status),
      source: "Investigation", components: target ? [target.id, ...nodes.map(node => node.id)] : [], href: originHref(origin),
      action: "Open investigation", next: history ? "Inspect the preserved findings and their review." : "Review the evidence and decide whether to prepare scoped work.",
      group: "Suggested", evidence: <p>{item.summary}</p> };
  });
  const registryRecords: RecordRow[] = history ? data.registry.decisions.map(item => ({
    id: "reference:" + item.id, title: item.title, summary: "Approved Brain direction", source: "Decision", components: ["module:observability"],
    href: item.reference, action: "View Brain record", next: item.rationale, evidence: <p>Recorded revision <code>{item.revision}</code></p>,
    at: /^\d{4}-\d{2}-\d{2}$/.test(item.revision) ? item.revision : undefined,
  })) : [];
  const records = [...sessionRows, ...decisions, ...goalRows, ...findings, ...investigations, ...registryRecords]
    .filter(item => (!componentFilter || item.components.includes(componentFilter)) && (!sourceFilter || item.source === sourceFilter));
  const dated = history ? records.filter(item => item.at).sort((a, b) =>
    Date.parse(b.at!) - Date.parse(a.at!) || a.id.localeCompare(b.id)) : [];
  const undated = history ? records.filter(item => !item.at) : [];
  const current = records.find(item => item.id === selected) ?? dated[0] ?? records[0];
  const componentName = (item: RecordRow) => {
    const target = data.registry.components.find(node => node.id === item.components[0]);
    return target ? areaName(target) : item.source;
  };
  const comparison = history && compare;
  const entries = (items: RecordRow[]) => items.length ? items.map(item =>
    <button key={item.id} type="button" className={styles.activityRow} data-history={history} aria-pressed={current?.id === item.id}
      onClick={() => { setCompare(false); select(item.id); }}>
      <strong>{item.title}</strong><span>{componentName(item)} · {item.summary}{item.at && <> · {item.timeLabel && item.timeLabel + " "}
        <time dateTime={item.at}>{recordTime(item.at)}</time></>}</span>
    </button>) : <p className={styles.meta}>No records match this view.</p>;

  function queueEntries(group: Queue) {
    const items = records.filter(item => item.group === group);
    const limit = group === "Needs you" ? 2 : 1;
    const visible = items.slice(0, limit);
    if (current?.group === group && !visible.includes(current)) visible.push(current);
    const remainder = items.filter(item => !visible.includes(item));
    return <><div className={styles.activityRows}>{entries(visible)}</div>
      {remainder.length > 0 && <details className={styles.moreRows}>
        <summary>Show {remainder.length} more</summary><div className={styles.activityRows}>{entries(remainder)}</div>
      </details>}
    </>;
  }

  return <div className={styles.columns}>
    <section className={styles.canvas} aria-label={area === "history" ? "History" : "Improvements"}>
      <div className={styles.filters}>
        {history && <button type="button" onClick={() => { setCompare(false); filter(""); }}>All activity</button>}
        <label><span className={styles.visuallyHidden}>Filter by component</span>
          <select value={componentFilter} onChange={event => { filter(event.target.value); }}>
            <option value="">{history ? "By component" : "All components"}</option>
            {data.registry.components.map(item => <option key={item.id} value={item.id}>{atlas[item.id]?.name ?? areaName(item)}</option>)}
          </select>
        </label>
        {history ? <button type="button" aria-pressed={comparison} onClick={() => setCompare(value => !value)}>Compare revisions</button>
          : <><button type="button" aria-pressed={sourceFilter === "Session"} onClick={() => { setSourceFilter(sourceFilter === "Session" ? "" : "Session"); select(null); }}>My sessions</button>
            <label><span className={styles.visuallyHidden}>Filter by source</span><select value={sourceFilter} onChange={event => { setSourceFilter(event.target.value); select(null); }}>
              <option value="">All sources</option>{["Session", "Decision", "Goal", "Finding", "Investigation"].map(item => <option key={item}>{item}</option>)}</select></label></>}
      </div>
      {failed && <p role="status">The session ledger is unavailable. Repository records are still shown.</p>}
      {history ? <>
        <h2>What changed and why</h2>
        <div className={styles.activityRows} role="group" aria-label="Dated records">{entries(dated)}</div>
        {undated.length > 0 && <details className={styles.moreRows} open={Boolean(current && !current.at) || undefined}>
          <summary>Records without a recorded time</summary><div className={styles.activityRows}>{entries(undated)}</div>
        </details>}
        {decisionHistory.failed && <p role="status">Decision history could not be loaded.</p>}
        {(decisionHistory.next || decisionHistory.failed) && <button type="button" disabled={decisionHistory.pending} onClick={decisionHistory.loadMore}>
          {decisionHistory.pending ? "Loading older decisions…" : decisionHistory.failed ? "Retry decision history" : "Load older decisions"}
        </button>}
        {data.work.more && <p className={styles.meta}>Showing the latest linked goals from the local ledger.</p>}
        <p className={styles.caption}>Every entry retains its original scope, environment and source.</p>
      </> : <>
        {(["Needs you", "In progress", "Suggested"] as const).map(group => <section className={styles.queue} key={group}>
          <h2>{group}</h2>{queueEntries(group)}
        </section>)}
        <p className={styles.caption}>Only actionable work appears in this queue.</p>
      </>}
    </section>
    <aside className={styles.inspector} aria-label={history ? "Recorded result" : "Selected improvement"}>
      {comparison ? <RevisionComparison data={data} /> : current ? <>
        <span className={styles.eyebrow}>{history ? "Recorded result" : "Selected improvement"}</span>
        <h2>{current.title}</h2><p>{componentName(current)}</p>
        <section><h3 className={styles.eyebrow}>{history ? "Recorded status" : "Next step"}</h3>
          <p className={styles.inspectorLead}>{history ? current.summary : current.next}</p>
          {current.at && <p>{current.timeLabel && current.timeLabel + " "}<time dateTime={current.at}>{recordTime(current.at)}</time></p>}
          {!history && <p>Engineering execution requires separate authorization.</p>}
        </section>
        <section><h3 className={styles.eyebrow}>{history ? "Source and limits" : "Available evidence"}</h3>
          {history && <p>{current.next}</p>}{current.evidence}
        </section>
        <div className={styles.inspectorActions}>
          {current.href.startsWith("/") ? <Link className={styles.primary} href={current.href} prefetch={false}>{current.action}</Link>
            : <a className={styles.primary} href={current.href} target="_blank" rel="noreferrer">{current.action}</a>}
          {!history && current.components[0] && <Link className={styles.button} href={mapHref(current.components[0], "map", "evidence")} prefetch={false}>Review evidence</Link>}
        </div>
      </> : <><h2>{history ? "Recorded result" : "Selected improvement"}</h2><p>Choose a record to see more.</p></>}
    </aside>
  </div>;
}

function GoalEvidence({ goal }: { goal: ComponentGoal }) {
  const { observation, origin, candidates, events } = goal.history;
  return <details><summary>Evidence chain</summary>
    {origin && <p>Origin revision <code>{origin.revision}</code> · {formatTime(origin.at)}</p>}
    {observation && <p>{formatTime(observation.at)} · {label(observation.state)} · {label(observation.environment)} · {label(observation.scope)}</p>}
    <ol>{events.map((event, index) => <li key={event.kind + event.at + index}>
      <strong>{event.summary}</strong><p>{formatTime(event.at)}{event.result && " · " + label(event.result)}
        {event.revision && <> · <code>{event.revision}</code></>}</p>
      {event.contract && <p>Contract <code>{event.contract}</code></p>}
      {event.artifact && <p>Artifact <code>{event.artifact}</code></p>}
    </li>)}</ol>
    {goal.followUp && <FollowUpEvidence record={goal.followUp as FollowUp} />}
    {candidates.length > 0 && <details><summary>Candidate checks</summary><ul>{candidates.map((candidate, index) =>
      <li key={candidate.artifact + index}>{candidate.passed ? "Passed" : "Failed"} · {candidate.checkCount} checks
        {candidate.at && " · " + formatTime(candidate.at)} · Source <code>{candidate.revision}</code>
        <p>Artifact <code>{candidate.artifact}</code></p></li>)}</ul></details>}
    <Link href={originHref(goal.origin)} prefetch={false}>Open originating record</Link>
  </details>;
}

function RevisionComparison({ data }: { data: MapSnapshot }) {
  return <>
    <h2>Compare revisions</h2>
    <section><h3 className={styles.eyebrow}>Workspace source</h3><p><code>{data.registry.revision ?? "Unavailable"}</code></p></section>
    <section><h3 className={styles.eyebrow}>Recorded release check</h3>
      <p><Reference reference={data.registry.release.reference} revision={data.registry.release.revision}>{data.registry.release.revision}</Reference></p>
      <p>{data.registry.release.scope}</p>
    </section>
    <p>{data.registry.revision === data.registry.release.revision ? "The release check covers the current source." : "The recorded release check covers a different source revision."}</p>
  </>;
}

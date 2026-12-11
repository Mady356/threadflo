"use client";

import { useState, type ReactNode } from "react";
import {
  describeReason, evidenceHref, formatRate, formatTime, label, observations, stateLabels,
  type EvidenceSelection, type Snapshot,
} from "./control-room-model";
import styles from "./control-room.module.css";

export function EvidenceLink({ reference, revision }: { reference: string; revision: string | null }) {
  const url = evidenceHref(reference, revision);
  return url ? <a href={url} target="_blank" rel="noreferrer">{reference}</a> : <span>{reference}</span>;
}

export function Fact({ title, children }: { title: string; children: ReactNode }) {
  return <div><dt>{title}</dt><dd>{children}</dd></div>;
}

export function Status({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "attention" | "observed" }) {
  return <span className={styles.status} data-tone={tone}>{children}</span>;
}

function References({ references, revision }: { references: readonly string[]; revision: string | null }) {
  if (!references.length) return <p>No references recorded.</p>;
  return <ul className={styles.references}>
    {references.map(reference => <li key={reference}><EvidenceLink reference={reference} revision={revision} /></li>)}
  </ul>;
}

function WorkflowRates({ value }: { value: NonNullable<Snapshot["runtime"]["metrics"]["value"]> }) {
  return <>
    {value.inputs.map(input => <p key={input.source} className={styles.muted}>
      {input.source} · {input.recordsRead} of at most {input.rowLimit} records read
      {input.truncated ? " · Coverage clipped" : ""}
      {input.reason ? ` · ${describeReason(input.reason)}` : ""}
      {input.consistency === "read_committed_pages"
        ? " · Paginated reads use a separate database snapshot for each page. Records can change between pages."
        : ""}
    </p>)}
    {value.results.length === 0 ? <p>No workflow rates are available for this window.</p> : (
      <ul className={styles.detailRows}>
        {value.results.map(rate => <li key={rate.nodeId}>
          <strong className={styles.label}>{label(rate.nodeId)}</strong>
          <span>{rate.state === "ok" && rate.value !== null ? formatRate(rate.value) : "Rate withheld"}</span>
          <small>{rate.numerator ?? "Unknown"} failures / {rate.denominator ?? "unknown"} eligible outcomes · sample {rate.sampleSize}</small>
          {rate.reason && <small>{describeReason(rate.reason)}</small>}
        </li>)}
      </ul>
    )}
  </>;
}

function RuntimeEvidence({ runtime, id }: { runtime: Snapshot["runtime"]; id: keyof ReturnType<typeof observations> }) {
  const { title, observation } = observations(runtime)[id];
  const signal = id === "signals" ? runtime.failureSignals.value : null;
  const rates = id === "rates" ? runtime.metrics.value : null;
  const heartbeat = id === "heartbeat" ? runtime.workers.productCaptureHeartbeat.value : null;
  const incidents = id === "incidents" ? runtime.activeIncidents.value : null;
  const integration = id === "integration" ? runtime.integrations.failureObservations.value : null;
  const windowed = id === "signals" || id === "rates" || id === "integration";

  return <>
    <div><p className={styles.muted}>Live observation</p><h2>{title}</h2></div>
    <dl>
      <Fact title="Source"><code>{observation.source}</code></Fact>
      <Fact title="Scope">Global operator view{windowed ? ` · ${runtime.window.days}-day window` : ""}</Fact>
      <Fact title="Observed at">{formatTime(observation.observedAt)}</Fact>
      {windowed && <Fact title="Window starts">{formatTime(runtime.window.from)}</Fact>}
      <Fact title="Evidence status">{stateLabels[observation.state] ?? "Unavailable"}</Fact>
      {observation.reason && <Fact title="Coverage note">{describeReason(observation.reason)}</Fact>}
      {incidents && <Fact title="Active reports">{incidents.total} open or investigating</Fact>}
      {integration && <Fact title="Recorded events">{integration.recordedFailures} · <code>{integration.eventName}</code></Fact>}
      {heartbeat && <>
        <Fact title="Last heartbeat">{formatTime(heartbeat.lastSeenAt)}</Fact>
        <Fact title="Age when observed">{Math.floor(heartbeat.ageMs / 1000)}s · stale at {heartbeat.staleAfterMs / 1000}s</Fact>
      </>}
      {signal && <Fact title="Signals updated in the window">
        {signal.matchingSignals === null ? "Exact count unavailable" : `${signal.matchingSignals} matching`}
        {signal.preview.length > 0 ? ` · showing ${signal.preview.length} of up to ${signal.limit}` : ""}
      </Fact>}
    </dl>
    {signal && signal.preview.length > 0 && <ul className={styles.detailRows}>
      {signal.preview.map(item => <li key={item.fingerprint}>
        <strong className={styles.label}>{label(item.workflow)} · {label(item.classification)}</strong>
        <small>{item.totalRecordedOccurrences} lifetime recorded occurrences</small>
        <small>Updated {formatTime(item.lastObservedAt)} · <code>{item.fingerprint}</code></small>
      </li>)}
    </ul>}
    {rates && <WorkflowRates value={rates} />}
  </>;
}

function Investigation({ report, revision }: {
  report: Snapshot["repository"]["investigations"][number];
  revision: string | null;
}) {
  const [copyState, setCopyState] = useState<"copied" | "manual" | null>(null);
  const brief = [
    `Threadflo investigation ${report.taskId}`,
    revision ? `Build revision: ${revision}` : "Build revision unavailable. Confirm the worktree SHA before investigating.",
    report.objective,
    `Context: npm run --silent engineering:context -- diagnostic ${report.taskId}`,
    `Findings: ${report.findings.join(", ") || "None recorded"}`,
    "Use reviewed repository sources and isolated synthetic fixtures. Keep production, tenant records, providers, code changes and deployment out of the session.",
    "Record cited conclusions, fixture outcomes and evidence limits. Send the result to the responsible owner for human review.",
  ].join("\n");

  async function copyBrief() {
    try {
      await navigator.clipboard.writeText(brief);
      setCopyState("copied");
    } catch {
      setCopyState("manual");
    }
  }

  return <>
    <div><p className={styles.muted}>Diagnostic investigation · {report.taskId}</p><h2>{report.objective}</h2></div>
    <dl>
      <Fact title="Review status"><span className={styles.label}>{label(report.review.status)}</span></Fact>
      <Fact title="Related findings">{report.findings.join(", ") || "None recorded"}</Fact>
      <Fact title="Conclusion">{report.diagnosis.conclusion}</Fact>
      {report.diagnosis.limitations.length > 0 && <Fact title="Limitations">
        <ul>{report.diagnosis.limitations.map(item => <li key={item}>{item}</li>)}</ul>
      </Fact>}
      {report.hypotheses.length > 0 && <Fact title="Hypotheses"><ul>
        {report.hypotheses.map(item => <li key={item.statement}>{item.statement} <span className={styles.muted}>({label(item.state)})</span></li>)}
      </ul></Fact>}
      {report.reproduction.length > 0 && <Fact title="Fixture verification"><ul>
        {report.reproduction.map(item => <li key={`${item.reference}-${item.revision}`}>
          <span className={styles.label}>{label(item.method)} · {item.result}</span> · <code>{item.revision}</code><br />
          <EvidenceLink reference={item.reference} revision={item.revision} />
        </li>)}
      </ul></Fact>}
      {report.recommendedVerification.length > 0 && <Fact title="Recommended verification"><ul>
        {report.recommendedVerification.map(item => <li key={item}>{item}</li>)}
      </ul></Fact>}
      {"evidence" in report.review && <Fact title="Review evidence"><EvidenceLink reference={report.review.evidence} revision={revision} /></Fact>}
    </dl>
    <div className={styles.copy}>
      <button type="button" className={styles.primary} onClick={() => void copyBrief()}>Copy investigation brief</button>
      <span className={styles.muted} role="status">{copyState === "copied" ? "Brief copied." : copyState === "manual" ? "Select and copy the brief below." : ""}</span>
    </div>
    {copyState === "manual" && <textarea readOnly value={brief} aria-label="Investigation brief" rows={6} />}
  </>;
}

export function Evidence({ snapshot, selection, onNavigate }: {
  snapshot: Snapshot;
  selection: EvidenceSelection;
  onNavigate: (selection: EvidenceSelection) => void;
}) {
  const { repository, runtime } = snapshot;
  if (selection.kind === "observation") return <RuntimeEvidence runtime={runtime} id={selection.id} />;

  if (selection.kind === "finding") {
    const finding = repository.findings.find(item => item.id === selection.id);
    if (!finding) return <p>Finding unavailable in this snapshot.</p>;
    const investigations = repository.investigations.filter(item => item.findings.includes(finding.id));
    return <>
      <div><p className={styles.muted}>Repository finding · {finding.id}</p><h2>{finding.owner}</h2></div>
      <p>{finding.summary}</p>
      <dl>
        <Fact title="Severity and status">{finding.severity} · <span className={styles.label}>{label(finding.status)}</span></Fact>
        <Fact title="Next action">{finding.action}</Fact>
        <Fact title="Acceptance criteria">{finding.acceptance}</Fact>
        <Fact title="Evidence references"><References references={finding.evidence} revision={repository.revision} /></Fact>
      </dl>
      {investigations.length > 0 && <div className={styles.related}>
        <h3>Related investigations</h3>
        <ul>{investigations.map(item => <li key={item.taskId}>
          <button type="button" onClick={() => onNavigate({ kind: "investigation", id: item.taskId })}>
            {item.taskId} · {item.objective}
          </button>
        </li>)}</ul>
      </div>}
    </>;
  }

  if (selection.kind === "capability") {
    const capability = repository.capabilities.find(item => item.id === selection.id);
    if (!capability) return <p>Capability unavailable in this snapshot.</p>;
    const records = repository.verification.records.filter(record => record.capability === capability.id);
    return <>
      <div><p className={styles.muted}>Repository capability</p><h2 className={styles.label}>{label(capability.id)}</h2></div>
      <dl>
        <Fact title="Owner">{capability.owner}</Fact>
        <Fact title="Graph coverage">{label(capability.graphCoverage)}{capability.critical ? " · critical" : ""}</Fact>
        <Fact title="Graph nodes"><ul>{capability.nodeIds.map(node => <li key={node}><code>{node}</code></li>)}</ul></Fact>
        <Fact title="Invariants"><ul>{capability.invariants.map(item => <li key={item.id}>{item.text}</li>)}</ul></Fact>
        {capability.limitations.length > 0 && <Fact title="Limitations"><ul>
          {capability.limitations.map(item => <li key={item}>{item}</li>)}
        </ul></Fact>}
      </dl>
      <h3>Verification evidence</h3>
      {records.length === 0 ? <p>No verification record.</p> : (
        <ul className={styles.detailRows}>
          {records.map(record => <li key={record.id}>
            <strong className={styles.label}>{label(record.id)} · {record.result}</strong>
            <small>Build coverage {label(record.freshness.state)} · {label(record.method)}</small>
            <code>{record.revision}</code>
            <p>{record.scope}</p>
            <EvidenceLink reference={record.reference} revision={record.revision} />
          </li>)}
        </ul>
      )}
    </>;
  }

  if (selection.kind === "approval") {
    const approval = repository.outstandingApprovals.find(item => item.finding === selection.id);
    if (!approval) return <p>Approval unavailable in this snapshot.</p>;
    return <>
      <div><p className={styles.muted}>Outstanding approval · {approval.finding}</p><h2>{approval.owner}</h2></div>
      <Status tone="attention">Requires human review</Status>
      <dl><Fact title="Acceptance criteria">{approval.acceptance}</Fact></dl>
    </>;
  }

  if (selection.kind === "investigation") {
    const report = repository.investigations.find(item => item.taskId === selection.id);
    return report
      ? <Investigation key={report.taskId} report={report} revision={repository.revision} />
      : <p>Investigation unavailable in this snapshot.</p>;
  }

  const benchmark = repository.performance;
  return <>
    <div><p className={styles.muted}>Repository benchmark</p><h2>Local synthetic performance</h2></div>
    <dl>
      <Fact title="Source revision"><code>{benchmark.sourceRevision}</code></Fact>
      <Fact title="Method">{label(benchmark.method)}</Fact>
      <Fact title="Artifact"><EvidenceLink reference={benchmark.source} revision={repository.revision} /></Fact>
    </dl>
    {benchmark.profiles.map(profile => <details key={profile.sampleRowsPerSourceTable}>
      <summary>{profile.sampleRowsPerSourceTable.toLocaleString()} fixture rows per source table</summary>
      <ul className={styles.detailRows}>
        {profile.workloads.map(workload => <li key={workload.id}>
          <strong className={styles.label}>{label(workload.id)}</strong>
          {workload.warm.map(sample => <small key={sample.concurrency}>
            Concurrency {sample.concurrency} · {sample.samples} warm samples · {sample.failed} failed · p50 {sample.latencyP50Ms} ms · p95 {sample.latencyP95Ms} ms
          </small>)}
        </li>)}
      </ul>
    </details>)}
  </>;
}

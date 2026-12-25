"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { SIGN_OUT_SIGNAL } from "@/lib/auth/session-policy";
import { Evidence, EvidenceLink, Fact, Status } from "./evidence";
import { LinkedEngineering } from "./linked-engineering";
import type { OriginKey } from "@/lib/observability/engineering-origin";
import {
  formatTime, label, observations, releaseEvidenceLabel, stateLabels,
  type EvidenceSelection, type Snapshot,
} from "./control-room-model";
import styles from "./control-room.module.css";

const endpoint = "/api/internal/living-map/control-room";
const windows = [1, 7, 30] as const;
type Days = (typeof windows)[number];
const sections = ["Findings", "Capabilities", "Release", "Investigations"] as const;
type Section = (typeof sections)[number];
type RequestState = "loading" | "ready" | "failed" | "denied" | "restored";
type Row = { id: string; heading: string; caption?: string; status?: string; attention?: boolean; evidence: EvidenceSelection };

function useSnapshot() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [snapshotStale, setSnapshotStale] = useState(false);
  const [state, setState] = useState<RequestState>("loading");
  const active = useRef<AbortController | null>(null);

  const load = useCallback(async (days: Days) => {
    active.current?.abort();
    const request = new AbortController();
    active.current = request;
    setState("loading");
    const current = () => active.current === request && !request.signal.aborted;

    try {
      const response = await fetch(`${endpoint}?days=${days}`, {
        cache: "no-store", credentials: "same-origin", redirect: "manual", signal: request.signal,
      });
      if (!current()) return;
      if ([401, 403, 404].includes(response.status) || response.type === "opaqueredirect") {
        setSnapshot(null);
        setSnapshotStale(false);
        setState("denied");
        return;
      }
      if (!response.ok) throw new Error("Control Room is unavailable");
      const result: Snapshot = await response.json();
      if (result?.schemaVersion !== 1 || result.readOnly !== true || !result.repository
        || result.runtime?.scope !== "global_operator" || result.runtime?.window?.days !== days) {
        throw new Error("Control Room response does not match the requested snapshot");
      }
      if (!current()) return;
      setSnapshot(result);
      setSnapshotStale(false);
      setState("ready");
    } catch {
      if (current()) {
        setSnapshotStale(true);
        setState("failed");
      }
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    const clear = (next: RequestState) => {
      active.current?.abort();
      setSnapshot(null);
      setSnapshotStale(false);
      setState(next);
    };
    const signOut = (event: StorageEvent) => {
      if (event.key === SIGN_OUT_SIGNAL) clear("denied");
    };
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) clear("restored");
    };
    window.addEventListener("storage", signOut);
    window.addEventListener("pageshow", restore);
    // Let the development effect replay clean up before starting the initial read.
    queueMicrotask(() => { if (mounted) void load(7); });
    return () => {
      mounted = false;
      active.current?.abort();
      window.removeEventListener("storage", signOut);
      window.removeEventListener("pageshow", restore);
    };
  }, [load]);

  return { snapshot, snapshotStale, state, load };
}

type SelectEvidence = (selection: EvidenceSelection, trigger: HTMLButtonElement) => void;

function Worklist({ rows, selected, onSelect, empty }: {
  rows: Row[];
  selected: EvidenceSelection | null;
  onSelect: SelectEvidence;
  empty: string;
}) {
  if (!rows.length) return <p className={styles.notice}>{empty}</p>;
  return <ul className={styles.rows}>
    {rows.map(row => <li key={row.id}>
      <button
        type="button"
        className={styles.row}
        aria-pressed={row.evidence.kind === selected?.kind
          && (!("id" in row.evidence) || ("id" in selected && selected.id === row.evidence.id))}
        onClick={event => onSelect(row.evidence, event.currentTarget)}
      >
        <span><strong>{row.heading}</strong>{row.caption && <small>{row.caption}</small>}</span>
        {row.status && <Status tone={row.attention ? "attention" : "neutral"}>{row.status}</Status>}
      </button>
    </li>)}
  </ul>;
}

function Overview({ runtime, snapshotStale, onSelect }: {
  runtime: Snapshot["runtime"];
  snapshotStale: boolean;
  onSelect: SelectEvidence;
}) {
  const source = observations(runtime);
  const heartbeat = source.heartbeat.observation.value;
  const values = {
    incidents: source.incidents.observation.value?.total ?? "—",
    integration: source.integration.observation.value?.recordedFailures ?? "—",
    heartbeat: heartbeat ? `${Math.floor(heartbeat.ageMs / 1000)}s old` : "—",
  };
  return <section className={styles.overview} aria-label="System overview">
    <div className={styles.metrics}>
      {(["incidents", "integration", "heartbeat"] as const).map(id => {
        const { title, observation } = source[id];
        return <button type="button" key={id} onClick={event => onSelect({ kind: "observation", id }, event.currentTarget)}>
          <span>{title}</span>
          <strong>{values[id]}</strong>
          <small>{snapshotStale ? "Stale snapshot" : stateLabels[observation.state]} · {id === "integration" ? `${runtime.window.days} days` : "Point in time"}</small>
        </button>;
      })}
    </div>
  </section>;
}

const capabilityStates: Record<string, string> = {
  current_failure: "Current failure",
  current_pass: "Current pass",
  missing: "Missing evidence",
  stale: "Stale evidence",
  history_unavailable: "Build coverage unverified",
};

function Release({ repository }: { repository: Snapshot["repository"] }) {
  const { release, revision } = repository;
  const exact = release.alignment === "exact_revision" && release.sourceRevision === revision;
  return <section className={styles.notice} aria-label="Release evidence">
    <Status tone={exact && release.result === "pass" ? "observed" : "attention"}>{releaseEvidenceLabel(repository)}</Status>
    <dl>
      <Fact title="Viewed build"><code>{revision ?? "Unavailable"}</code></Fact>
      <Fact title="Bundled pilot CI revision"><code>{release.sourceRevision}</code></Fact>
      <Fact title="Scope">{release.scope}</Fact>
      <Fact title="Source"><EvidenceLink reference={release.source} revision={release.sourceRevision} /></Fact>
      <Fact title="Engineering integration approval">Unavailable</Fact>
      <Fact title="Release approval">Unavailable</Fact>
      <Fact title="Production approval">Unavailable</Fact>
    </dl>
  </section>;
}

export function ControlRoom({ environment, engineeringGoals, initial }: { environment: string; engineeringGoals?: boolean; initial?: OriginKey | null }) {
  const [days, setDays] = useState<Days>(7);
  const [section, setSection] = useState<Section>(initial?.kind === "investigation" ? "Investigations" : "Findings");
  const [severity, setSeverity] = useState("");
  const [findingStatus, setFindingStatus] = useState("");
  const [selection, setSelection] = useState<EvidenceSelection | null>(initial ?? null);
  const inspector = useRef<HTMLElement>(null);
  const evidenceTrigger = useRef<HTMLButtonElement | null>(null);
  const { snapshot, snapshotStale, state, load } = useSnapshot();
  const denied = state === "denied";

  useEffect(() => {
    const panel = inspector.current;
    if (!selection || !panel) return;
    panel.focus({ preventScroll: true });
    const { top } = panel.getBoundingClientRect();
    if (top < 0 || top >= window.innerHeight) panel.scrollIntoView({ block: "start" });
  }, [selection]);

  const select: SelectEvidence = (next, trigger) => {
    evidenceTrigger.current = trigger;
    setSelection(next);
  };
  const closeEvidence = () => {
    setSelection(null);
    evidenceTrigger.current?.focus();
  };
  const setWindow = (next: Days) => {
    setDays(next);
    void load(next);
  };

  let work: ReactNode = null;
  let gaps: Row[] = [];
  if (snapshot) {
    const { repository, runtime } = snapshot;
    const source = observations(runtime);
    gaps = (["signals", "rates", "queue", "providers"] as const).map(id => {
      const { title, observation } = source[id];
      return { id, heading: title, status: stateLabels[observation.state], evidence: { kind: "observation", id } };
    });

    if (section === "Findings") {
      const matching = repository.findings.filter(item =>
        (!severity || item.severity === severity) && (!findingStatus || item.status === findingStatus))
        .sort((a, b) => Number(a.status === "resolved") - Number(b.status === "resolved") || a.severity.localeCompare(b.severity));
      work = <>
        <div className={styles.filters}>
          <label>Severity<select value={severity} onChange={event => setSeverity(event.target.value)}>
            <option value="">All severities</option>
            {[...new Set(repository.findings.map(item => item.severity))].sort().map(value => <option key={value}>{value}</option>)}
          </select></label>
          <label>Status<select value={findingStatus} onChange={event => setFindingStatus(event.target.value)}>
            <option value="">All statuses</option>
            {[...new Set(repository.findings.map(item => item.status))].sort().map(value => <option key={value} value={value}>{label(value)}</option>)}
          </select></label>
        </div>
        <Worklist rows={matching.map(item => ({
          id: item.id, heading: item.owner, caption: `${item.id} · ${item.severity} · ${item.summary}`,
          status: label(item.status), attention: item.status !== "resolved", evidence: { kind: "finding", id: item.id },
        }))} selected={selection} onSelect={select} empty="No findings match these filters." />
      </>;
    } else if (section === "Capabilities") {
      work = <Worklist rows={[
        ...repository.capabilities.map<Row>(item => ({
          id: item.id, heading: label(item.id), caption: `${item.owner} · ${item.graphCoverage} graph coverage`,
          status: capabilityStates[item.verification] ?? "Unverified", evidence: { kind: "capability", id: item.id },
        })),
        { id: "benchmarks", heading: "Local synthetic benchmarks", caption: "Disposable PostgreSQL", evidence: { kind: "benchmarks" } },
      ]} selected={selection} onSelect={select} empty="No capabilities recorded." />;
    } else if (section === "Release") {
      work = <>
        <Release repository={repository} />
        <h3>Outstanding approvals</h3>
        <Worklist rows={repository.outstandingApprovals.map(item => ({
          id: item.finding, heading: item.owner, caption: item.finding,
          status: "Human review", attention: true, evidence: { kind: "approval", id: item.finding },
        }))} selected={selection} onSelect={select} empty="No outstanding approvals are recorded in this snapshot." />
      </>;
    } else {
      work = <Worklist rows={repository.investigations.map(item => ({
        id: item.taskId, heading: item.objective, caption: item.taskId, status: label(item.review.status),
        attention: item.review.status !== "accepted", evidence: { kind: "investigation", id: item.taskId },
      }))} selected={selection} onSelect={select} empty="No investigations recorded." />;
    }
  }

  let message = "";
  if (state === "loading") message = snapshot ? `Refreshing. Showing the last ${snapshot.runtime.window.days}-day snapshot.` : "Loading Control Room…";
  if (state === "failed") message = snapshot ? "Refresh failed. The last snapshot is stale." : "Control Room is unavailable. Refresh to try again.";
  if (denied) message = "Operator access is unavailable. Sign in with an authorized account.";
  if (state === "restored") message = "Refresh to load a new snapshot.";
  return <main className={styles.room}>
    <div className={styles.frame}>
      <div className={styles.masthead}>
        <p><strong>Threadflo</strong> <span>/ Internal tools</span></p>
        <nav className={styles.controls} aria-label="Internal tools">
          <Link href="/internal/control-room/map" prefetch={false}>Living Map</Link>
          {engineeringGoals && <Link href="/internal/control-room/goals" prefetch={false}>Engineering Goals</Link>}
          <Link href="/internal/ops" prefetch={false}>Operations Review</Link>
          <Link href="/internal/ops/bridge" prefetch={false}>Bridge pilots</Link>
        </nav>
      </div>
      <header className={styles.header}>
        <div>
          <h1>Control Room</h1>
          <p className={styles.meta}>
            <span>Global operator view</span><span className={styles.label}>{environment}</span>
            {snapshot && <span>Build <code title={snapshot.repository.revision ?? undefined}>{snapshot.repository.revision?.slice(0, 8) ?? "unavailable"}</code></span>}
            {snapshot && <span>{state === "failed" ? "Last observed" : "Observed"} {formatTime(snapshot.runtime.observedAt)}</span>}
          </p>
        </div>
        {!denied && <div className={styles.controls}>
          <label>Window<select value={days} onChange={event => setWindow(Number(event.target.value) as Days)}>
            {windows.map(value => <option key={value} value={value}>{value} {value === 1 ? "day" : "days"}</option>)}
          </select></label>
          <button type="button" className={styles.primary} onClick={() => void load(days)}>Refresh</button>
        </div>}
      </header>
      {message && <div className={styles.message} role="status">{message}
        {denied && <> <Link href="/login?next=%2Finternal%2Fcontrol-room">Sign in</Link></>}
      </div>}
      {snapshot && <>
        <Overview runtime={snapshot.runtime} snapshotStale={snapshotStale} onSelect={select} />
        <div className={styles.columns}>
          <div className={styles.worklist}>
            <div className={styles.sections} role="group" aria-label="Control Room sections">
              {sections.map(item => <button key={item} type="button" aria-pressed={section === item} onClick={() => {
                setSection(item);
                setSelection(null);
              }}>{item}</button>)}
            </div>
            <section className={styles.worklist} aria-labelledby="worklist-heading">
              <h2 id="worklist-heading">{section === "Findings" ? "Technical findings" : section === "Release" ? "Release status" : section}</h2>
              {work}
            </section>
          </div>
          <div className={styles.rail}>
            <aside className={styles.inspector} aria-label="Evidence inspector" ref={inspector} tabIndex={-1} onKeyDown={event => {
              if (selection && event.key === "Escape") closeEvidence();
            }}>
              {selection ? <>
                <button type="button" className={styles.close} aria-label="Close evidence" onClick={closeEvidence}>Close</button>
                <Evidence snapshot={snapshot} selection={selection} onNavigate={setSelection} />
                {engineeringGoals && (selection.kind === "finding" || selection.kind === "investigation") &&
                  <LinkedEngineering key={selection.kind + selection.id} origin={{ kind: selection.kind, id: selection.id }}
                    days={days} observationStale={state !== "ready"} />}
              </> : <>
                <h2>Evidence inspection</h2>
                <p className={styles.muted}>Select a finding or an observation to inspect its source and coverage.</p>
              </>}
            </aside>
            <section className={styles.worklist} aria-labelledby="coverage-heading">
              <h2 id="coverage-heading">Operational evidence</h2>
              <Worklist rows={gaps} selected={selection} onSelect={select} empty="No observations." />
            </section>
          </div>
        </div>
      </>}
    </div>
  </main>;
}

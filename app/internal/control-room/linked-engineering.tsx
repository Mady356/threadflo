"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { CapturedOrigin, OriginKey, RepositoryOrigin } from "@/lib/observability/engineering-origin";
import { EvidenceLink, Fact, Status } from "./evidence";
import { describeReason, formatTime, label } from "./control-room-model";
import styles from "./control-room.module.css";
import { goalHref, intakeHref, workspaceRoute } from "./goals/workspace-location";

const room = "/internal/control-room";

const endpoint = "/api/internal/engineering/workspace";

export const originHref = (key: OriginKey) => room + "?" + new URLSearchParams({ [key.kind]: key.id });

type IntegrationReceipt = {
  id: string; revision: string; observedAt: string; environment: string; passed: boolean;
  subject: { contract: string; source: string; artifact: string; candidate: string; review: string; files: string[] };
  verifier: { key: string };
  checks: { check: string; passed: boolean; summary?: string }[];
};

export type FollowUp = {
  state: string; outcome: string; acceptance: string[]; capabilities: string[]; nodes: string[];
  candidateVerified: boolean; candidateSource: string; candidateRevision: string | null;
  method: string; environment: string; scope: string; limitations: string;
  integration: { status: string; currentRevision?: string | null; receipt: IntegrationReceipt; history: IntegrationReceipt[] } | null;
};
type LinkedGoal = {
  id: string; objective: string; status: string; stage: string; reason: string | null; updatedAt: number | null;
  blockedBy: { id: string; objective: string; path: string } | null;
  baselineUpdate: { current: string } | null;
  source: string; artifact: string | null; checks: { check: string; passed: boolean }[];
  review: { result: string; finding: string } | null; delivery: { candidate: string; branch: string; destination: string } | null;
  deliveryApproved: boolean; deliveryFailure: string | null;
  ci: { state: string; candidate: string; failures: string[]; url: string } | null;
  publication: { candidate: string; url: string; number: number } | null;
  captured: { revision: string; digest: string; capturedAt: string }; reviewedDigest: string;
  correction: string | null; checkRepairRetry: boolean; checkRepairVerificationOnly: boolean; followUp: FollowUp | null;
};
type Links = { current: RepositoryOrigin | null; baseline: string; online: boolean; goals: LinkedGoal[]; more: boolean };
type ReadState = "loading" | "ready" | "failed" | "denied";

export function useLinkedEngineering(key: OriginKey | null) {
  const kind = key?.kind;
  const id = key?.id;
  const [value, setValue] = useState<Links | null>(null);
  const [state, setState] = useState<ReadState>("loading");
  const active = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    if (!kind || !id) return;
    active.current?.abort();
    const request = new AbortController();
    active.current = request;
    setState("loading");
    try {
      const response = await fetch(endpoint + "?" + new URLSearchParams({ originKind: kind, originId: id }), {
        signal: request.signal, credentials: "same-origin", redirect: "manual", cache: "no-store",
      });
      if (active.current !== request) return;
      if ([401, 403, 404].includes(response.status) || response.type === "opaqueredirect") {
        setValue(null);
        setState("denied");
        return;
      }
      if (!response.ok) throw new Error("workspace_unavailable");
      const data: Links = await response.json();
      if (active.current !== request) return;
      if (!Array.isArray(data.goals) || (data.current && (data.current.kind !== kind || data.current.id !== id))) throw new Error("invalid_origin");
      setValue(data);
      setState("ready");
    } catch {
      if (active.current === request && !request.signal.aborted) setState("failed");
    }
  }, [kind, id]);

  useEffect(() => {
    if (kind && id) void refresh();
    return () => { active.current?.abort(); };
  }, [kind, id, refresh]);
  return { value, state, refresh };
}

export function OriginFacts({ record }: { record: RepositoryOrigin | CapturedOrigin }) {
  const observation = "observation" in record ? record.observation : null;
  return <section aria-label="Origin evidence">
    <p><strong>{record.id}</strong> · {label(record.recordedStatus)}</p>
    <p>{record.summary}</p>
    {record.acceptance.length > 0 && <><h3>Recorded acceptance</h3><ul>{record.acceptance.map(text => <li key={text}>{text}</li>)}</ul></>}
    {record.limitations.map(text => <p key={text} className={styles.muted}>{text}</p>)}
    <details><summary>Source and references</summary>
      <dl>
        <Fact title="Repository revision"><code>{record.revision}</code></Fact>
        <Fact title="Source record digest"><code>{record.digest}</code></Fact>
        <Fact title="Reading recorded at">{formatTime(record.capturedAt)}</Fact>
        {record.capabilities.length > 0 && <Fact title="Capabilities">{record.capabilities.map(label).join(", ")}</Fact>}
        {record.nodes.length > 0 && <Fact title="Related nodes">{record.nodes.join(", ")}</Fact>}
      </dl>
      <ul>{record.evidence.map((item, index) => <li key={index}>
        <EvidenceLink reference={item.reference} revision={item.revision} /> · {label(item.method)}{item.result && " · " + item.result}
      </li>)}</ul>
    </details>
    {observation && <details><summary>Captured operational context · {label(observation.state)}</summary>
      <p>{observation.source} · {label(observation.scope)} · {label(observation.environment)}</p>
      <p>Observed {formatTime(observation.observedAt)} · {formatTime(observation.window.from)} to {formatTime(observation.window.to)}</p>
      {observation.reason && <p>{describeReason(observation.reason)}</p>}
      {observation.coverage.map(item => <p key={item.source}>{item.source} · {item.recordsRead}/{item.rowLimit} records
        {item.truncated && " · Coverage clipped"}{item.consistency && " · " + label(item.consistency)}{item.reason && " · " + describeReason(item.reason)}</p>)}
      {observation.results.map(item => <p key={item.node}>{label(item.node)} · {label(item.state)} · {item.numerator ?? "Unknown"}/{item.denominator ?? "unknown"} eligible outcomes · sample {item.sampleSize}</p>)}
      <p>The local operator view does not independently establish the source environment or a comparable after period.</p>
    </details>}
  </section>;
}

const followUpLabels: Record<string, string> = {
  verified: "Integrated and verified",
  failed: "Integration checks failed",
  stale: "Integration evidence is stale",
  mismatched: "Integration evidence belongs to a different candidate",
  awaiting_integration: "Awaiting integration",
  awaiting_authority: "Awaiting scope approval",
  awaiting_candidate: "Awaiting a verified candidate",
};

export function FollowUpEvidence({ record }: { record: FollowUp }) {
  const integration = record.integration;
  const receipt = integration?.receipt;
  return <section aria-label="Follow-up verification">
    <h3>Follow-up verification</h3>
    <p><strong>{followUpLabels[record.state]}</strong>{record.candidateVerified && " · Candidate verified"}</p>
    {receipt && integration && <>
      <p>Checked revision <code>{receipt.revision}</code></p>
      {integration.status === "stale" && integration.currentRevision && <p>Current integration revision <code>{integration.currentRevision}</code></p>}
      <details><summary>Integration receipt</summary>
        <p>Verified at {formatTime(receipt.observedAt)} · {label(receipt.environment)}</p>
        <p>Approved baseline <code>{receipt.subject.source}</code></p>
        <p>Contract <code>{receipt.subject.contract}</code></p>
        <p>Reviewed artifact <code>{receipt.subject.artifact}</code> · {label(receipt.subject.review)}</p>
        <p>Verifier <code>{receipt.verifier.key}</code></p>
        <ul>{receipt.checks.map(check => <li key={check.check}>
          {label(check.check)} · {check.passed ? "Passed" : "Failed"}{check.summary && <p>{check.summary}</p>}
        </li>)}</ul>
        <p>Scope {receipt.subject.files.join(", ")}</p>
        {integration.history.some(item => item.id !== receipt.id) && <details><summary>Earlier verification attempts</summary>
          <ul>{integration.history.filter(item => item.id !== receipt.id).map(item => <li key={item.id}>
            {item.passed ? "Passed" : "Failed"} · {formatTime(item.observedAt)} · <code>{item.revision}</code>
          </li>)}</ul>
        </details>}
      </details>
    </>}
    <p>{record.limitations}</p>
    <details><summary>What would support closure</summary>
      <p>{record.outcome}</p><p>{record.method}</p>
      <p>{record.environment} · {record.scope}</p>
      {record.candidateRevision && <p>Candidate <code>{record.candidateRevision}</code></p>}
      <ul>{record.acceptance.map(value => <li key={value}>{value}</li>)}</ul>
    </details>
  </section>;
}

function nextDecision(goal: LinkedGoal, current: RepositoryOrigin | null) {
  if (!current) return "Review the source when it becomes available.";
  if (goal.reviewedDigest !== current.digest) return "Review the updated source and replan.";
  if (goal.stage === "handoff") return "Ask the owner to approve a policy for the affected subsystem.";
  if (goal.followUp?.state === "verified") return "Inspect the integrated result and its local checks.";
  if (goal.followUp?.state === "stale") return "Verify the result on the current integration revision.";
  if (goal.followUp?.state === "failed") return "Inspect the failed integration checks.";
  if (goal.baselineUpdate && goal.status !== "completed") return "Replan on the approved integration baseline.";
  if (goal.deliveryFailure) return "Inspect the delivery failure.";
  if (goal.ci?.state === "failure") return "Inspect the exact-head CI failure and request a repair.";
  if (goal.status === "planned") return "Review the proposed contract.";
  if (goal.status === "human_review") return "Review the candidate or request changes.";
  if (goal.status === "paused") return "Resume the goal when ready.";
  if (goal.status === "completed") return goal.delivery ? "Review integration and follow-up evidence."
    : goal.deliveryApproved ? "Wait for the local delivery receipt." : "Authorize delivery if the candidate is ready.";
  if (goal.checkRepairRetry) return goal.checkRepairVerificationOnly
    ? "Recheck the saved candidate from the goal." : "Retry the failed-check repair from the goal.";
  if (goal.status === "failed") return "Inspect the stopped goal.";
  if (goal.status === "cancelled") return "Goal cancelled.";
  return goal.blockedBy ? "Review the goal holding this scope." : "Follow discovery and verification.";
}

export function LinkedEngineering({ origin, days, observationStale }: { origin: OriginKey; days: 1 | 7 | 30; observationStale: boolean }) {
  const { state, value, refresh } = useLinkedEngineering(origin);
  const current = value?.current ?? null;
  return <section className={styles.related} aria-label="Linked engineering work">
    <h3>Linked engineering work</h3>
    <button type="button" className={styles.close} onClick={() => void refresh()}>Refresh linked work</button>
    {state === "loading" && <p role="status">{value ? "Refreshing linked work. Showing the previous read." : "Loading linked work…"}</p>}
    {state === "failed" && <p role="status">{value ? "Linked work refresh failed. The displayed status is stale." : "Local engineering workspace unavailable."}</p>}
    {state === "denied" && <p role="status">Local engineering access is unavailable.</p>}
    {state === "ready" && !current && <p>The current source record is unavailable. Captured evidence remains on each goal.</p>}
    {state === "ready" && current && <p>
      <Link href={intakeHref(origin) + (observationStale ? "" : "&days=" + days)} prefetch={false}>Create engineering goal</Link>
      {value?.goals.length ? " · Review existing work below before starting a follow-up." : ""}
      {!value?.online && " · Local supervisor disconnected."}
    </p>}
    {state === "ready" && value?.goals.length === 0 && <p>No linked goals yet.</p>}
    {value?.goals.map(goal => <article key={goal.id} className={styles.notice}>
      <p><Link href={goalHref(goal.id)} prefetch={false}>{goal.objective}</Link></p>
      <p><Status>{goal.stage === "handoff" && goal.status === "paused" ? "Linked handoff" : label(goal.status)}</Status>{" "}{label(goal.stage)}
        {goal.updatedAt && <> · Last updated {formatTime(new Date(goal.updatedAt).toISOString())}</>}</p>
      <p>{state === "ready" && nextDecision(goal, current)}{goal.reason && " · " + label(goal.reason)}</p>
      {goal.blockedBy && <p>Waiting for <Link href={goalHref(goal.blockedBy.id)} prefetch={false}>{goal.blockedBy.objective}</Link> · <code>{goal.blockedBy.path}</code></p>}
      {goal.review && <p>Independent review · {label(goal.review.result)}. {goal.review.finding}</p>}
      {goal.correction && <p>Requested correction · {goal.correction}</p>}
      {goal.deliveryFailure && <p>Delivery stopped · {label(goal.deliveryFailure)}</p>}
      {goal.delivery && <p>Local review commit <code>{goal.delivery.candidate.slice(0, 8)}</code></p>}
      {goal.publication && <p><a href={goal.publication.url}>Draft review #{goal.publication.number}</a></p>}
      {goal.ci && <p>Candidate CI · {label(goal.ci.state)} · <code>{goal.ci.candidate.slice(0, 8)}</code>
        {goal.ci.failures.length > 0 && " · " + goal.ci.failures.join(", ")}{goal.ci.url && <> · <a href={goal.ci.url}>Run evidence</a></>}</p>}
      {goal.followUp && <FollowUpEvidence record={goal.followUp} />}
      <details><summary>Source, candidate and checks</summary>
        <p>Captured source <code>{goal.captured.revision}</code></p>
        <p>Execution baseline <code>{goal.source}</code></p>
        {goal.artifact && <p>Candidate <code>{goal.artifact}</code></p>}
        {goal.checks.length > 0 && <ul>{goal.checks.map(check => <li key={check.check}>{label(check.check)} · {check.passed ? "Passed" : "Failed"}</li>)}</ul>}
      </details>
    </article>)}
    {value?.more && <p>Showing the eight newest linked goals. <Link href={workspaceRoute} prefetch={false}>Open Engineering Goals</Link></p>}
  </section>;
}

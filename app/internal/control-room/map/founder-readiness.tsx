"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { mapHref } from "@/lib/living-map/component-workspace";
import type { CodexReadiness, FounderReadiness as Readiness } from "@/lib/living-map/founder-readiness";
import { formatTime } from "../control-room-model";
import styles from "./workspace.module.css";

const route = "/api/internal/living-map/readiness";
const codexReasons: Record<string, string> = {
  signed_out: "Sign in to the local Codex CLI with your subscribed ChatGPT account.",
  api_key_session: "Switch the local Codex CLI to a subscribed ChatGPT sign-in.",
  plan_unverified: "Confirm the account has an eligible included plan.",
  account_metadata_unavailable: "The local Codex CLI did not return a supported account response.",
  usage_metadata_unavailable: "The local Codex CLI could not read its included usage window.",
  included_quota_unconfirmed: "Check included usage and paid-credit settings before starting work.",
  active_window_unavailable: "Wait for the included usage window to reset or check that usage metadata is available.",
};
export function FounderReadiness() {
  const [status, setStatus] = useState<Readiness | null>(null);
  const [codex, setCodex] = useState<CodexReadiness | null>(null);
  const [checking, setChecking] = useState(false);
  const [failed, setFailed] = useState(false);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const request = new AbortController();
    void fetch(route, { signal: request.signal, cache: "no-store" }).then(async response => {
      if (!response.ok) throw new Error();
      const result: Readiness = await response.json();
      if (!request.signal.aborted) {
        setStatus(result);
        setFailed(false);
      }
    }).catch(() => { if (!request.signal.aborted) setFailed(true); });
    return () => request.abort();
  }, [refresh]);

  async function checkCodex() {
    if (checking) return;
    setChecking(true);
    try {
      const result = await fetch(route, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
      setCodex(result.ok ? await result.json() : { state: "probe_unavailable" });
    } catch { setCodex({ state: "probe_unavailable" }); }
    finally { setChecking(false); }
  }

  const brain = status?.brain;
  const isFounder = status?.founder === "verified";
  const brainLabel = status?.brainWrite === "fixture" ? "Fixture only"
    : brain?.connection === "direct" && brain.checkedAt ? "Read verified"
      : brain?.connection === "connector_capture" ? "Saved snapshot" : "Setup required";
  const codexLabel = codex?.state === "probe_unavailable" ? "Unavailable"
    : codex?.state === "included" ? codex.overflowConfirmedOff ? "Included usage verified" : "Spending settings need review"
      : codex ? "Allowance unverified" : "Check required";
  const entries = status ? [
    { title: "Founder access", summary: "Access to this private Control Room.", state: isFounder ? "Connected locally" : "Authorization needed",
      detail: <p>{status.ledger === "available" ? "Local ledger available." : "The private local ledger is unavailable."}</p> },
    { title: "Brain", summary: "Decision writes need separate authorization.", state: brainLabel,
      detail: <>
        {brain?.checkedAt && <p>{brain.connection === "connector_capture" ? "Snapshot indexed" : "Brain read checked"} {formatTime(brain.checkedAt)}.</p>}
        <p>{status.brainWrite === "fixture" ? "This workspace uses a test authority." : status.brainWrite === "section_required"
          ? "The saved read does not include a confirmed write section." : status.brainWrite === "authorization_required"
            ? "Review and authorize the exact record in its session before writing." : "An authorized editor credential is required for writes."}</p>
        <Link href={mapHref("module:observability", "map", "work")} prefetch={false}>Open Brain records and read controls</Link>
      </> },
    { title: "ChatGPT", summary: "No connected ChatGPT client has completed acceptance.", state: "Setup required",
      detail: <p>Use an approved private workspace connection and an individual scoped grant. A local grant does not verify a ChatGPT connection.</p> },
    { title: "Codex", summary: "Engineering execution remains separately gated.", state: codexLabel,
      detail: <>
        <p>{status.scopedClient === "grant_ready" ? "A local scoped grant is configured." : "Local scoped client setup is required."}</p>
        {isFounder && status.ledger === "available" && <button type="button" onClick={checkCodex} disabled={checking}>
          {checking ? "Checking account…" : "Check Codex account"}
        </button>}
        {codex && <p role="status">{codexReasons[codex.reason ?? ""] ??
          (codex.state === "included" ? codex.overflowConfirmedOff ? "The local account check found an included usage window."
            : "Confirm paid overflow and credit purchases are disabled before running a goal."
            : "The account check could not confirm included usage. Engineering execution stays paused.")}</p>}
      </> },
    { title: "Engineering worker", summary: "Work requires verified allowance and separate execution permissions.", state: status.worker === "online" ? "Heartbeat received" : "Unavailable",
      detail: <p>{status.worker === "online" ? "A current local supervisor heartbeat is recorded." : "No current local supervisor heartbeat is available."}</p> },
  ] : [];
  return <section className={styles.connections} aria-label="Workspace connections">
    <h2>Workspace connections</h2>
    <p>Review a connection only when it needs your attention. The map stays clear.</p>
    {failed && <p role="status">The latest connection check failed.{status && " The displayed evidence is stale."}</p>}
    {!status && !failed && <p role="status">Checking the workspace…</p>}
    <div className={styles.connectionList}>
      {entries.map(item => <details className={styles.connection} key={item.title}>
        <summary><span><strong>{item.title}</strong><small>{item.summary}</small></span><span className={styles.pill}>{failed ? "Stale" : item.state}</span></summary>
        <div className={styles.connectionDetail}>{item.detail}</div>
      </details>)}
    </div>
    <div className={styles.connectionFoot}>
      <p className={styles.caption}>Technical evidence appears when a connection is opened.</p>
      <button className={styles.textButton} type="button" onClick={() => setRefresh(value => value + 1)}>Refresh connections</button>
      <a href="https://github.com/Mady356/threadflo/blob/codex/founder-activation/docs/release/founder-activation/README.md" target="_blank" rel="noreferrer">Founder setup guide</a>
    </div>
  </section>;
}

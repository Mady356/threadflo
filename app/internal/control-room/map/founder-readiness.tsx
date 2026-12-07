"use client";

import { useEffect, useState } from "react";
import type { Component } from "@/lib/living-map/component-workspace";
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
const verification: Record<Component["state"], string> = {
  verified: "Current evidence", failing: "Verification failed", stale: "Stale evidence",
  insufficient: "Needs evidence", unverified: "Verification unavailable",
};

export function FounderReadiness({ component, version }: { component?: Component; version: number }) {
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
  }, [version, refresh]);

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
    : !brain?.checkedAt ? "Setup required"
    : status?.brainWrite === "section_required" || !brain.sectionReady ? "Write setup required"
    : status?.brainWrite === "authorization_required" ? "Write authorization required"
    : brain.connection === "connector_capture" ? "Saved snapshot" : "Read verified";
  const codexLabel = codex?.state === "probe_unavailable" ? "Check unavailable"
    : codex?.state === "included" ? codex.overflowConfirmedOff ? "Included usage verified" : "Spending settings need review"
    : codex ? "Allowance unverified" : status?.scopedClient === "grant_ready" ? "Grant ready · Check account" : "Setup required";
  const next = !isFounder ? "Sign in with an authorized engineering founder account."
    : status?.ledger !== "available" ? "Check the private workspace configuration."
    : !brain?.refreshAvailable ? "Connect the Brain using an authorized read credential. Saved knowledge stays available."
    : !brain.checkedAt ? "Use Check Brain in the component inspector to verify the current source."
    : !brain.sectionReady ? "Review the prepared Chapter 08 section before requesting authorization to add it."
    : status?.brainWrite === "authorization_required" ? "Approve a decision in its session, then review the exact record before authorizing the write."
    : "Open a component and create or resume a session.";
  return <section className={styles.readiness} aria-label="Workspace connections">
    <details>
      <summary>Workspace connections{status && <span className={styles.readinessSummary}>
        {failed ? "Refresh unavailable" : status.ledger === "available" ? "Local workspace ready" : "Setup required"}
      </span>}</summary>
      {failed && <p role="status">The latest connection check failed. Any displayed status is from the previous check.</p>}
      {!status && !failed && <p role="status">Checking the workspace…</p>}
      {status && <>
        <dl className={styles.readinessGrid}>
          <div><dt>Brain</dt><dd>{brainLabel}</dd></div>
          <div><dt>ChatGPT</dt><dd>{status.chatgpt === "unverified" ? "Connection unverified" : "Setup required"}</dd></div>
          <div><dt>Codex</dt><dd>{codexLabel}</dd></div>
          <div><dt>Engineering worker</dt><dd>{status.worker === "online" ? "Heartbeat received" : "Unavailable"}</dd></div>
          <div><dt>Shared knowledge</dt><dd>{status.ledger === "available" ? "Local ledger available" : "Unavailable"}</dd></div>
          <div><dt>Verification</dt><dd>{component ? verification[component.state] : "Select a component"}</dd></div>
        </dl>
        <p><strong>Next action</strong> {next}</p>
        <div className={styles.controls}>
          <button type="button" onClick={() => setRefresh(value => value + 1)}>Refresh connections</button>
          {isFounder && status.ledger === "available" && <button type="button" onClick={checkCodex} disabled={checking}>
            {checking ? "Checking account…" : "Check Codex account"}
          </button>}
        </div>
        {codex && <p role="status">{codexReasons[codex.reason ?? ""] ??
          (codex.state === "included"
            ? codex.overflowConfirmedOff ? "The local account check found an included usage window." : "Confirm paid overflow and credit purchases are disabled before running a goal."
            : "The account check could not confirm included usage. Engineering execution stays paused.")}</p>}
        <details><summary>Connection evidence and setup</summary>
          <p>{isFounder ? "Founder identity verified for this session." : "Founder authorization is required."}</p>
          {brain?.checkedAt && <p>{brain.connection === "connector_capture" ? "Snapshot indexed" : "Brain read checked"} {formatTime(brain.checkedAt)}.</p>}
          <p>ChatGPT needs an approved private workspace connection. Use a separate scoped grant for each founder.</p>
          <p>Start the local engineering supervisor only when you intend to run separately approved work.</p>
          <a href="https://github.com/Mady356/threadflo/blob/codex/founder-activation/docs/release/founder-activation/README.md" target="_blank" rel="noreferrer">Founder setup guide</a>
        </details>
      </>}
    </details>
  </section>;
}

"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/threadflo/ui";

type Issue = {
  id: string;
  description: string;
  module: string;
  route: string | null;
  status: string;
  severity: string;
  error_fingerprint: string | null;
  resolution: string | null;
  created_at: string;
};

type Signal = {
  fingerprint: string;
  workflow: string | null;
  businessCount: number;
  sharing: string;
  occurrenceCount: number;
  sanitizedMessage: string | null;
};

type Friction = {
  failureRateByWorkflow: { workflow: string; failures: number; successes: number; failureRate: number | null }[];
  repeatedAttempts: { operationId: string; failures: number }[];
  invoiceAbandonment: string[];
  committedThenIntegrationFailed: (string | null)[];
  issueRoutes: { route: string; reports: number }[];
  sharedFingerprints: { fingerprint: string; businessCount: number; sharing: string }[];
  sampleSize: number;
};

const STATUSES = ["open", "investigating", "resolved", "closed"];
const MODULES = ["", "purchase", "sales", "production", "inventory", "invoice", "search", "other"];

export function OpsReview({ issues, signals, friction, module, status }: { issues: Issue[]; signals: Signal[]; friction: Friction; module: string; status: string }) {
  const router = useRouter();
  const [rows, setRows] = useState(issues);
  const [message, setMessage] = useState("");

  async function save(issue: Issue, nextStatus: string, resolution: string) {
    setMessage("");
    const response = await fetch(`/api/internal/ops/issues/${issue.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status: nextStatus, resolution }),
    });
    if (!response.ok) {
      setMessage("That update did not save.");
      return;
    }
    setRows((current) => current.map((row) => row.id === issue.id ? { ...row, status: nextStatus, resolution: resolution || null } : row));
    setMessage("Saved.");
  }

  async function group(fingerprint: string, sharing: string) {
    setMessage("");
    const response = await fetch("/api/internal/ops/signals", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ fingerprint, sharing }),
    });
    if (!response.ok) setMessage("That grouping did not save.");
    else router.refresh();
  }

  return <section className="tf-screen"><div className="tf-safe-top" /><header className="tf-top"><h1>Reports</h1></header>    <div className="tf-body">
    <Link href="/internal/control-room" prefetch={false}>Open Control Room</Link>
    <p className="tf-meta">Latest 100 reports. Status changes stay after a refresh.</p>
    {message ? <p role="status">{message}</p> : null}
    <form className="tf-horizontal" method="get">
      <select aria-label="Module" name="module" defaultValue={module}>{MODULES.map((value) => <option key={value || "all"} value={value}>{value || "All modules"}</option>)}</select>
      <select aria-label="Status" name="status" defaultValue={status}><option value="">Any status</option>{STATUSES.map((value) => <option key={value} value={value}>{value}</option>)}</select>
      <Button type="submit">Filter</Button>
    </form>
    <div className="tf-card">
      <p className="tf-eyebrow">What is getting stuck</p>
      <p>{friction.sampleSize} recent events.</p>
      {friction.failureRateByWorkflow.slice(0, 6).map((row) => <p key={row.workflow}>{row.workflow}: {row.failures} failed, {row.successes} completed{row.failureRate == null ? "" : ` (${Math.round(row.failureRate * 100)}%)`}</p>)}
      <p>Invoice uploads still unfinished: {friction.invoiceAbandonment.length}</p>
      <p>Saved work with a failed handoff: {friction.committedThenIntegrationFailed.length}</p>
      <p>Operations retried after a failure: {friction.repeatedAttempts.length}</p>
      {friction.issueRoutes.slice(0, 5).map((row) => <p key={row.route}>{row.route}: {row.reports} reports</p>)}
    </div>
    <div className="tf-stack">
      {signals.filter((signal) => signal.businessCount >= 2).map((signal) => <article className="tf-card" key={signal.fingerprint}>
        <p><strong>{signal.workflow || "system"}</strong> · {signal.occurrenceCount} times · {signal.businessCount} stores · {signal.sharing.replaceAll("_", " ")}</p>
        <p>{signal.sanitizedMessage || "No safe message stored."}</p>
        <div className="tf-horizontal">
          <Button onClick={() => void group(signal.fingerprint, "confirmed_shared")}>Same problem</Button>
          <Button onClick={() => void group(signal.fingerprint, "individual")}>Keep separate</Button>
        </div>
      </article>)}
    </div>
    <div className="tf-stack">
      {rows.length ? rows.map((issue) => <IssueCard key={issue.id} issue={issue} signal={signals.find((item) => item.fingerprint === issue.error_fingerprint)} onSave={save} />) : <p>No reports yet.</p>}
    </div>
  </div></section>;
}

function IssueCard({ issue, signal, onSave }: { issue: Issue; signal?: Signal; onSave: (issue: Issue, status: string, resolution: string) => Promise<void> }) {
  const [status, setStatus] = useState(issue.status);
  const [resolution, setResolution] = useState(issue.resolution || "");
  const [saving, setSaving] = useState(false);
  return <article className="tf-card">
    <p className="tf-eyebrow">{issue.module} · {issue.severity} · {issue.status} · {new Date(issue.created_at).toLocaleString()}</p>
    <p>{issue.description}</p>
    <p className="tf-meta">{issue.route || "Screen not recorded"}{signal ? ` · ${signal.occurrenceCount} related failures · ${signal.businessCount} stores · ${signal.sharing.replaceAll("_", " ")}` : ""}</p>
    <label className="tf-field"><span>Status</span>
      <select aria-label={`${issue.module} status`} value={status} onChange={(event) => setStatus(event.target.value)}>{STATUSES.map((value) => <option key={value} value={value}>{value}</option>)}</select>
    </label>
    <label className="tf-field"><span>What we did</span>
      <textarea className="tf-ops-note" aria-label={`${issue.module} resolution`} value={resolution} maxLength={2000} onChange={(event) => setResolution(event.target.value)} />
    </label>
    <Button variant="primary" disabled={saving} onClick={() => { setSaving(true); void onSave(issue, status, resolution).finally(() => setSaving(false)); }}>{saving ? "Saving…" : "Save"}</Button>
  </article>;
}

"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { DELIVERY, post, timeAgo, useJson } from "./shared";
import "./communications.css";

type Summary = { needsAction: number; jobs: Record<string, { ready: number; unit: string; unseen: boolean; text: string }> };

/** Production home and job rows. Silent when Communications isn't set up. */
export function useProductionComms(enabled: boolean, refreshKey: unknown) {
  const [summary, setSummary] = useState<Summary | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    fetch("/api/communications/production/summary", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((s) => live && setSummary(s))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [enabled, refreshKey]);
  return summary;
}

export function ProductionCommsChip({ summary }: { summary: Summary | null }) {
  if (!summary?.needsAction) return null;
  return <Link className="cm-pr-chip" href="/more/communications">WhatsApp · {summary.needsAction} need{summary.needsAction === 1 ? "s" : ""} action</Link>;
}

type JobPanel = {
  connection: { state: string; label: string };
  worker: { connected: boolean; consent: string | null };
  conversationId: string | null;
  unseen: boolean;
  notifications: { id: string; rule: string | null; purpose: string; status: string; outboxStatus: string; reason: string | null; error: string | null; at: string; canResend: boolean }[];
  declarations: { id: string; status: string; quantity: number | null; unit: string | null; fulfilled: number; closed: boolean; seen: boolean; at: string; note: string | null }[];
  recent: { id: string; direction: string; body: string | null; status: string; at: string }[];
  canAct: boolean;
};

const RULE: Record<string, string> = { "production.job_issued": "Job details", "production.receipt_recorded": "Receipt result", "production.ready_declared": "Acknowledgment" };
const pieces = (n: number, u: string | null) => `${n} ${!u || u === "pcs" ? (n === 1 ? "piece" : "pieces") : u}`;

/** Messages for one job. The same records as the Communications inbox; marking seen updates both. */
export function JobMessages({ jobId }: { jobId: string }) {
  const { data, reload } = useJson<JobPanel>(`/api/communications/production/jobs/${jobId}`);
  const [busy, setBusy] = useState(false);
  if (!data || data.connection.state === "not_configured") return null;
  const open = data.declarations.filter((d) => d.status === "confirmed" && !d.closed);
  const latestNotification = data.notifications.find((n) => n.rule === "production.job_issued") || data.notifications[0];
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
      void reload();
    }
  };
  return (
    <section className="cm-job" aria-label="WhatsApp messages for this job">
      <div className="cm-job-head">
        <h3>WhatsApp</h3>
        {data.conversationId ? <Link className="tf-link" href={`/more/communications/c/${data.conversationId}`}>Open conversation</Link> : null}
      </div>
      {!data.worker.connected ? <span className="tf-cap">This worker isn&apos;t connected on WhatsApp. <Link className="cm-inline-link" href="/more/communications/contacts">Connect</Link></span> : null}
      {open.map((d) => (
        <div key={d.id} className="cm-job-line">
          <span className="cm-ready">Reported {pieces(d.quantity! - d.fulfilled, d.unit)} ready{d.note ? ` · “${d.note}”` : ""}</span>
          <small>{timeAgo(d.at)}</small>
        </div>
      ))}
      {open.length ? <span className="tf-cap">A report, not a receipt: record what actually arrives with Receive items.</span> : null}
      {data.unseen && data.conversationId && data.canAct ? (
        <button type="button" className="tf-button" disabled={busy} onClick={() => void act(() => post(`/api/communications/conversations/${data.conversationId}/seen`))}>Mark seen</button>
      ) : null}
      {data.notifications.slice(0, 3).map((n) => (
        <div key={n.id} className="cm-job-line">
          <span>{RULE[n.rule || ""] || (n.purpose === "clarification" ? "Question" : "Message")}: <b>{DELIVERY[n.status]?.label || n.status}</b>{n.reason ? ` — ${n.reason}` : n.error ? ` — ${n.error}` : ""}</span>
          <small>{timeAgo(n.at)}</small>
        </div>
      ))}
      {latestNotification?.canResend ? (
        <button type="button" className="tf-button" disabled={busy} onClick={() => void act(() => post(`/api/communications/outbox/${latestNotification.id}`, { action: "resend" }))}>
          {latestNotification.status === "suppressed" ? "Send now" : "Send again"}
        </button>
      ) : null}
      {data.recent.length ? <span className="tf-cap">Latest: {data.recent.at(-1)!.direction === "outbound" ? "You: " : ""}“{(data.recent.at(-1)!.body || "").slice(0, 80)}”</span> : null}
    </section>
  );
}

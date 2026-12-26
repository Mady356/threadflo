"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { money } from "../ui";
import { api } from "./client";

export type Insight = {
  id: string;
  rule: string;
  ruleVersion: string;
  severity: "info" | "review" | "attention";
  title: string;
  summary: string;
  nextStep: string;
  condition: string;
  coverage: string[];
  firstDetectedAt: string;
  lastDetectedAt: string;
  evidence: {
    records: { id: string; label: string; href: string; detail?: string; amount?: number; quantity?: number; unit?: string }[];
    recordCount: number;
    inputs: Record<string, string | number | null>;
    snapshot: { from: string; to: string; asOf: string; timezone: string; rules?: string; current?: boolean };
  };
};
const SEVERITY: Record<Insight["severity"], string> = { attention: "Needs attention", review: "Worth reviewing", info: "For information" };
const ASK: Record<string, string> = {
  "jobs-overdue": "Which jobs are overdue with my karigars?",
  "unsold-stock": "Which items haven't sold in the last 60 days?",
  "slow-movers": "Show me products with a lot of available stock but very few sales.",
  "customer-balances": "How much do customers owe us?",
};
/** One deterministic insight: fact first, then how it was found, records and a practical next step. */
export function InsightCard({
  insight: i,
  busy,
  onAsk,
  onState,
  compact = false,
}: {
  insight: Insight;
  busy?: boolean;
  onAsk?: (question: string) => void;
  onState?: (id: string, state: "dismissed" | "snoozed") => void;
  compact?: boolean;
}) {
  if (compact)
    return (
      <article className={`in-insight in-insight-compact in-insight-${i.severity}`}>
        <h3>{i.title}</h3>
        <p>{i.summary}</p>
        <div className="in-insight-links">
          {onAsk && ASK[i.rule] && (
            <button disabled={busy} onClick={() => onAsk(ASK[i.rule])}>Show list</button>
          )}
          {onState && (
            <>
              <button disabled={busy} onClick={() => onState(i.id, "snoozed")}>Snooze 7 days</button>
              <button disabled={busy} onClick={() => onState(i.id, "dismissed")}>Dismiss</button>
            </>
          )}
        </div>
      </article>
    );
  return (
    <article className={`in-insight in-insight-${i.severity}`}>
      <p className="in-eyebrow">{SEVERITY[i.severity]}</p>
      <h3>{i.title}</h3>
      <p>{i.summary}</p>
      <p className="in-next">{i.nextStep}</p>
      <details>
        <summary>How this was found</summary>
        <p>{i.condition}</p>
        <p className="in-muted">
          Rule {i.ruleVersion} · {i.evidence.snapshot.current ? "current records" : `data ${i.evidence.snapshot.from} – ${i.evidence.snapshot.to}`} · {i.evidence.snapshot.timezone} · checked {new Date(i.lastDetectedAt).toLocaleString()}
        </p>
        {i.coverage.map((c) => (
          <p key={c} className="in-muted">{c}</p>
        ))}
      </details>
      {i.evidence.records.slice(0, 3).map((r) => (
        <Link key={r.id} className="in-row" href={r.href}>
          <span>
            {r.label}
            <small>{r.detail}</small>
          </span>
          <span>{r.amount !== undefined ? money(r.amount) : r.quantity !== undefined ? `${r.quantity} ${r.unit}` : ""}<ChevronRight size={16} /></span>
        </Link>
      ))}
      {i.evidence.recordCount > 3 && <p className="in-muted">{i.evidence.recordCount - 3} more in the full list.</p>}
      <div className="in-actions">
        {onAsk && ASK[i.rule] && (
          <button disabled={busy} onClick={() => onAsk(ASK[i.rule])}>Show full list</button>
        )}
        {onState && (
          <>
            <button disabled={busy} onClick={() => onState(i.id, "snoozed")}>Snooze 7 days</button>
            <button disabled={busy} onClick={() => onState(i.id, "dismissed")}>Dismiss</button>
          </>
        )}
      </div>
    </article>
  );
}
/** Compact attention cards on the Ask landing. Deterministic rules only; no model call. */
export function AttentionCards({ entity, onAsk }: { entity: string; onAsk?: (question: string) => void }) {
  const [insights, setInsights] = useState<Insight[] | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void api<{ insights: Insight[] }>({ view: "insights", entity }, undefined, controller.signal)
      .then((v) => !controller.signal.aborted && setInsights(v.insights))
      .catch((e) => !controller.signal.aborted && setError(e.message));
    return () => controller.abort();
  }, [entity]);
  async function state(id: string, next: "dismissed" | "snoozed") {
    setBusy(true);
    try {
      await api({}, { action: "insight-state", entity, id, state: next, days: 7 });
      setInsights((old) => old?.filter((i) => i.id !== id) || null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (error) return <p className="in-muted in-attention-note">Checks unavailable: {error}</p>;
  if (!insights) return <p className="in-muted in-attention-note" role="status">Checking recorded data…</p>;
  if (!insights.length) return null;
  return (
    <section className="in-attention" aria-label="Needs attention">
      <h2 className="in-eyebrow">From your records today</h2>
      {insights.slice(0, 2).map((i) => (
        <InsightCard key={i.id} compact insight={i} busy={busy} onAsk={onAsk} onState={(id, s) => void state(id, s)} />
      ))}
      {onAsk && insights.length > 2 && (
        <button className="in-pill" onClick={() => onAsk("What should I pay attention to today?")}>
          See all {insights.length}
        </button>
      )}
    </section>
  );
}

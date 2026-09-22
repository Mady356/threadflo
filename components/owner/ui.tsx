"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import type { NamedShare, OwnerInsight, RecommendedAction } from "@/lib/owner/types";
import { formatOwnerInr, formatOwnerPct } from "@/lib/owner/format";

export function OwnerSection({
  title,
  children,
  action,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <section className="grid gap-3">
      <div className="flex items-end justify-between gap-3">
        <h2 className="font-display text-xl text-ink md:text-2xl">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function OwnerFreshness({ iso, demo }: { iso?: string; demo?: boolean }) {
  if (!iso) return null;
  const date = new Date(iso);
  const label = Number.isFinite(date.getTime())
    ? `Based on records through ${date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}`
    : "Updated from business records";
  return (
    <p className="text-xs font-medium text-muted">
      {label}
      {demo ? " · Demo ageing overlay active" : ""}
    </p>
  );
}

export function InsightCard({
  insight,
  cta,
  compact,
}: {
  insight: OwnerInsight;
  cta?: string;
  compact?: boolean;
}) {
  const href = insight.href || `/owner/insights/${insight.id}`;
  const severityRing =
    insight.severity === "important"
      ? "ring-sage/40"
      : insight.severity === "attention"
        ? "ring-border"
        : "ring-border/60";

  return (
    <Link
      href={href}
      className={`block rounded-2xl bg-white p-4 shadow-[0_1px_0_rgba(33,30,25,0.04)] ring-1 ${severityRing} transition hover:bg-[#fbf8f1] md:p-5`}
    >
      <p className={`font-display leading-snug text-ink ${compact ? "text-lg" : "text-xl md:text-2xl"}`}>
        {insight.title}
      </p>
      <p className="mt-2 text-sm leading-relaxed text-muted">{insight.summary}</p>
      <p className="mt-4 text-sm font-semibold text-sageDark">
        {cta || (insight.explanationAvailable ? "Understand why →" : "Explore →")}
      </p>
    </Link>
  );
}

export function MetricTile({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint?: string;
}) {
  return (
    <div className="rounded-2xl bg-white/80 px-4 py-3 ring-1 ring-border/50">
      <p className="text-xs font-medium text-muted">{label}</p>
      <p className="mt-1 font-display text-2xl text-ink">{value}</p>
      {hint ? <p className="mt-1 text-xs font-medium text-muted">{hint}</p> : null}
    </div>
  );
}

export function ShareBars({
  rows,
  limit = 5,
}: {
  rows: NamedShare[];
  limit?: number;
}) {
  if (!rows.length) {
    return <p className="text-sm text-muted">Not enough data yet.</p>;
  }
  const visible = rows.slice(0, limit);
  return (
    <div className="grid gap-2.5">
      {visible.map((row) => (
        <div key={row.id} className="grid gap-1">
          <div className="flex items-center justify-between gap-2 text-sm">
            <span className="font-medium text-ink">{row.name}</span>
            <span className="text-muted">{formatOwnerPct(row.percentage)}</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-[#efe8dc]">
            <div
              className="h-full rounded-full bg-sage"
              style={{ width: `${Math.min(100, Math.max(2, row.percentage))}%` }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

export function StateShares({
  fast,
  moderate,
  slow,
}: {
  fast: number;
  moderate: number;
  slow: number;
}) {
  const rows = [
    { label: "Fast moving", value: fast },
    { label: "Moderate", value: moderate },
    { label: "Slow moving", value: slow },
  ];
  return (
    <div className="grid gap-2">
      {rows.map((row) => (
        <div key={row.label} className="flex items-center justify-between gap-3 text-sm">
          <span className="font-medium text-ink">{row.label}</span>
          <span className="tabular-nums text-muted">{formatOwnerPct(row.value)}</span>
        </div>
      ))}
      <div className="mt-1 flex h-3 overflow-hidden rounded-full bg-[#efe8dc]">
        <div className="bg-sage" style={{ width: `${fast}%` }} />
        <div className="bg-sage/50" style={{ width: `${moderate}%` }} />
        <div className="bg-[#c4b49a]" style={{ width: `${slow}%` }} />
      </div>
    </div>
  );
}

export function EmptyAnalytics({
  title,
  body,
}: {
  title: string;
  body: string;
}) {
  return (
    <div className="rounded-2xl bg-white/70 px-5 py-8 text-center ring-1 ring-border/50">
      <p className="font-display text-xl text-ink">{title}</p>
      <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-muted">{body}</p>
    </div>
  );
}

export function AskField({
  href = "/owner/ask",
  placeholder = "Ask a question about your business...",
}: {
  href?: string;
  placeholder?: string;
}) {
  return (
    <Link
      href={href}
      className="flex min-h-12 items-center rounded-2xl bg-white px-4 text-sm font-medium text-muted ring-1 ring-border/70 transition hover:ring-sage/40"
    >
      {placeholder}
    </Link>
  );
}

export function ActionList({ actions }: { actions: RecommendedAction[] }) {
  if (!actions.length) return null;
  return (
    <div className="grid gap-3">
      {actions.map((action) => (
        <div
          key={action.id}
          className="flex flex-col gap-3 rounded-2xl bg-white p-4 ring-1 ring-border/60 sm:flex-row sm:items-center sm:justify-between"
        >
          <div>
            <p className="font-semibold text-ink">{action.label}</p>
            {action.description ? (
              <p className="mt-1 text-sm text-muted">{action.description}</p>
            ) : null}
            {!action.supported ? (
              <p className="mt-1 text-xs font-medium text-muted">Coming later — not executable yet</p>
            ) : null}
          </div>
          {action.supported && action.href ? (
            <Link
              href={action.href}
              className="inline-flex min-h-10 shrink-0 items-center justify-center rounded-xl bg-sage px-4 text-sm font-semibold text-white"
            >
              Take Action
            </Link>
          ) : (
            <span className="inline-flex min-h-10 shrink-0 items-center justify-center rounded-xl bg-[#efe8dc] px-4 text-sm font-semibold text-muted">
              Not available
            </span>
          )}
        </div>
      ))}
    </div>
  );
}

export function moneyOrDash(value: number) {
  return value > 0 ? formatOwnerInr(value) : "—";
}

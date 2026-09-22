"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import type { NamedShare } from "@/lib/owner/types";
import { formatOwnerPct } from "@/lib/owner/format";

/** Page content shell — titles live here, not duplicated in AppShell. */
export function OwnerPage({
  title,
  meta,
  actions,
  children,
}: {
  title: string;
  meta?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="grid gap-10">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="font-display text-3xl tracking-tight text-ink md:text-[2.35rem]">{title}</h1>
          {meta ? <p className="mt-1.5 text-sm text-muted">{meta}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </header>
      {children}
    </div>
  );
}

export function OwnerSection({
  title,
  action,
  children,
}: {
  title?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="grid gap-4">
      {(title || action) && (
        <div className="flex items-baseline justify-between gap-3">
          {title ? <h2 className="text-sm font-semibold uppercase tracking-[0.08em] text-muted">{title}</h2> : <span />}
          {action}
        </div>
      )}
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
    <span className="text-sm text-muted">
      {label}
      {demo ? " · Demo overlay" : ""}
    </span>
  );
}

/** Aligned metric row with thin dividers — not cards. */
export function OwnerMetricRow({
  items,
}: {
  items: Array<{ label: string; value: string; hint?: string }>;
}) {
  return (
    <div className="grid gap-6 border-y border-[#e8dfd0]/80 py-5 sm:grid-cols-2 lg:grid-cols-4 lg:gap-0">
      {items.map((item, index) => (
        <div
          key={item.label}
          className={`min-w-0 ${index > 0 ? "lg:border-l lg:border-[#e8dfd0]/80 lg:pl-6" : ""} ${index < items.length - 1 ? "lg:pr-6" : ""}`}
        >
          <p className="text-xs font-medium text-muted">{item.label}</p>
          <p className="mt-1 font-display text-2xl text-ink md:text-[1.75rem]">{item.value}</p>
          {item.hint ? <p className="mt-1 text-xs text-muted">{item.hint}</p> : null}
        </div>
      ))}
    </div>
  );
}

export function OwnerInsightRow({
  title,
  summary,
  href,
  cta = "Understand why →",
  onClick,
}: {
  title: string;
  summary?: string;
  href?: string;
  cta?: string;
  onClick?: () => void;
}) {
  const className =
    "group block border-b border-[#e8dfd0]/70 py-5 first:pt-0 last:border-0 last:pb-0 transition";
  const body = (
    <>
      <p className="font-display text-xl leading-snug text-ink md:text-2xl">{title}</p>
      {summary ? <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">{summary}</p> : null}
      <p className="mt-3 text-sm font-semibold text-sageDark group-hover:underline">{cta}</p>
    </>
  );
  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={`${className} w-full text-left`}>
        {body}
      </button>
    );
  }
  if (href) {
    return (
      <Link href={href} className={className}>
        {body}
      </Link>
    );
  }
  return <div className={className}>{body}</div>;
}

export function OwnerShareBars({ rows, limit = 6 }: { rows: NamedShare[]; limit?: number }) {
  if (!rows.length) return <p className="text-sm text-muted">Not enough data yet.</p>;
  return (
    <div className="grid gap-3">
      {rows.slice(0, limit).map((row) => (
        <div key={row.id} className="grid gap-1.5">
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="font-medium text-ink">{row.name}</span>
            <span className="tabular-nums text-muted">{formatOwnerPct(row.percentage)}</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-[#efe8dc]">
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

export function OwnerReportLink({ href, label }: { href: string; label: string }) {
  return (
    <Link href={href} className="text-sm font-semibold text-sageDark hover:underline">
      {label} →
    </Link>
  );
}

export function OwnerEmpty({
  title,
  body,
  action,
}: {
  title: string;
  body: string;
  action?: ReactNode;
}) {
  return (
    <div className="border-y border-[#e8dfd0]/70 py-10">
      <p className="font-display text-xl text-ink">{title}</p>
      <p className="mt-2 max-w-lg text-sm leading-relaxed text-muted">{body}</p>
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function OwnerEntityButton({
  children,
  onClick,
  className = "",
}: {
  children: ReactNode;
  onClick?: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`text-left font-semibold text-ink underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-sage/40 ${className}`}
    >
      {children}
    </button>
  );
}

export function OwnerTable({
  headers,
  children,
}: {
  headers: string[];
  children: ReactNode;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="min-w-full text-left text-sm">
        <thead>
          <tr className="border-b border-[#e8dfd0] text-xs font-semibold uppercase tracking-wide text-muted">
            {headers.map((h) => (
              <th key={h} className="px-0 py-3 pr-4 font-semibold first:pl-0">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

/** Back-compat aliases used by older owner pages during migration */
export const OwnerSectionLegacy = OwnerSection;
export const InsightCard = OwnerInsightRow;
export const MetricTile = ({ label, value, hint }: { label: string; value: string; hint?: string }) => (
  <div>
    <p className="text-xs text-muted">{label}</p>
    <p className="mt-1 font-display text-2xl text-ink">{value}</p>
    {hint ? <p className="mt-1 text-xs text-muted">{hint}</p> : null}
  </div>
);
export const ShareBars = OwnerShareBars;
export const StateShares = ({
  fast,
  moderate,
  slow,
}: {
  fast: number;
  moderate: number;
  slow: number;
}) => (
  <OwnerShareBars
    rows={[
      { id: "fast", name: "Fast moving", value: fast, percentage: fast },
      { id: "mod", name: "Moderate", value: moderate, percentage: moderate },
      { id: "slow", name: "Slow moving", value: slow, percentage: slow },
    ]}
  />
);
export const EmptyAnalytics = OwnerEmpty;
export const AskField = () => null;
export const ActionList = ({
  actions,
}: {
  actions: Array<{ id: string; label: string; description?: string; supported: boolean; href?: string }>;
}) => (
  <div className="grid gap-4">
    {actions.map((action) => (
      <div key={action.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-[#e8dfd0]/70 py-3 last:border-0">
        <div>
          <p className="font-semibold text-ink">{action.label}</p>
          {action.description ? <p className="mt-1 text-sm text-muted">{action.description}</p> : null}
        </div>
        {action.supported && action.href ? (
          <Link href={action.href} className="text-sm font-semibold text-sageDark">
            Take action →
          </Link>
        ) : (
          <span className="text-xs text-muted">Not available yet</span>
        )}
      </div>
    ))}
  </div>
);
export function moneyOrDash(value: number, format: (n: number) => string = (n) => String(n)) {
  return value > 0 ? format(value) : "—";
}

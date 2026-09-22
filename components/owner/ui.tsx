"use client";

import Link from "next/link";
import Image from "next/image";
import { ArrowRight, Package } from "lucide-react";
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
  meta?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="owner-page grid gap-8">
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
    <section className="grid content-start gap-4 min-w-0">
      {(title || action) && (
        <div className="flex items-baseline justify-between gap-3">
          {title ? <h2 className="font-sans text-[15px] font-semibold text-ink">{title}</h2> : <span />}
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
    <div className={`grid grid-cols-2 gap-y-5 border-y border-[#e8dfd0]/80 py-5 ${items.length === 3 ? "lg:grid-cols-3" : "lg:grid-cols-4"} lg:gap-0`}>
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
    "group block rounded-lg border border-[#e8dfd0]/70 bg-white/50 p-5 transition hover:bg-white/80 focus-visible:outline-sage";
  const body = (
    <>
      <p className="font-display text-xl leading-snug text-ink">{title}</p>
      {summary ? <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">{summary}</p> : null}
      {href || onClick ? <p className="mt-3 text-sm font-semibold text-sageDark">{cta}</p> : null}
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

export function OwnerShareBars({ rows, limit = 6, onSelect, amounts = false }: { rows: NamedShare[]; limit?: number; onSelect?: (id: string) => void; amounts?: boolean }) {
  if (!rows.length) return <p className="text-sm text-muted">Not enough data yet.</p>;
  return (
    <div className="grid gap-3">
      {rows.slice(0, limit).map((row, index) => (
        <div key={row.id} className="grid gap-1.5">
          <div className="flex items-baseline justify-between gap-3 text-sm">
            {onSelect ? <button type="button" onClick={() => onSelect(row.id)} className="font-medium text-sageDark text-left hover:text-sage focus-visible:ring-2 focus-visible:ring-sage">{row.name} <ArrowRight className="inline" size={12} /></button> : <span className="font-medium text-ink">{row.name}</span>}
            <span className="tabular-nums text-muted">{amounts ? new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(row.value) : formatOwnerPct(row.percentage)}</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-[#efe8dc]">
            <div
              className="h-full rounded-full"
              style={{ width: `${Math.min(100, Math.max(0, row.percentage))}%`, backgroundColor: ["#527b69", "#94ad9e", "#b7ad96", "#c5cfc4"][index % 4] }}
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
    <div className="border-b border-[#e8dfd0]/70 pb-6">
      <p className="font-sans text-base font-semibold text-ink">{title}</p>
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
      className={`inline-flex items-center gap-2 rounded text-left font-medium text-sageDark hover:bg-sageSoft focus:outline-none focus-visible:ring-2 focus-visible:ring-sage/40 ${className}`}
    >
      {children}
      <ArrowRight size={13} className="shrink-0" aria-hidden="true" />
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
    <div className="overflow-x-auto rounded-lg border border-[#e8dfd0]/70 bg-white/40 px-4">
      <table className="min-w-full text-left text-sm">
        <thead>
          <tr className="border-b border-[#e8dfd0] text-xs font-semibold text-muted">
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

export function OwnerRecordRow({ title, meta, detail, image, onClick, urgent = false }: { title: string; meta?: string; detail?: string; image?: string; onClick: () => void; urgent?: boolean }) {
  return <button type="button" onClick={onClick} className="group flex w-full items-center gap-3 border-b border-border/60 px-4 py-3 text-left transition last:border-0 hover:bg-sageSoft/70 focus-visible:outline-sage">
    <span className="grid h-11 w-11 shrink-0 place-items-center overflow-hidden rounded-md bg-surface text-muted">
      {image ? <Image src={image} alt="" width={44} height={44} unoptimized className="h-full w-full object-cover" /> : <Package size={19} strokeWidth={1.4} />}
    </span>
    <span className="min-w-0 flex-1"><span className="block text-sm font-medium text-ink">{title}</span>{meta ? <span className="mt-1 block text-xs leading-relaxed text-muted">{meta}</span> : null}</span>
    {detail ? <span className={`text-right text-xs tabular-nums ${urgent ? "text-clay" : "text-muted"}`}>{detail}</span> : null}
    <ArrowRight size={15} className="shrink-0 text-sageDark transition group-hover:translate-x-0.5" />
  </button>;
}

export function OwnerRecordList({ children }: { children: ReactNode }) {
  return <div className="overflow-hidden rounded-lg border border-border/70 bg-white/45">{children}</div>;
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

import Link from "next/link";
import { ArrowUpRight } from "lucide-react";

/** Compact analytics row: label, optional metric, optional drill-down link. */
export function AnalyticsMetric({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-lg bg-card px-3 py-2.5 ring-1 ring-border/70">
      <p className="text-[11px] font-medium text-muted">{label}</p>
      <p className="mt-0.5 text-lg font-semibold tabular-nums text-ink">{value}</p>
    </div>
  );
}

export function AnalyticsList({
  title,
  href,
  hrefLabel,
  empty,
  children,
}: {
  title: string;
  href?: string;
  hrefLabel?: string;
  empty?: string;
  children: React.ReactNode;
}) {
  const hasChildren = Array.isArray(children) ? children.length > 0 : Boolean(children);
  if (!hasChildren && empty) return null;
  return (
    <section>
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-ink">{title}</h2>
        {href && hrefLabel && (
          <Link href={href} className="inline-flex items-center gap-1 text-xs font-semibold text-sageDark hover:text-sage">
            {hrefLabel} <ArrowUpRight size={12} />
          </Link>
        )}
      </div>
      {hasChildren ? (
        <ul className="mt-2 divide-y divide-border/60 rounded-lg bg-card ring-1 ring-border/70">{children}</ul>
      ) : (
        <p className="mt-2 text-sm font-medium text-muted">{empty}</p>
      )}
    </section>
  );
}

export function AnalyticsListItem({
  href,
  title,
  subtitle,
  trailing,
}: {
  href: string;
  title: string;
  subtitle?: string | null;
  trailing?: string | null;
}) {
  return (
    <li>
      <Link href={href} className="flex items-center justify-between gap-3 px-3 py-2.5 hover:bg-sageSoft/50">
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium text-ink">{title}</span>
          {subtitle && <span className="block truncate text-xs text-muted">{subtitle}</span>}
        </span>
        {trailing && <span className="shrink-0 text-xs font-semibold tabular-nums text-muted">{trailing}</span>}
      </Link>
    </li>
  );
}

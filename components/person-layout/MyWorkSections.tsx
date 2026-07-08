"use client";

import Link from "next/link";
import { AlertCircle, ArrowRight, CalendarClock, Camera, CheckCircle2, ClipboardList, Search, UsersRound } from "lucide-react";
import { MasterSearch } from "@/components/os/MasterSearch";
import type { OperationalFormDefinition } from "@/lib/operational-form-registry";
import { formatHumanLabel } from "@/lib/os-format";
import type { PersonQuickAction } from "@/lib/person-layout";
import type { OperationalEvent } from "@/lib/operational-events-types";
import { getWorkItemPrimaryAction, type WorkItem } from "@/lib/work-items";

export function MyWorkHeader({ title, description, personName }: { title: string; description: string; personName: string }) {
  return (
    <header className="grid gap-1">
      <div className="flex items-center gap-2 text-sageDark"><ClipboardList size={18} /><p className="text-xs font-semibold uppercase tracking-[0.12em]">{personName}</p></div>
      <h1 className="font-display text-3xl text-ink">{title}</h1>
      <p className="text-sm font-medium text-muted">{description}</p>
    </header>
  );
}

export function ProductSearchScanBox({ showSearch, showScan, onScan }: { showSearch: boolean; showScan: boolean; onScan: () => void }) {
  if (!showSearch && !showScan) return null;
  return (
    <section className="grid gap-3 lg:grid-cols-[1fr_auto]">
      {showSearch && <MasterSearch compact />}
      {showScan && <button type="button" onClick={onScan} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-card px-4 text-sm font-semibold text-ink ring-1 ring-border/80"><Camera size={17} />Scan label</button>}
    </section>
  );
}

function moduleBadgeClass(module: WorkItem["module"]) {
  if (module === "purchase") return "bg-brassSoft text-brass";
  if (module === "production") return "bg-sageSoft text-sageDark";
  return "bg-surface text-muted ring-1 ring-border/70";
}

function formatDueDate(value?: string | null) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

export function WorkTaskCard({ item, productLabel, customerLabel }: { item: WorkItem; productLabel?: string | null; customerLabel?: string | null }) {
  const action = getWorkItemPrimaryAction(item, { productTitle: productLabel, customerName: customerLabel });
  const due = formatDueDate(item.due_date);
  const attention = item.status === "blocked" || item.priority === "urgent";
  return (
    <article className={`rounded-2xl bg-card p-4 ring-1 ${attention ? "ring-urgent/25" : "ring-border/80"}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
            <span className={`rounded-full px-2.5 py-1 ${moduleBadgeClass(item.module)}`}>{formatHumanLabel(item.module)}</span>
            {item.priority !== "normal" && <span className={item.priority === "urgent" ? "rounded-full bg-urgentSoft px-2.5 py-1 text-urgent" : "rounded-full bg-brassSoft px-2.5 py-1 text-brass"}>{formatHumanLabel(item.priority)}</span>}
            <span className="text-muted">{formatHumanLabel(item.status)}</span>
          </div>
          <h3 className="mt-2 text-base font-semibold text-ink">{item.title}</h3>
          <p className="mt-1 text-sm text-muted">{item.description}</p>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
            {productLabel && <span>Product: {productLabel}</span>}
            {customerLabel && <span>Customer: {customerLabel}</span>}
            {due && <span className="inline-flex items-center gap-1"><CalendarClock size={13} />Due {due}</span>}
          </div>
        </div>
        <Link href={action.href} className="inline-flex min-h-10 shrink-0 items-center gap-2 rounded-xl bg-sage px-4 text-sm font-semibold text-white transition hover:bg-sageDark">{action.label}<ArrowRight size={15} /></Link>
      </div>
    </article>
  );
}

type WorkListProps = {
  title?: string;
  description?: string;
  items: WorkItem[];
  productLabel: (item: WorkItem) => string | null;
  customerLabel: (item: WorkItem) => string | null;
  emptyTitle?: string;
  emptyDescription?: string;
};

export function AssignedWorkList({ title = "Assigned work", description, items, productLabel, customerLabel, emptyTitle = "No assigned work right now", emptyDescription = "New tasks will appear here when they are assigned to you." }: WorkListProps) {
  return (
    <section className="grid gap-3">
      <div><h2 className="text-lg font-semibold text-ink">{title}</h2>{description && <p className="text-sm text-muted">{description}</p>}</div>
      {items.length ? items.map((item) => <WorkTaskCard key={item.id} item={item} productLabel={productLabel(item)} customerLabel={customerLabel(item)} />) : <div className="rounded-2xl bg-card px-5 py-8 text-center ring-1 ring-border/80"><p className="font-semibold text-ink">{emptyTitle}</p><p className="mt-1 text-sm text-muted">{emptyDescription}</p></div>}
    </section>
  );
}

export function PersonCurrentWorkPanel(props: WorkListProps) {
  return <AssignedWorkList {...props} />;
}

export function RequiredFormsGrid({ forms }: { forms: OperationalFormDefinition[] }) {
  return (
    <section>
      <div><h2 className="text-lg font-semibold text-ink">Required forms</h2><p className="text-sm text-muted">Only forms enabled by this person&apos;s function access are shown.</p></div>
      {forms.length ? <div className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">{forms.map((form) => <Link key={form.form_key} href={form.href} className="rounded-xl bg-card p-3 ring-1 ring-border/80 transition hover:bg-sageSoft"><p className="text-sm font-semibold text-ink">{form.label}</p><p className="mt-1 text-xs leading-5 text-muted">{form.description}</p></Link>)}</div> : <p className="mt-3 rounded-xl bg-card p-4 text-sm text-muted ring-1 ring-border/80">No operational forms available for this profile.</p>}
    </section>
  );
}

export function QuickActionsGrid({ actions }: { actions: PersonQuickAction[] }) {
  if (!actions.length) return null;
  return <section><h2 className="text-lg font-semibold text-ink">Quick actions</h2><div className="mt-3 flex flex-wrap gap-2">{actions.map((action) => <Link key={action.key} href={action.href} className="inline-flex min-h-10 items-center rounded-xl bg-card px-4 text-sm font-semibold text-ink ring-1 ring-border/80 transition hover:bg-sageSoft">{action.label}</Link>)}</div></section>;
}

export function RecentlySubmittedList({ events }: { events: OperationalEvent[] }) {
  return (
    <section className="rounded-2xl bg-card p-4 ring-1 ring-border/80">
      <div className="flex items-center gap-2"><CheckCircle2 size={17} className="text-sage" /><h2 className="text-base font-semibold text-ink">Recently submitted</h2></div>
      {events.length ? <div className="mt-3 divide-y divide-border/60">{events.map((event) => <div key={event.id} className="flex items-start justify-between gap-3 py-2.5"><div><p className="text-sm font-medium text-ink">{event.title}</p><p className="mt-0.5 text-xs text-muted">{formatHumanLabel(event.event_type)}</p></div><time className="shrink-0 text-xs text-muted">{new Date(event.created_at).toLocaleDateString("en-IN")}</time></div>)}</div> : <p className="mt-2 text-sm text-muted">Completed forms will appear here after a successful save.</p>}
    </section>
  );
}

export function OverdueWorkList(props: Omit<WorkListProps, "title">) { return <AssignedWorkList title="Overdue work" {...props} emptyTitle="No overdue work" emptyDescription="There are no overdue assigned tasks in this scope." />; }
export function BlockedWorkList(props: Omit<WorkListProps, "title">) { return <AssignedWorkList title="Blocked work" {...props} emptyTitle="No blocked work" emptyDescription="There are no blocked assigned tasks in this scope." />; }
export function ApprovalsList(props: Omit<WorkListProps, "title">) { return <AssignedWorkList title="Approvals needed" {...props} emptyTitle="No pending approvals" emptyDescription="Rate and discount approvals will appear here." />; }
export function ExceptionsList(props: Omit<WorkListProps, "title">) { return <AssignedWorkList title="Exceptions" {...props} emptyTitle="No active exceptions" emptyDescription="Blocked, urgent, and correction work will appear here." />; }

export function TeamOverviewPanel({ items }: { items: WorkItem[] }) {
  const groups = Array.from(items.reduce((map, item) => {
    const current = map.get(item.module) || { open: 0, blocked: 0, overdue: 0 };
    current.open += ["open", "in_progress", "blocked"].includes(item.status) ? 1 : 0;
    current.blocked += item.status === "blocked" ? 1 : 0;
    current.overdue += item.due_date && new Date(item.due_date) < new Date() && !["done", "cancelled"].includes(item.status) ? 1 : 0;
    map.set(item.module, current);
    return map;
  }, new Map<WorkItem["module"], { open: number; blocked: number; overdue: number }>()).entries());
  return (
    <section className="rounded-2xl bg-card p-4 ring-1 ring-border/80">
      <div className="flex items-center gap-2"><UsersRound size={17} className="text-sage" /><h2 className="text-base font-semibold text-ink">Team workload</h2></div>
      {groups.length ? <div className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-5">{groups.map(([module, summary]) => <div key={module} className="rounded-xl bg-surface/60 p-3 ring-1 ring-border/60"><p className="text-sm font-semibold text-ink">{formatHumanLabel(module)}</p><p className="mt-1 text-xs text-muted">{summary.open} open · {summary.blocked} blocked · {summary.overdue} overdue</p></div>)}</div> : <p className="mt-2 text-sm text-muted">No team work is currently recorded.</p>}
    </section>
  );
}

export function ExternalWorkerLedger({ rows, emptyText = "No current work assigned" }: { rows: Array<{ id: string; title: string; detail: string; href?: string }>; emptyText?: string }) {
  if (!rows.length) return <div className="rounded-2xl bg-card p-8 text-center text-sm text-muted ring-1 ring-border/80">{emptyText}</div>;
  return <div className="grid gap-3">{rows.map((row) => <div key={row.id} className="flex items-center justify-between gap-3 rounded-2xl bg-card p-4 ring-1 ring-border/80"><div><p className="text-sm font-semibold text-ink">{row.title}</p><p className="mt-1 text-sm text-muted">{row.detail}</p></div>{row.href && <Link href={row.href} className="text-sm font-semibold text-sageDark">Open</Link>}</div>)}</div>;
}

export function WorkSummaryStrip({ items }: { items: Array<{ label: string; value: number; tone?: "normal" | "warning" | "urgent" }> }) {
  return <section className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">{items.map((item) => <div key={item.label} className={`rounded-xl p-3 ring-1 ${item.tone === "urgent" ? "bg-urgentSoft text-urgent ring-urgent/20" : item.tone === "warning" ? "bg-brassSoft text-brass ring-brass/20" : "bg-card text-ink ring-border/80"}`}><p className="text-2xl font-semibold">{item.value}</p><p className="mt-0.5 text-xs font-medium">{item.label}</p></div>)}</section>;
}

export function WorkFilterBar({ query, onQuery, module, onModule }: { query: string; onQuery: (value: string) => void; module: string; onModule: (value: string) => void }) {
  return <div className="grid gap-2 rounded-2xl bg-card p-3 ring-1 ring-border/80 sm:grid-cols-[1fr_180px]"><label className="relative"><Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" /><input value={query} onChange={(event) => onQuery(event.target.value)} placeholder="Search assigned work" className="min-h-10 w-full rounded-xl bg-surface pl-9 pr-3 text-sm outline-none ring-1 ring-border/70" /></label><select value={module} onChange={(event) => onModule(event.target.value)} className="min-h-10 rounded-xl bg-surface px-3 text-sm font-medium text-ink outline-none ring-1 ring-border/70"><option value="all">All work</option><option value="purchase">Purchase</option><option value="production">Production</option><option value="inventory">Inventory</option><option value="sales">Sales</option><option value="visual_fingerprint">Catalogue</option></select></div>;
}

export function AttentionNotice({ children }: { children: React.ReactNode }) {
  return <div className="flex gap-2 rounded-xl bg-brassSoft p-3 text-sm text-brass ring-1 ring-brass/20"><AlertCircle size={16} className="mt-0.5 shrink-0" />{children}</div>;
}


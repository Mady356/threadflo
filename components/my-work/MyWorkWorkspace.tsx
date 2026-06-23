"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ArrowRight, CalendarClock, ClipboardList, Search } from "lucide-react";
import { canAccessModule, isAppRole } from "@/lib/auth-access";
import type { AppModule, AppRole } from "@/lib/auth-types";
import { useAuth } from "@/lib/auth";
import { formatHumanLabel } from "@/lib/os-format";
import { useOSStore } from "@/lib/os-store";
import { usePhase } from "@/lib/phase-context";
import {
  filterWorkItemsByView,
  getMyWorkItems,
  getWorkItemPrimaryAction,
  mapPersonaRoleToAppRole,
  type WorkItem,
  type WorkItemFilters,
  type WorkItemView,
  type WorkModule,
} from "@/lib/work-items";

const VIEW_TABS: Array<{ value: WorkItemView; label: string }> = [
  { value: "open", label: "Open" },
  { value: "today", label: "Today" },
  { value: "overdue", label: "Overdue" },
  { value: "done", label: "Done" },
];

const MODULE_OPTIONS: Array<{ value: WorkModule | "all"; label: string }> = [
  { value: "all", label: "All modules" },
  { value: "purchase", label: "Purchase" },
  { value: "production", label: "Production" },
  { value: "inventory", label: "Inventory" },
  { value: "sales", label: "Sales" },
  { value: "visual_fingerprint", label: "Visual Fingerprint" },
];

const QUICK_ACTIONS: Array<{ module: AppModule; label: string; href: string }> = [
  { module: "purchase", label: "Go to Purchase", href: "/purchase" },
  { module: "production", label: "Go to Production", href: "/production" },
  { module: "inventory", label: "Go to Inventory", href: "/inventory" },
  { module: "sales", label: "Go to Sales", href: "/sales" },
];

function moduleBadgeClass(module: WorkModule) {
  if (module === "purchase") return "bg-brassSoft text-brass";
  if (module === "production") return "bg-sageSoft text-sageDark";
  if (module === "inventory") return "bg-paper text-ink/70 ring-1 ring-border/70";
  if (module === "visual_fingerprint") return "bg-surface text-ink/70 ring-1 ring-border/70";
  return "bg-sageSoft/70 text-sageDark";
}

function priorityBadgeClass(priority: WorkItem["priority"]) {
  if (priority === "urgent") return "bg-urgentSoft text-urgent";
  if (priority === "high") return "bg-brassSoft text-brass";
  return "bg-surface text-muted ring-1 ring-border/70";
}

function formatDueDate(value?: string | null) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

function WorkTaskCard({
  item,
  productLabel,
  customerLabel,
}: {
  item: WorkItem;
  productLabel?: string | null;
  customerLabel?: string | null;
}) {
  const action = getWorkItemPrimaryAction(item, { productTitle: productLabel, customerName: customerLabel });
  const due = formatDueDate(item.due_date);

  return (
    <article className="rounded-2xl bg-card p-4 ring-1 ring-border/80">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${moduleBadgeClass(item.module)}`}>
              {item.module === "visual_fingerprint" ? "Visual Fingerprint" : formatHumanLabel(item.module)}
            </span>
            <span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${priorityBadgeClass(item.priority)}`}>
              {formatHumanLabel(item.priority)}
            </span>
            <span className="rounded-full bg-surface px-2.5 py-1 text-[11px] font-semibold text-muted ring-1 ring-border/70">
              {formatHumanLabel(item.status)}
            </span>
          </div>
          <h2 className="mt-3 text-base font-semibold text-ink">{item.title}</h2>
          <p className="mt-1 text-sm font-medium text-muted">{item.description}</p>
          <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs font-medium text-ink/60">
            {productLabel && <span>Product: {productLabel}</span>}
            {customerLabel && <span>Customer: {customerLabel}</span>}
            {due && (
              <span className="inline-flex items-center gap-1">
                <CalendarClock size={13} />
                Due {due}
              </span>
            )}
          </div>
        </div>
        <Link
          href={action.href}
          className="inline-flex min-h-10 shrink-0 items-center gap-2 rounded-xl bg-sage px-4 text-sm font-semibold text-white transition hover:bg-sageDark"
        >
          {action.label}
          <ArrowRight size={15} />
        </Link>
      </div>
    </article>
  );
}

export function MyWorkWorkspace() {
  const auth = useAuth();
  const store = useOSStore();
  const { isInternalMode } = usePhase();
  const [filters, setFilters] = useState<WorkItemFilters>({ view: "open", module: "all", priority: "all", query: "" });

  const currentUser = useMemo(() => {
    const personaRole = mapPersonaRoleToAppRole(store.activeUser.role);
    if (auth.user && auth.status === "authenticated") {
      return {
        id: auth.user.id,
        role: auth.user.role || personaRole,
        businessId: auth.user.businessId || store.businessGroup.id,
        externalPartyId: store.activeUser.external_party_id || null,
      };
    }
    return {
      id: store.activeUser.id,
      role: personaRole,
      businessId: store.businessGroup.id,
      externalPartyId: store.activeUser.external_party_id || null,
    };
  }, [auth.status, auth.user, store.activeUser.external_party_id, store.activeUser.id, store.activeUser.role, store.businessGroup.id]);

  const appRole: AppRole | null = isAppRole(String(currentUser.role))
    ? currentUser.role as AppRole
    : isAppRole(String(mapPersonaRoleToAppRole(store.activeUser.role)))
      ? mapPersonaRoleToAppRole(store.activeUser.role) as AppRole
      : null;

  const items = useMemo(() => getMyWorkItems({
    currentUser,
    workItems: store.workItems,
    includeSeedData: isInternalMode,
    products: store.products,
    purchases: store.purchases,
    jobs: store.jobs,
    jobIssueSlips: store.jobIssueSlips,
    customerCarts: store.customerCarts,
    customerCartItems: store.customerCartItems,
    customerPassports: store.customerPassports,
    parties: store.parties,
    media: store.media,
    productVersions: store.productVersions,
    discountRequests: store.discountRequests,
    alterationRequests: store.alterationRequests,
  }), [
    currentUser,
    isInternalMode,
    store.alterationRequests,
    store.customerCartItems,
    store.customerCarts,
    store.customerPassports,
    store.discountRequests,
    store.jobIssueSlips,
    store.jobs,
    store.media,
    store.parties,
    store.productVersions,
    store.products,
    store.purchases,
    store.workItems,
  ]);

  const visibleItems = useMemo(() => filterWorkItemsByView(items, filters), [filters, items]);

  const quickActions = QUICK_ACTIONS.filter((action) => !appRole || canAccessModule(appRole, action.module));

  return (
    <div className="grid gap-5">
      <header className="grid gap-1">
        <div className="flex items-center gap-2 text-sageDark">
          <ClipboardList size={18} />
          <p className="text-xs font-semibold uppercase tracking-[0.14em]">Personal queue</p>
        </div>
        <h1 className="font-display text-3xl text-ink">My Work</h1>
        <p className="text-sm font-medium text-muted">Work assigned to you across Satvaseekr</p>
      </header>

      <div className="grid gap-3 rounded-2xl bg-card p-4 ring-1 ring-border/80">
        <label className="grid gap-1">
          <span className="sr-only">Search work</span>
          <span className="relative block">
            <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input
              value={filters.query || ""}
              onChange={(event) => setFilters((current) => ({ ...current, query: event.target.value }))}
              placeholder="Search tasks"
              className="min-h-11 w-full rounded-xl bg-surface pl-10 pr-3 text-sm outline-none ring-1 ring-border/70 focus:ring-sage/50"
            />
          </span>
        </label>

        <div className="flex flex-wrap gap-2">
          {VIEW_TABS.map((tab) => (
            <button
              key={tab.value}
              type="button"
              onClick={() => setFilters((current) => ({ ...current, view: tab.value }))}
              className={`rounded-full px-3 py-1.5 text-sm font-semibold transition ${filters.view === tab.value ? "bg-sage text-white" : "bg-surface text-ink/70 ring-1 ring-border/70"}`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="grid gap-2 sm:grid-cols-2">
          <label className="grid gap-1 text-xs font-semibold text-muted">
            Module
            <select
              value={filters.module || "all"}
              onChange={(event) => setFilters((current) => ({ ...current, module: event.target.value as WorkModule | "all" }))}
              className="min-h-10 rounded-xl bg-surface px-3 text-sm font-medium text-ink outline-none ring-1 ring-border/70"
            >
              {MODULE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </label>
          <label className="grid gap-1 text-xs font-semibold text-muted">
            Priority
            <select
              value={filters.priority || "all"}
              onChange={(event) => setFilters((current) => ({ ...current, priority: event.target.value as WorkItem["priority"] | "all" }))}
              className="min-h-10 rounded-xl bg-surface px-3 text-sm font-medium text-ink outline-none ring-1 ring-border/70"
            >
              <option value="all">All priorities</option>
              <option value="urgent">Urgent</option>
              <option value="high">High</option>
              <option value="normal">Normal</option>
              <option value="low">Low</option>
            </select>
          </label>
        </div>
      </div>

      {visibleItems.length > 0 ? (
        <section className="grid gap-3">
          {visibleItems.map((item) => {
            const product = item.linked_product_passport_id
              ? store.products.find((entry) => entry.id === item.linked_product_passport_id)
              : null;
            const customer = item.linked_customer_passport_id
              ? store.customerPassports.find((entry) => entry.id === item.linked_customer_passport_id)
              : null;
            return (
              <WorkTaskCard
                key={item.id}
                item={item}
                productLabel={product?.business_product_code || product?.title || null}
                customerLabel={customer?.display_name || null}
              />
            );
          })}
        </section>
      ) : (
        <section className="rounded-2xl bg-card px-6 py-10 text-center ring-1 ring-border/80">
          <h2 className="text-xl font-semibold text-ink">No work assigned yet</h2>
          <p className="mx-auto mt-2 max-w-xl text-sm font-medium text-muted">
            Your purchase, production, inventory, sales, and catalogue tasks will appear here when they are assigned to you.
          </p>
          {quickActions.length > 0 && (
            <div className="mt-6 flex flex-wrap justify-center gap-2">
              {quickActions.map((action) => (
                <Link
                  key={action.href}
                  href={action.href}
                  className="inline-flex min-h-10 items-center rounded-xl bg-sageSoft px-4 text-sm font-semibold text-sageDark ring-1 ring-border/70 transition hover:bg-sage hover:text-white"
                >
                  {action.label}
                </Link>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}

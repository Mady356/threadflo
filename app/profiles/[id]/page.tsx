"use client";

import { use, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ChevronRight, FileText, Package, UserRound } from "lucide-react";
import { formatHumanLabel } from "@/lib/os-format";
import { getProfileOperationalContext, type ProfileOperationalContext } from "@/lib/person-passport";
import { useOSStore } from "@/lib/os-store";

type TabKey = "current_work" | "assigned_products" | "documents_payments" | "history" | "details";

const defaultTabs: { key: TabKey; label: string }[] = [
  { key: "current_work", label: "Current Work" },
  { key: "assigned_products", label: "Assigned Products" },
  { key: "documents_payments", label: "Documents & Payments" },
  { key: "history", label: "History" },
  { key: "details", label: "Profile Details" },
];

function tabLabels(context: ProfileOperationalContext) {
  if (context.kind === "supplier") {
    return [
      { key: "current_work", label: "Current Activity" },
      { key: "assigned_products", label: "Linked Products" },
      { key: "documents_payments", label: "Invoices & Payments" },
      { key: "history", label: "History" },
      { key: "details", label: "Supplier Details" },
    ] as { key: TabKey; label: string }[];
  }
  if (context.kind === "sales" || context.kind === "customer") {
    return [
      { key: "current_work", label: "Current Work" },
      { key: "assigned_products", label: "Customers & Carts" },
      { key: "history", label: "Sales History" },
      { key: "documents_payments", label: "Documents" },
      { key: "details", label: "Profile Details" },
    ] as { key: TabKey; label: string }[];
  }
  return defaultTabs;
}

function contextData(s: ReturnType<typeof useOSStore>) {
  return {
    businessGroup: s.businessGroup,
    companyEntities: s.companyEntities,
    users: s.users,
    parties: s.parties,
    products: s.products,
    productVersions: s.productVersions,
    purchases: s.purchases,
    purchaseLines: s.purchaseLines,
    purchaseReturns: s.purchaseReturns,
    jobs: s.jobs,
    jobIssueSlips: s.jobIssueSlips,
    jobIssueLineItems: s.jobIssueLineItems,
    jobReceives: s.jobReceives,
    jobReceiveLines: s.jobReceiveLines,
    jobReceiveRecords: s.jobReceiveRecords,
    movements: s.movements,
    saleEntries: s.saleEntries,
    saleLines: s.saleLines,
    salesReturns: s.salesReturns,
    interactions: s.interactions,
    customerPassports: s.customerPassports,
    customerCarts: s.customerCarts,
    customerCartItems: s.customerCartItems,
    discountRequests: s.discountRequests,
    accounting: s.accounting,
    boards: s.boards,
    boardMessages: s.boardMessages,
    qcRecords: s.qcRecords,
    personProfiles: s.personProfiles,
    personDocuments: s.personDocuments,
    personCapabilities: s.personCapabilities,
    personAssignments: s.personAssignments,
    personPerformanceSnapshots: s.personPerformanceSnapshots,
    activity: s.activity,
  };
}

function EmptyState({ children }: { children: string }) {
  return (
    <div className="rounded-2xl bg-card p-8 text-center text-sm text-muted shadow-[0_1px_3px_rgba(33,30,25,0.05)] ring-1 ring-border/70">
      {children}
    </div>
  );
}

function StatusPill({ value }: { value: string }) {
  const lower = value.toLowerCase();
  const style = lower.includes("overdue") || lower.includes("rejected") || lower.includes("blocked")
    ? "bg-urgentSoft text-urgent"
    : lower.includes("review") || lower.includes("pending") || lower.includes("requested")
      ? "bg-brassSoft text-brass"
      : lower.includes("active") || lower.includes("verified") || lower.includes("completed") || lower.includes("received")
        ? "bg-sageSoft text-sageDark"
        : "bg-surface text-muted";
  return <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${style}`}>{value}</span>;
}

function Money({ amount }: { amount?: number | null }) {
  if (amount == null) return null;
  return <span className="text-sm font-semibold text-ink">Rs {Math.round(amount).toLocaleString("en-IN")}</span>;
}

export default function PersonPassportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const s = useOSStore();
  const viewerPersonId = s.personForUser(s.activeUser.id)?.id || null;
  const context = useMemo(() => getProfileOperationalContext({
    data: contextData(s),
    personProfileId: id,
    viewerRole: s.activeUser.role,
    viewerPersonId,
  }), [id, s, viewerPersonId]);
  const [activeTab, setActiveTab] = useState<TabKey>("current_work");

  if (!context) {
    return <p className="rounded-2xl bg-card p-4 font-semibold text-ink ring-1 ring-border">Person not found.</p>;
  }

  const tabs = tabLabels(context);

  return (
    <div className="space-y-5">
      <Link href="/profiles" className="inline-flex items-center gap-2 text-sm font-semibold text-muted transition hover:text-ink">
        <ArrowLeft size={16} /> Profiles
      </Link>

      <section className="rounded-2xl bg-card p-4 shadow-[0_1px_3px_rgba(33,30,25,0.05)] ring-1 ring-border/70">
        <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
          <div className="flex gap-3">
            {context.person.photo_url ? (
              <img src={context.person.photo_url} alt="" className="h-16 w-16 rounded-2xl object-cover ring-1 ring-border" />
            ) : (
              <div className="grid h-16 w-16 place-items-center rounded-2xl bg-sageSoft text-xl font-semibold text-sageDark ring-1 ring-border">
                {context.person.name.slice(0, 1)}
              </div>
            )}
            <div>
              <h1 className="text-2xl font-bold text-ink">{context.person.name}</h1>
              <p className="mt-1 text-sm text-muted">{context.roleLabel} · {context.profileCode}</p>
              <p className="mt-1 text-sm text-muted">{context.contactLabel} · {context.locationLabel}</p>
            </div>
          </div>
          <div className="max-w-md rounded-xl bg-surface/60 px-3 py-2 ring-1 ring-border/70">
            <p className="text-xs font-semibold uppercase tracking-[0.08em] text-muted">Current responsibility</p>
            <p className="mt-1 text-sm font-medium text-ink">{context.primaryResponsibility}</p>
          </div>
        </div>
      </section>

      <div className="flex gap-2 overflow-x-auto rounded-2xl bg-card p-1 shadow-[0_1px_3px_rgba(33,30,25,0.05)] ring-1 ring-border/70">
        {tabs.map((tab) => (
          <button
            key={tab.key}
            onClick={() => setActiveTab(tab.key)}
            className={(activeTab === tab.key ? "bg-sage text-white" : "text-muted hover:bg-sageSoft hover:text-sageDark") + " whitespace-nowrap rounded-xl px-3 py-2 text-sm font-semibold transition"}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {activeTab === "current_work" && (
        <section className="space-y-3">
          {context.ownerAttention.length > 0 && (
            <div className="rounded-2xl bg-brassSoft p-4 ring-1 ring-brass/20">
              <p className="text-sm font-bold text-brass">Owner attention</p>
              <div className="mt-3 space-y-2">
                {context.ownerAttention.map((item) => (
                  <div key={item.id} className="flex items-center justify-between gap-3 rounded-xl bg-card/70 px-3 py-2 ring-1 ring-border/50">
                    <div>
                      <p className="text-sm font-semibold text-ink">{item.label}</p>
                      <p className="text-xs text-muted">{item.detail}</p>
                    </div>
                    {item.href && <Link href={item.href} className="text-xs font-semibold text-sageDark hover:underline">Open</Link>}
                  </div>
                ))}
              </div>
            </div>
          )}
          {context.currentWork.length === 0 ? <EmptyState>No current work assigned.</EmptyState> : context.currentWork.map((item) => {
            const row = (
              <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-base font-semibold text-ink">{item.title}</h2>
                    <StatusPill value={item.status} />
                  </div>
                  <p className="mt-1 text-sm text-muted">{item.detail}</p>
                  <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
                    {item.recordLabel && <span>{item.recordLabel}</span>}
                    {item.dueDate && <span>Due {item.dueDate}</span>}
                    {item.attention && <span className="font-semibold text-brass">{item.attention}</span>}
                  </div>
                </div>
                {item.href && <ChevronRight size={18} className="text-muted" />}
              </div>
            );
            const className = "block rounded-2xl bg-card p-4 shadow-[0_1px_3px_rgba(33,30,25,0.05)] ring-1 ring-border/70 transition hover:bg-surface/30";
            return item.href
              ? <Link key={item.id} href={item.href} className={className}>{row}</Link>
              : <div key={item.id} className={className}>{row}</div>;
          })}
        </section>
      )}

      {activeTab === "assigned_products" && (
        <section className="space-y-3">
          {context.assignedProducts.length === 0 ? <EmptyState>No Product Passports are linked to this profile yet.</EmptyState> : context.assignedProducts.map((product) => (
            <Link key={product.id} href={product.href} className="flex items-center justify-between gap-3 rounded-2xl bg-card p-4 shadow-[0_1px_3px_rgba(33,30,25,0.05)] ring-1 ring-border/70 transition hover:bg-surface/30">
              <div className="flex min-w-0 items-center gap-3">
                <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-sageSoft text-sageDark ring-1 ring-border">
                  <Package size={18} />
                </div>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-ink">{product.name}</p>
                  <p className="text-xs text-muted">{product.code} · {product.stage} · {product.relationship}</p>
                </div>
              </div>
              <StatusPill value={product.status} />
            </Link>
          ))}
        </section>
      )}

      {activeTab === "documents_payments" && (
        <section className="space-y-3">
          {context.documentsAndPayments.length === 0 ? <EmptyState>No documents or payment records are linked yet.</EmptyState> : context.documentsAndPayments.map((item) => (
            <div key={item.id} className="flex items-center justify-between gap-3 rounded-2xl bg-card p-4 shadow-[0_1px_3px_rgba(33,30,25,0.05)] ring-1 ring-border/70">
              <div className="flex min-w-0 items-center gap-3">
                <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-surface text-muted ring-1 ring-border">
                  <FileText size={18} />
                </div>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-ink">{item.label}</p>
                  <p className="text-xs text-muted">{item.detail}</p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <Money amount={item.amount} />
                <StatusPill value={item.status} />
              </div>
            </div>
          ))}
        </section>
      )}

      {activeTab === "history" && (
        <section className="space-y-3">
          {context.historyEvents.length === 0 ? <EmptyState>No history has been recorded for this profile yet.</EmptyState> : context.historyEvents.map((event) => {
            const content = (
              <div className="flex items-start justify-between gap-3 rounded-2xl bg-card p-4 shadow-[0_1px_3px_rgba(33,30,25,0.05)] ring-1 ring-border/70">
                <div>
                  <p className="text-sm font-semibold text-ink">{event.label}</p>
                  <p className="mt-1 text-sm text-muted">{event.detail}</p>
                  <p className="mt-2 text-xs text-muted">{event.createdAt.slice(0, 10)}</p>
                </div>
                {event.href && <ChevronRight size={18} className="text-muted" />}
              </div>
            );
            return event.href ? <Link key={event.id} href={event.href}>{content}</Link> : <div key={event.id}>{content}</div>;
          })}
        </section>
      )}

      {activeTab === "details" && (
        <section className="grid gap-3 lg:grid-cols-[1fr_1fr]">
          <div className="rounded-2xl bg-card p-4 shadow-[0_1px_3px_rgba(33,30,25,0.05)] ring-1 ring-border/70">
            <div className="flex items-center gap-2 text-sm font-bold text-ink"><UserRound size={17} /> Identity</div>
            <dl className="mt-4 space-y-3 text-sm">
              <div className="flex justify-between gap-3"><dt className="text-muted">Name</dt><dd className="font-medium text-ink">{context.person.name}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-muted">Role</dt><dd className="font-medium text-ink">{context.roleLabel}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-muted">Phone</dt><dd className="font-medium text-ink">{context.contactLabel}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-muted">Location</dt><dd className="font-medium text-ink">{context.locationLabel}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-muted">Status</dt><dd><StatusPill value={formatHumanLabel(context.person.status)} /></dd></div>
            </dl>
          </div>
          <div className="rounded-2xl bg-card p-4 shadow-[0_1px_3px_rgba(33,30,25,0.05)] ring-1 ring-border/70">
            <p className="text-sm font-bold text-ink">Capabilities and notes</p>
            {context.capabilities.length ? (
              <div className="mt-3 flex flex-wrap gap-2">
                {context.capabilities.map((capability) => (
                  <span key={capability.id} className="rounded-full bg-sageSoft px-3 py-1.5 text-xs font-semibold text-sageDark ring-1 ring-border/50">
                    {capability.capability_name}
                  </span>
                ))}
              </div>
            ) : (
              <p className="mt-3 text-sm text-muted">No capabilities recorded.</p>
            )}
            {context.person.payment_terms && <p className="mt-4 rounded-xl bg-surface px-3 py-2 text-sm text-muted ring-1 ring-border/60">{context.person.payment_terms}</p>}
            {context.person.notes && <p className="mt-3 text-sm text-muted">{context.person.notes}</p>}
          </div>
        </section>
      )}
    </div>
  );
}

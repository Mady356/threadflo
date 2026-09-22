"use client";

import Link from "next/link";
import { EmptyAnalytics, MetricTile, OwnerFreshness, OwnerSection, ShareBars, moneyOrDash } from "@/components/owner/ui";
import { formatOwnerInr } from "@/lib/owner/format";
import { useOwnerAnalytics } from "@/lib/owner/use-owner-analytics";

export function OwnerSalesPage() {
  const { sales, insights, generatedAt, demoOverlay } = useOwnerAnalytics(90);
  const salesInsights = insights.filter((i) => i.domain === "sales");

  return (
    <div className="grid gap-8">
      <header className="grid gap-1">
        <h1 className="font-display text-3xl text-ink">Sales</h1>
        <OwnerFreshness iso={generatedAt} demo={demoOverlay} />
      </header>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <MetricTile label="Sales today" value={moneyOrDash(sales.todayTotal)} />
        <MetricTile label="Sales this month" value={moneyOrDash(sales.monthTotal)} />
        <MetricTile label="Average transaction" value={sales.averageTicket ? formatOwnerInr(sales.averageTicket, { compact: false }) : "—"} />
        <MetricTile label="Items sold" value={String(sales.itemsSold || "—")} />
      </div>

      <OwnerSection title="Top categories">
        {sales.byCategory.length ? (
          <div className="max-w-lg rounded-2xl bg-white p-4 ring-1 ring-border/50">
            <ShareBars rows={sales.byCategory} />
          </div>
        ) : (
          <EmptyAnalytics title="No sales categories yet" body="Record confirmed sales to see category performance." />
        )}
      </OwnerSection>

      <OwnerSection title="Fastest-moving products">
        {sales.topProducts.length ? (
          <div className="grid gap-2">
            {sales.topProducts.map((row) => (
              <div key={row.productId} className="flex items-center justify-between rounded-xl bg-white px-4 py-3 text-sm ring-1 ring-border/50">
                <span className="font-semibold text-ink">{row.title}</span>
                <span className="text-muted">{row.quantity} pcs · {formatOwnerInr(row.value)}</span>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted">No product velocity yet from sale lines.</p>
        )}
      </OwnerSection>

      <OwnerSection title="Key insights">
        {salesInsights.length ? (
          <div className="grid gap-2">
            {salesInsights.map((insight) => (
              <Link key={insight.id} href={insight.href || `/owner/insights/${insight.id}`} className="rounded-2xl bg-white px-4 py-3 text-sm font-medium ring-1 ring-border/50">
                {insight.title} →
              </Link>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted">Sales insights appear when there is enough recorded movement to compare.</p>
        )}
      </OwnerSection>
    </div>
  );
}

export function OwnerProductionPage() {
  const { production, insights, generatedAt, demoOverlay } = useOwnerAnalytics(90);
  const prodInsights = insights.filter((i) => i.domain === "production");

  return (
    <div className="grid gap-8">
      <header className="grid gap-1">
        <h1 className="font-display text-3xl text-ink">Production</h1>
        <OwnerFreshness iso={generatedAt} demo={demoOverlay} />
      </header>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <MetricTile label="Open jobs" value={String(production.openJobs)} />
        <MetricTile label="Overdue" value={String(production.overdueJobs)} />
        <MetricTile label="Items outside store" value={String(production.itemsOutside)} />
        <MetricTile label="Due this week" value={String(production.dueThisWeek)} />
      </div>

      <OwnerSection title="By external party">
        {production.byParty.length ? (
          <div className="max-w-lg rounded-2xl bg-white p-4 ring-1 ring-border/50">
            <ShareBars rows={production.byParty} />
          </div>
        ) : (
          <EmptyAnalytics title="No open external work" body="Issue slips and open jobs will appear here." />
        )}
      </OwnerSection>

      <OwnerSection title="Key insights">
        {prodInsights.length ? (
          prodInsights.map((insight) => (
            <p key={insight.id} className="rounded-2xl bg-white px-4 py-3 text-sm ring-1 ring-border/50">{insight.title}</p>
          ))
        ) : (
          <p className="text-sm text-muted">No overdue production concentration right now.</p>
        )}
      </OwnerSection>

      <Link href="/production" className="inline-flex min-h-11 w-fit items-center rounded-xl bg-sage px-5 text-sm font-semibold text-white">
        View jobs in Worker workspace
      </Link>
    </div>
  );
}

export function OwnerCustomersPage() {
  const { customers, generatedAt, demoOverlay } = useOwnerAnalytics(90);
  return (
    <div className="grid gap-8">
      <header className="grid gap-1">
        <h1 className="font-display text-3xl text-ink">Customers</h1>
        <OwnerFreshness iso={generatedAt} demo={demoOverlay} />
      </header>
      <div className="grid gap-3 sm:grid-cols-3">
        <MetricTile label="Total customers" value={String(customers.totalCustomers)} />
        <MetricTile label="Recent (90 days)" value={String(customers.recentCustomers)} />
        <MetricTile label="With purchase value" value={String(customers.topByValue.length)} />
      </div>
      <OwnerSection title="Top customers by purchase value">
        {customers.topByValue.length ? (
          <div className="grid gap-2">
            {customers.topByValue.map((row) => (
              <div key={row.id} className="flex justify-between rounded-xl bg-white px-4 py-3 text-sm ring-1 ring-border/50">
                <span className="font-semibold">{row.name}</span>
                <span className="text-muted">{formatOwnerInr(row.value, { compact: false })}</span>
              </div>
            ))}
          </div>
        ) : (
          <EmptyAnalytics title="No customer purchase history yet" body="Customer intent and preference insights will appear once Satvaseekr captures that data." />
        )}
      </OwnerSection>
      <Link href="/customers" className="text-sm font-semibold text-sageDark">Open operational customer records →</Link>
    </div>
  );
}

export function OwnerSuppliersPage() {
  const { suppliers, generatedAt, demoOverlay } = useOwnerAnalytics(90);
  return (
    <div className="grid gap-8">
      <header className="grid gap-1">
        <h1 className="font-display text-3xl text-ink">Suppliers</h1>
        <OwnerFreshness iso={generatedAt} demo={demoOverlay} />
      </header>
      <MetricTile label="Total suppliers" value={String(suppliers.totalSuppliers)} />
      <OwnerSection title="Purchase value by supplier">
        {suppliers.purchaseValueBySupplier.length ? (
          <div className="max-w-lg rounded-2xl bg-white p-4 ring-1 ring-border/50">
            <ShareBars rows={suppliers.purchaseValueBySupplier} />
          </div>
        ) : (
          <EmptyAnalytics title="No supplier purchases yet" body="Purchase concentration appears from recorded purchase entries." />
        )}
      </OwnerSection>
      <OwnerSection title="Ageing inventory by supplier">
        {suppliers.ageingBySupplier.length ? (
          <div className="max-w-lg rounded-2xl bg-white p-4 ring-1 ring-border/50">
            <ShareBars rows={suppliers.ageingBySupplier} />
          </div>
        ) : (
          <p className="text-sm text-muted">No ageing inventory linked to suppliers yet.</p>
        )}
      </OwnerSection>
      <Link href="/profiles/suppliers" className="text-sm font-semibold text-sageDark">Open supplier records →</Link>
    </div>
  );
}

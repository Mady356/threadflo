"use client";
import { OwnerFreshness, OwnerInsightRow, OwnerMetricRow, OwnerPage, OwnerSection, OwnerRecordList, OwnerRecordRow } from "@/components/owner/ui";
import { formatOwnerInr, formatOwnerPct } from "@/lib/owner/format";
import { useOwnerAnalytics } from "@/lib/owner/use-owner-analytics";
import { useOwnerPanel } from "@/lib/owner/panel-context";
import { isPurchaseSupplier } from "@/lib/owner/analytics";

export function OwnerOverviewPage() {
  const { insights, businessToday, customers, generatedAt, demoOverlay, snapshotComplete, input } = useOwnerAnalytics(90);
  const { openProduct, openSupplier, openCustomer } = useOwnerPanel();
  const activities = [
    ...input.purchases.filter(p => p.status === "confirmed").map(p => {
      const party = input.parties.find(s => s.id === p.supplier_id && isPurchaseSupplier(s));
      return { id: `purchase-${p.id}`, title: `Purchase · ${party?.name || "Unlinked supplier"}`, date: p.created_at, detail: formatOwnerInr(p.total), onClick: party ? () => openSupplier(party.id) : undefined };
    }),
    ...input.saleEntries.filter(s => s.status === "confirmed").map(s => {
      const id = s.customer_passport_id || s.customer_id;
      const name = input.customerPassports.find(c => c.id === id || c.customer_id === id)?.display_name || input.parties.find(p => p.id === id)?.name || s.customer_name || "Customer";
      return { id: `sale-${s.id}`, title: `Sale · ${name}`, date: s.sale_date, detail: formatOwnerInr(s.total), onClick: id ? () => openCustomer(id) : undefined };
    }),
    ...input.movements.map(m => ({ id: `movement-${m.id}`, title: `${m.movement_type.replaceAll("_", " ")} · ${input.products.find(p => p.id === m.product_id)?.title || "Product"}`, date: m.created_at, detail: `${m.quantity} ${m.unit || "pcs"}`, onClick: () => openProduct(m.product_id) })),
  ].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 6);
  return <OwnerPage title="Overview" meta={<OwnerFreshness iso={generatedAt} demo={demoOverlay} />}>
    {snapshotComplete ? null : <p className="text-sm text-muted">These figures stop at the loaded records. The business has more than this snapshot includes.</p>}
    <OwnerSection title="Needs attention">
      {insights.length ? <div className="owner-pair">{insights.slice(0, 3).map(insight => <OwnerInsightRow key={insight.id} title={insight.title} summary={insight.summary} href={insight.href} cta={insight.domain === "production" ? "Review production →" : "Understand why →"} />)}</div> : <p className="text-sm text-muted">Nothing urgent from current records.</p>}
    </OwnerSection>
    <OwnerSection title="Today"><OwnerMetricRow items={[
      { label: "Sales today", value: businessToday.salesTotal ? formatOwnerInr(businessToday.salesTotal) : "—" },
      { label: "Inventory", value: formatOwnerInr(businessToday.inventoryValue), hint: `${formatOwnerPct(businessToday.ageingSharePct)} ageing · 90+ days` },
      { label: "Open jobs", value: String(businessToday.openJobs), hint: `${businessToday.overdueJobs} overdue` },
      { label: "Customers", value: String(customers.totalCustomers), hint: "Total customer records" },
    ]} /></OwnerSection>
    <OwnerSection title="Recent activity">
      {activities.length ? <OwnerRecordList>{activities.map(activity => activity.onClick ? <OwnerRecordRow key={activity.id} title={activity.title} meta={new Date(activity.date).toLocaleDateString("en-IN")} detail={activity.detail} onClick={activity.onClick} /> : <div key={activity.id} className="p-4 text-sm">{activity.title}<span className="ml-4 text-muted">{activity.detail}</span></div>)}</OwnerRecordList> : <p className="text-sm text-muted">No recent transactions recorded.</p>}
    </OwnerSection>
  </OwnerPage>;
}

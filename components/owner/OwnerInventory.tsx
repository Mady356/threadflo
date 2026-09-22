"use client";

import Link from "next/link";
import {
  OwnerEmpty,
  OwnerEntityButton,
  OwnerFreshness,
  OwnerInsightRow,
  OwnerMetricRow,
  OwnerPage,
  OwnerReportLink,
  OwnerSection,
  OwnerShareBars,
  OwnerTable,
} from "@/components/owner/ui";
import { formatOwnerInr } from "@/lib/owner/format";
import { useOwnerAnalytics } from "@/lib/owner/use-owner-analytics";
import { useOwnerPanel } from "@/lib/owner/panel-context";
import { getReportsForDomain } from "@/lib/owner/reports";

export function OwnerInventoryPage() {
  const { inventory, ageing, insights, generatedAt, demoOverlay, input } = useOwnerAnalytics(90);
  const { openProduct, openSupplier } = useOwnerPanel();
  const keyInsights = insights.filter((i) => i.domain === "inventory").slice(0, 3);
  const supplierShares = ageing.bySupplier.filter((row) => {
    const party = input.parties.find((p) => p.id === row.id || p.name === row.name);
    return !party || party.party_type === "supplier";
  });
  const needsAttention = ageing.products.slice(0, 12);
  const reports = getReportsForDomain("inventory");

  if (inventory.totalValue <= 0) {
    return (
      <OwnerPage title="Inventory">
        <OwnerEmpty
          title="No inventory recorded yet"
          body="As purchases, transfers and sales are recorded, Satvaseekr will summarise stock health and ageing."
        />
      </OwnerPage>
    );
  }

  return (
    <OwnerPage
      title="Inventory"
      meta={`Total value ${formatOwnerInr(inventory.totalValue)} · ${inventory.productCount} products`}
      actions={<Link href="/owner/inventory/items?days=90" className="text-sm font-semibold text-sageDark">View ageing items →</Link>}
    >
      <p className="-mt-6"><OwnerFreshness iso={generatedAt} demo={demoOverlay} /></p>

      <OwnerMetricRow
        items={[
          { label: "Total value", value: formatOwnerInr(inventory.totalValue) },
          { label: "Slow moving", value: `${inventory.slowShare}%`, hint: "90+ days" },
          { label: "Ageing value", value: formatOwnerInr(ageing.totalValue), hint: `${ageing.productCount} products` },
          { label: "Products", value: String(inventory.productCount) },
        ]}
      />

      <div className="grid gap-10 lg:grid-cols-2">
        <OwnerSection
          title="Inventory state"
          action={<OwnerReportLink href="/owner/reports/inventory_ageing" label="View report" />}
        >
          <OwnerShareBars
            rows={[
              { id: "fast", name: "0–30 days", value: inventory.fastShare, percentage: inventory.fastShare },
              { id: "mod", name: "31–90 days", value: inventory.moderateShare, percentage: inventory.moderateShare },
              { id: "slow", name: "90+ days", value: inventory.slowShare, percentage: inventory.slowShare },
            ]}
          />
        </OwnerSection>
        <OwnerSection
          title="By category"
          action={<OwnerReportLink href="/owner/reports/inventory_by_category" label="View report" />}
        >
          <OwnerShareBars rows={inventory.byCategory} />
        </OwnerSection>
      </div>

      <OwnerSection
        title="By supplier"
        action={<OwnerReportLink href="/owner/reports/inventory_by_supplier" label="View report" />}
      >
        <OwnerShareBars rows={supplierShares} />
      </OwnerSection>

      {keyInsights.length ? (
        <OwnerSection title="Needs attention">
          {keyInsights.map((insight) => (
            <OwnerInsightRow
              key={insight.id}
              title={insight.title}
              summary={insight.summary}
              href={insight.href}
            />
          ))}
        </OwnerSection>
      ) : null}

      <OwnerSection title="Products needing attention">
        {needsAttention.length ? (
          <OwnerTable headers={["Product", "Category", "Issue", "Stock", "Value", "Supplier"]}>
            {needsAttention.map((row) => (
              <tr key={row.productId} className="border-b border-[#e8dfd0]/60 last:border-0">
                <td className="py-3 pr-4">
                  <OwnerEntityButton onClick={() => openProduct(row.productId)}>{row.title}</OwnerEntityButton>
                  <p className="text-xs text-muted">{row.code}</p>
                </td>
                <td className="py-3 pr-4 text-muted">{row.category}</td>
                <td className="py-3 pr-4 text-muted">{row.daysAged}+ days</td>
                <td className="py-3 pr-4">{row.quantity} {row.unit}</td>
                <td className="py-3 pr-4">{formatOwnerInr(row.value)}</td>
                <td className="py-3">
                  {row.supplierId ? (
                    <OwnerEntityButton onClick={() => openSupplier(row.supplierId!)}>{row.supplierName}</OwnerEntityButton>
                  ) : (
                    row.supplierName
                  )}
                </td>
              </tr>
            ))}
          </OwnerTable>
        ) : (
          <p className="text-sm text-muted">No ageing products in the current window.</p>
        )}
      </OwnerSection>

      <OwnerSection title="Reports">
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          {reports.map((report) => (
            <OwnerReportLink key={report.key} href={report.href} label={report.title} />
          ))}
        </div>
      </OwnerSection>
    </OwnerPage>
  );
}

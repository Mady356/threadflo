"use client";
import { OwnerEmpty, OwnerMetricRow, OwnerPage, OwnerReportLink, OwnerSection, OwnerShareBars, OwnerRecordList, OwnerRecordRow } from "@/components/owner/ui";
import { formatOwnerInr } from "@/lib/owner/format";
import { useOwnerAnalytics } from "@/lib/owner/use-owner-analytics";
import { useOwnerPanel } from "@/lib/owner/panel-context";
import { productImage } from "@/lib/owner/analytics";

export function OwnerInventoryPage() {
  const { inventory, ageing, input } = useOwnerAnalytics(90);
  const { openProduct, openSupplier } = useOwnerPanel();
  const suppliers = ageing.bySupplier.filter(r => input.parties.some(p => p.id === r.id));
  return <OwnerPage title="Inventory" meta={`${formatOwnerInr(inventory.totalValue)} total value · ${inventory.productCount} products`}>
    <OwnerMetricRow items={[
      { label: "Total value", value: formatOwnerInr(inventory.totalValue) },
      { label: "Slow moving", value: `${inventory.slowShare}%`, hint: "90+ days" },
      { label: "Ageing value", value: formatOwnerInr(ageing.totalValue), hint: `${ageing.productCount} products` },
      { label: "Products", value: String(inventory.productCount) },
    ]} />
    {inventory.productCount ? <>
      <div className="owner-pair">
        <OwnerSection title="Inventory ageing">
          <OwnerShareBars rows={[
            { id: "30", name: "Under 30 days", value: inventory.fastShare, percentage: inventory.fastShare },
            { id: "60", name: "30–89 days", value: inventory.moderateShare, percentage: inventory.moderateShare },
            { id: "90", name: "90+ days", value: inventory.slowShare, percentage: inventory.slowShare },
          ]} />
          <OwnerReportLink href="/owner/reports/inventory_ageing" label="Explore ageing" />
        </OwnerSection>
        <OwnerSection title="By category"><OwnerShareBars rows={inventory.byCategory} /><OwnerReportLink href="/owner/reports/inventory_by_category" label="Explore categories" /></OwnerSection>
      </div>
      {suppliers.length ? <OwnerSection title="Ageing by purchase supplier"><OwnerShareBars rows={suppliers} onSelect={openSupplier} amounts /></OwnerSection> : null}
      <OwnerSection title="Needs attention">
        {ageing.products.length ? <OwnerRecordList>{ageing.products.slice(0, 8).map(row => <div key={row.productId} className="border-b border-border/60 last:border-0">
          <OwnerRecordRow title={row.title} image={productImage(input, row.productId)} meta={`${row.category} · ${row.code}`} detail={`${row.daysAged} days · ${formatOwnerInr(row.value)}`} onClick={() => openProduct(row.productId)} />
          {row.supplierId ? <button type="button" onClick={() => openSupplier(row.supplierId!)} className="mb-3 ml-[72px] text-xs text-sageDark hover:text-sage">{row.supplierName} →</button> : null}
        </div>)}</OwnerRecordList> : <p className="text-sm text-muted">No stock has been idle for 90 days.</p>}
        {ageing.products.length ? <OwnerReportLink href="/owner/inventory/items?days=90" label="View all ageing stock" /> : null}
      </OwnerSection>
    </> : <OwnerEmpty title="No inventory recorded yet" body="Stock health and ageing appear as purchases and movements are recorded." />}
  </OwnerPage>;
}

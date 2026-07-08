"use client";

import { useMemo } from "react";
import { AnalyticsList, AnalyticsListItem, AnalyticsMetric } from "@/components/analytics/AnalyticsPanel";
import { useOSStore } from "@/lib/os-store";

/** Owner-facing purchase intelligence — records and exceptions, not data entry. */
export function PurchaseAnalytics() {
  const store = useOSStore();

  const metrics = useMemo(() => {
    const confirmed = store.purchases.filter((row) => row.status === "confirmed");
    const totalSpend = confirmed.reduce((sum, row) => sum + Number(row.total || 0), 0);
    const unmappedLines = store.purchaseLines.filter((row) => row.mapping_status === "unmapped" || row.mapping_status === "needs_review").length;
    const incompleteItems = store.itemMasters.filter((item) => !item.hsn_sac || !item.supplier_item_code).length;
    return {
      invoices: store.purchases.length,
      confirmed: confirmed.length,
      totalSpend,
      unmappedLines,
      incompleteItems,
    };
  }, [store.itemMasters, store.purchaseLines, store.purchases]);

  const recentInvoices = useMemo(() => [...store.purchases]
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
    .slice(0, 8), [store.purchases]);

  const supplierPerformance = useMemo(() => {
    const bySupplier = new Map<string, { name: string; count: number; total: number }>();
    store.purchases.forEach((purchase) => {
      const supplier = store.parties.find((party) => party.id === purchase.supplier_id);
      const key = purchase.supplier_id || "unknown";
      const row = bySupplier.get(key) || { name: supplier?.name || "Unknown supplier", count: 0, total: 0 };
      row.count += 1;
      row.total += Number(purchase.total || 0);
      bySupplier.set(key, row);
    });
    return Array.from(bySupplier.values()).sort((a, b) => b.total - a.total).slice(0, 6);
  }, [store.parties, store.purchases]);

  const exceptionLines = useMemo(() => store.purchaseLines
    .filter((row) => row.mapping_status === "unmapped" || row.mapping_status === "needs_review")
    .slice(0, 6), [store.purchaseLines]);

  return (
    <main className="space-y-5">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <AnalyticsMetric label="Purchase invoices" value={metrics.invoices} />
        <AnalyticsMetric label="Confirmed" value={metrics.confirmed} />
        <AnalyticsMetric label="Spend (confirmed)" value={`₹${metrics.totalSpend.toLocaleString("en-IN")}`} />
        <AnalyticsMetric label="Mapping exceptions" value={metrics.unmappedLines + metrics.incompleteItems} />
      </div>

      <AnalyticsList title="Recent invoices" href="/purchase/inventory-master" hrefLabel="Invoice archive" empty="No purchase invoices recorded yet.">
        {recentInvoices.map((purchase) => {
          const supplier = store.parties.find((party) => party.id === purchase.supplier_id);
          return (
            <AnalyticsListItem
              key={purchase.id}
              href={`/purchase?tab=purchases&purchase=${purchase.id}`}
              title={purchase.invoice_number || purchase.id}
              subtitle={[supplier?.name, purchase.invoice_date, purchase.status].filter(Boolean).join(" · ")}
              trailing={`₹${Number(purchase.total || 0).toLocaleString("en-IN")}`}
            />
          );
        })}
      </AnalyticsList>

      <AnalyticsList title="Supplier performance" empty="No supplier purchase history yet.">
        {supplierPerformance.map((row) => (
          <AnalyticsListItem
            key={row.name}
            href="/profiles/suppliers"
            title={row.name}
            subtitle={`${row.count} invoice${row.count === 1 ? "" : "s"}`}
            trailing={`₹${row.total.toLocaleString("en-IN")}`}
          />
        ))}
      </AnalyticsList>

      <AnalyticsList title="Purchase exceptions" href="/inventory?tab=item-master" hrefLabel="Item Master" empty="No unmapped lines or incomplete items.">
        {exceptionLines.map((line) => {
          const purchase = store.purchases.find((row) => row.id === line.purchase_entry_id);
          return (
            <AnalyticsListItem
              key={line.id}
              href={`/purchase?tab=purchases&purchase=${line.purchase_entry_id}`}
              title={line.raw_description || line.supplier_item_code || "Purchase line"}
              subtitle={[purchase?.invoice_number, line.mapping_status].filter(Boolean).join(" · ")}
            />
          );
        })}
      </AnalyticsList>
    </main>
  );
}

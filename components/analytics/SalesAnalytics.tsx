"use client";

import { useMemo } from "react";
import { AnalyticsList, AnalyticsListItem, AnalyticsMetric } from "@/components/analytics/AnalyticsPanel";
import { useOSStore } from "@/lib/os-store";

/** Owner-facing sales intelligence — performance, carts, returns, and trends from real records. */
export function SalesAnalytics() {
  const store = useOSStore();

  const metrics = useMemo(() => {
    const confirmed = store.saleEntries.filter((row) => row.status === "confirmed");
    const revenue = confirmed.reduce((sum, row) => sum + Number(row.total || 0), 0);
    const activeCarts = store.customerCarts.filter((row) => row.status === "active").length;
    const cartItems = store.customerCartItems.filter((row) => row.status === "active").length;
    const saleReady = store.products.filter((product) => {
      const version = store.productVersions.filter((row) => row.product_passport_id === product.id).sort((a, b) => b.version_number - a.version_number)[0];
      const hasStock = store.inventoryUnits.some((unit) => unit.product_id === product.id && unit.quantity > 0 && !["sold", "written_off"].includes(unit.status));
      return version && ["finished_good", "ready_for_sale"].includes(version.stage) && product.status !== "sold" && hasStock;
    }).length;
    const alterations = store.alterationRequests.filter((row) => row.status !== "completed").length;
    const returns = store.salesReturns.length;
    return { sales: confirmed.length, revenue, activeCarts, cartItems, saleReady, alterations, returns };
  }, [store.alterationRequests, store.customerCartItems, store.customerCarts, store.inventoryUnits, store.productVersions, store.products, store.saleEntries, store.salesReturns]);

  const recentSales = useMemo(() => [...store.saleEntries]
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
    .slice(0, 8), [store.saleEntries]);

  const categoryPerformance = useMemo(() => {
    const byCategory = new Map<string, { count: number; revenue: number }>();
    store.saleLines.forEach((line) => {
      const product = store.products.find((row) => row.id === line.product_id);
      const category = product?.category || "Uncategorised";
      const row = byCategory.get(category) || { count: 0, revenue: 0 };
      row.count += Number(line.quantity || 0);
      row.revenue += Number(line.line_total || 0);
      byCategory.set(category, row);
    });
    return Array.from(byCategory.entries()).map(([category, stats]) => ({ category, ...stats })).sort((a, b) => b.revenue - a.revenue).slice(0, 6);
  }, [store.products, store.saleLines]);

  return (
    <main className="space-y-5">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <AnalyticsMetric label="Confirmed sales" value={metrics.sales} />
        <AnalyticsMetric label="Revenue" value={`₹${metrics.revenue.toLocaleString("en-IN")}`} />
        <AnalyticsMetric label="Active cart items" value={metrics.cartItems} />
        <AnalyticsMetric label="Sale-ready stock" value={metrics.saleReady} />
      </div>

      <AnalyticsList title="Recent sales" empty="No sales recorded yet.">
        {recentSales.map((sale) => (
          <AnalyticsListItem
            key={sale.id}
            href={`/sales?view=cart`}
            title={sale.invoice_number || sale.id}
            subtitle={[sale.customer_name, sale.sale_date, sale.status].filter(Boolean).join(" · ")}
            trailing={`₹${Number(sale.total || 0).toLocaleString("en-IN")}`}
          />
        ))}
      </AnalyticsList>

      <AnalyticsList title="Category performance" empty="No sale line data yet.">
        {categoryPerformance.map((row) => (
          <AnalyticsListItem key={row.category} href="/products" title={row.category} subtitle={`${row.count} units sold`} trailing={`₹${row.revenue.toLocaleString("en-IN")}`} />
        ))}
      </AnalyticsList>

      {(metrics.alterations > 0 || metrics.returns > 0) && (
        <AnalyticsList title="After-sales">
          {metrics.alterations > 0 && (
            <AnalyticsListItem href="/sales/alterations" title="Open alterations" subtitle="Pending alteration requests" trailing={String(metrics.alterations)} />
          )}
          {metrics.returns > 0 && (
            <AnalyticsListItem href="/sales/sales-returns" title="Sales returns" subtitle="Recorded returns" trailing={String(metrics.returns)} />
          )}
        </AnalyticsList>
      )}
    </main>
  );
}

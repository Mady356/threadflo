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
import { getOverdueJobs } from "@/lib/owner/analytics";
import { getReportsForDomain } from "@/lib/owner/reports";

export function OwnerSalesPage() {
  const { sales, insights, generatedAt, demoOverlay, input } = useOwnerAnalytics(90);
  const { openProduct, openCustomer } = useOwnerPanel();
  const salesInsights = insights.filter((i) => i.domain === "sales");
  const reports = getReportsForDomain("sales");
  const recentOrders = input.saleEntries
    .filter((s) => s.status !== "cancelled")
    .slice()
    .sort((a, b) => b.sale_date.localeCompare(a.sale_date))
    .slice(0, 8);

  return (
    <OwnerPage title="Sales" meta="This month">
      <p className="-mt-6"><OwnerFreshness iso={generatedAt} demo={demoOverlay} /></p>

      <OwnerMetricRow
        items={[
          { label: "Sales today", value: sales.todayTotal > 0 ? formatOwnerInr(sales.todayTotal) : "—" },
          { label: "Sales this month", value: sales.monthTotal > 0 ? formatOwnerInr(sales.monthTotal) : "—" },
          {
            label: "Average transaction",
            value: sales.averageTicket > 0 ? formatOwnerInr(sales.averageTicket, { compact: false }) : "—",
          },
          { label: "Items sold", value: sales.itemsSold > 0 ? String(sales.itemsSold) : "—" },
        ]}
      />

      {!sales.monthTotal && !sales.todayTotal ? (
        <OwnerEmpty
          title="No confirmed sales yet"
          body="Record a sale to begin seeing product performance, category performance, and customer purchasing."
          action={
            <Link href="/sales/record-sale" className="text-sm font-semibold text-sageDark">
              Open sales invoice →
            </Link>
          }
        />
      ) : (
        <>
          <div className="grid gap-10 lg:grid-cols-2">
            <OwnerSection
              title="Top categories"
              action={<OwnerReportLink href="/owner/reports/sales_by_category" label="View report" />}
            >
              <OwnerShareBars rows={sales.byCategory} />
            </OwnerSection>
            <OwnerSection
              title="Fastest-moving products"
              action={<OwnerReportLink href="/owner/reports/sales_by_product" label="View report" />}
            >
              {sales.topProducts.length ? (
                <OwnerTable headers={["Product", "Qty", "Value"]}>
                  {sales.topProducts.map((row) => (
                    <tr key={row.productId} className="border-b border-[#e8dfd0]/60 last:border-0">
                      <td className="py-3 pr-4">
                        <OwnerEntityButton onClick={() => openProduct(row.productId)}>{row.title}</OwnerEntityButton>
                      </td>
                      <td className="py-3 pr-4">{row.quantity}</td>
                      <td className="py-3">{formatOwnerInr(row.value)}</td>
                    </tr>
                  ))}
                </OwnerTable>
              ) : (
                <p className="text-sm text-muted">No product velocity yet from sale lines.</p>
              )}
            </OwnerSection>
          </div>

          <OwnerSection title="Recent orders">
            {recentOrders.length ? (
              <OwnerTable headers={["Order", "Date", "Customer", "Value", "Status"]}>
                {recentOrders.map((sale) => {
                  const customerId = sale.customer_passport_id || sale.customer_id;
                  const customerName =
                    input.customerPassports.find((c) => c.id === customerId || c.customer_id === customerId)?.display_name
                    || sale.customer_name
                    || "—";
                  return (
                    <tr key={sale.id} className="border-b border-[#e8dfd0]/60 last:border-0">
                      <td className="py-3 pr-4 font-medium">{sale.invoice_number || sale.id}</td>
                      <td className="py-3 pr-4 text-muted">{new Date(sale.sale_date).toLocaleDateString("en-IN")}</td>
                      <td className="py-3 pr-4">
                        {customerId ? (
                          <OwnerEntityButton onClick={() => openCustomer(customerId)}>{customerName}</OwnerEntityButton>
                        ) : (
                          customerName
                        )}
                      </td>
                      <td className="py-3 pr-4">{formatOwnerInr(Number(sale.total) || 0)}</td>
                      <td className="py-3 text-muted">{sale.status}</td>
                    </tr>
                  );
                })}
              </OwnerTable>
            ) : (
              <p className="text-sm text-muted">No recent orders.</p>
            )}
          </OwnerSection>

          {salesInsights.length ? (
            <OwnerSection title="Key insights">
              {salesInsights.map((insight) => (
                <OwnerInsightRow key={insight.id} title={insight.title} summary={insight.summary} href={insight.href} />
              ))}
            </OwnerSection>
          ) : null}
        </>
      )}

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

export function OwnerProductionPage() {
  const { production, insights, generatedAt, demoOverlay, input } = useOwnerAnalytics(90);
  const { openProduct, openWorker, openJob } = useOwnerPanel();
  const overdue = getOverdueJobs(input);
  const reports = getReportsForDomain("production");
  const workerParties = input.parties.filter((p) =>
    ["karigar", "tailor", "dyer", "finisher", "jobber", "external_worker"].includes(p.party_type)
    || (p.party_type !== "supplier" && p.party_type !== "customer" && production.byParty.some((row) => row.id === p.id)),
  );

  const byWorker = production.byParty.map((row) => {
    const party = input.parties.find((p) => p.id === row.id);
    const open = input.jobs.filter((j) => j.assigned_party_id === row.id && !j.completed_at).length;
    const overdueCount = overdue.filter((j) => j.assigned_party_id === row.id).length;
    return { ...row, partyType: party?.party_type, open, overdueCount };
  });

  return (
    <OwnerPage
      title="Production"
      actions={<Link href="/production" className="text-sm font-semibold text-sageDark">View all jobs →</Link>}
    >
      <p className="-mt-6"><OwnerFreshness iso={generatedAt} demo={demoOverlay} /></p>

      <OwnerMetricRow
        items={[
          { label: "Open jobs", value: String(production.openJobs) },
          { label: "Overdue", value: String(production.overdueJobs) },
          { label: "Items outside store", value: String(production.itemsOutside) },
          { label: "Due this week", value: String(production.dueThisWeek) },
        ]}
      />

      <OwnerSection title="Needs attention">
        {overdue.length ? (
          <OwnerTable headers={["Product", "Worker", "Due", "Overdue"]}>
            {overdue.map((job) => (
              <tr key={job.id} className="border-b border-[#e8dfd0]/60 last:border-0">
                <td className="py-3 pr-4">
                  <OwnerEntityButton onClick={() => openJob(job.id)}>{job.productTitle}</OwnerEntityButton>
                  <button type="button" className="ml-2 text-xs text-muted hover:underline" onClick={() => openProduct(job.product_id)}>
                    Passport
                  </button>
                </td>
                <td className="py-3 pr-4">
                  <OwnerEntityButton onClick={() => openWorker(job.assigned_party_id)}>{job.partyName}</OwnerEntityButton>
                </td>
                <td className="py-3 pr-4 text-muted">
                  {job.due_date ? new Date(job.due_date).toLocaleDateString("en-IN") : "—"}
                </td>
                <td className="py-3 tabular-nums text-muted">{job.daysOverdue} days</td>
              </tr>
            ))}
          </OwnerTable>
        ) : (
          <p className="text-sm text-muted">No overdue jobs from current due dates.</p>
        )}
      </OwnerSection>

      <OwnerSection
        title="By external worker"
        action={<OwnerReportLink href="/owner/reports/production_by_worker" label="View report" />}
      >
        {byWorker.length ? (
          <OwnerTable headers={["Name", "Open", "Overdue", ""]}>
            {byWorker.map((row) => (
              <tr key={row.id} className="border-b border-[#e8dfd0]/60 last:border-0">
                <td className="py-3 pr-4">
                  <OwnerEntityButton onClick={() => openWorker(row.id)}>{row.name}</OwnerEntityButton>
                  <p className="text-xs capitalize text-muted">{row.partyType?.replaceAll("_", " ") || "worker"}</p>
                </td>
                <td className="py-3 pr-4">{row.open}</td>
                <td className="py-3 pr-4">{row.overdueCount}</td>
                <td className="py-3 text-right">
                  <OwnerEntityButton onClick={() => openWorker(row.id)}>View</OwnerEntityButton>
                </td>
              </tr>
            ))}
          </OwnerTable>
        ) : workerParties.length === 0 ? (
          <p className="text-sm text-muted">No open external work.</p>
        ) : (
          <p className="text-sm text-muted">No open external work.</p>
        )}
      </OwnerSection>

      {insights.filter((i) => i.domain === "production").map((insight) => (
        <OwnerInsightRow key={insight.id} title={insight.title} summary={insight.summary} href="/production" cta="View jobs in Worker workspace →" />
      ))}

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

export function OwnerCustomersPage() {
  const { customers, generatedAt, demoOverlay, input } = useOwnerAnalytics(90);
  const { openCustomer } = useOwnerPanel();
  const reports = getReportsForDomain("customers");

  const enriched = customers.topByValue.map((row) => {
    const sales = input.saleEntries.filter(
      (s) => s.customer_passport_id === row.id || s.customer_id === row.id,
    );
    const last = sales.map((s) => s.sale_date).sort().at(-1);
    return { ...row, orders: sales.length, last };
  });

  const stale = enriched.filter((row) => {
    if (!row.last) return false;
    const days = Math.floor((Date.now() - Date.parse(row.last)) / 86_400_000);
    return days >= 60;
  });

  return (
    <OwnerPage title="Customers">
      <p className="-mt-6"><OwnerFreshness iso={generatedAt} demo={demoOverlay} /></p>

      <OwnerMetricRow
        items={[
          { label: "Total customers", value: String(customers.totalCustomers) },
          { label: "Recent (90 days)", value: String(customers.recentCustomers) },
          { label: "With purchases", value: String(customers.topByValue.length) },
        ]}
      />

      <OwnerSection
        title="Top customers"
        action={<OwnerReportLink href="/owner/reports/customer_purchase_value" label="View report" />}
      >
        {enriched.length ? (
          <OwnerTable headers={["Customer", "Orders", "Last purchase", "Value"]}>
            {enriched.map((row) => (
              <tr key={row.id} className="border-b border-[#e8dfd0]/60 last:border-0">
                <td className="py-3 pr-4">
                  <OwnerEntityButton onClick={() => openCustomer(row.id)}>{row.name}</OwnerEntityButton>
                </td>
                <td className="py-3 pr-4">{row.orders}</td>
                <td className="py-3 pr-4 text-muted">
                  {row.last ? new Date(row.last).toLocaleDateString("en-IN") : "—"}
                </td>
                <td className="py-3">{formatOwnerInr(row.value, { compact: false })}</td>
              </tr>
            ))}
          </OwnerTable>
        ) : (
          <OwnerEmpty
            title="No customer purchase history yet"
            body="Customer preference and intent insights appear only when Satvaseekr captures that data."
          />
        )}
      </OwnerSection>

      {stale.length ? (
        <OwnerSection title="Follow-up">
          <OwnerInsightRow
            title={`${stale.length} customer${stale.length === 1 ? "" : "s"} have not purchased in 60+ days`}
            summary={stale.map((s) => s.name).join(", ")}
            href="/owner/customers"
            cta="View customers →"
          />
        </OwnerSection>
      ) : null}

      <Link href="/customers" className="text-sm font-semibold text-sageDark">Open customer records →</Link>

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

export function OwnerSuppliersPage() {
  const { suppliers, ageing, generatedAt, demoOverlay, input } = useOwnerAnalytics(90);
  const { openSupplier, openProduct } = useOwnerPanel();
  const reports = getReportsForDomain("suppliers");
  const realSuppliers = input.parties.filter((p) => p.party_type === "supplier");
  const active = realSuppliers.length;

  const ageingRows = suppliers.ageingBySupplier.map((row) => {
    const products = ageing.products.filter((p) => p.supplierId === row.id || p.supplierName === row.name);
    return {
      ...row,
      total: products.length,
      over60: products.filter((p) => p.daysAged >= 60).length,
      over90: products.filter((p) => p.daysAged >= 90).length,
    };
  });

  return (
    <OwnerPage title="Suppliers">
      <p className="-mt-6"><OwnerFreshness iso={generatedAt} demo={demoOverlay} /></p>

      <OwnerMetricRow
        items={[
          { label: "Total suppliers", value: String(suppliers.totalSuppliers) },
          { label: "Active suppliers", value: String(active) },
          {
            label: "Ageing linked",
            value: formatOwnerInr(ageingRows.reduce((s, r) => s + r.value, 0)),
          },
        ]}
      />

      <OwnerSection
        title="Purchase value by supplier"
        action={<OwnerReportLink href="/owner/reports/supplier_purchase_value" label="View report" />}
      >
        {suppliers.purchaseValueBySupplier.length ? (
          <OwnerShareBars rows={suppliers.purchaseValueBySupplier} />
        ) : (
          <OwnerEmpty title="No supplier purchases yet" body="Purchase concentration appears from recorded purchase entries." />
        )}
      </OwnerSection>

      <OwnerSection
        title="Ageing inventory by supplier"
        action={<OwnerReportLink href="/owner/reports/supplier_ageing_stock" label="View report" />}
      >
        {ageingRows.length ? (
          <OwnerTable headers={["Supplier", "Total items", "> 60 days", "> 90 days"]}>
            {ageingRows.map((row) => (
              <tr key={row.id} className="border-b border-[#e8dfd0]/60 last:border-0">
                <td className="py-3 pr-4">
                  <OwnerEntityButton onClick={() => openSupplier(row.id)}>{row.name}</OwnerEntityButton>
                </td>
                <td className="py-3 pr-4">{row.total}</td>
                <td className="py-3 pr-4">{row.over60}</td>
                <td className="py-3">{row.over90}</td>
              </tr>
            ))}
          </OwnerTable>
        ) : (
          <p className="text-sm text-muted">No ageing inventory linked to purchase suppliers.</p>
        )}
      </OwnerSection>

      {ageing.productCount > 0 ? (
        <OwnerInsightRow
          title={`${ageing.productCount} products are over 90 days`}
          summary="Open ageing inventory to inspect products and suppliers."
          href="/owner/inventory/items?days=90"
          cta="View inventory →"
        />
      ) : null}

      <div className="flex flex-wrap gap-4">
        <Link href="/profiles/suppliers" className="text-sm font-semibold text-sageDark">Open supplier records →</Link>
        {ageing.products[0] ? (
          <button type="button" className="text-sm font-semibold text-sageDark" onClick={() => openProduct(ageing.products[0].productId)}>
            Sample product passport →
          </button>
        ) : null}
      </div>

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

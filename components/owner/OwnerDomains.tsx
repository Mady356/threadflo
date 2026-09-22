"use client";
import Link from "next/link";
import { OwnerEmpty, OwnerEntityButton, OwnerFreshness, OwnerMetricRow, OwnerPage, OwnerReportLink, OwnerSection, OwnerShareBars, OwnerTable, OwnerRecordList, OwnerRecordRow } from "@/components/owner/ui";
import { daysBetween, formatOwnerInr } from "@/lib/owner/format";
import { useOwnerAnalytics } from "@/lib/owner/use-owner-analytics";
import { useOwnerPanel } from "@/lib/owner/panel-context";
import { getCustomerSales, getInventoryAgeing, getOverdueJobs, isOpenOwnerJob, isPurchaseSupplier, productImage } from "@/lib/owner/analytics";
import { getReportsForDomain, type OwnerReportDomain } from "@/lib/owner/reports";

function Reports({ domain }: { domain: OwnerReportDomain }) {
  return <OwnerSection title="Reports"><div className="flex flex-wrap gap-x-6 gap-y-3">{getReportsForDomain(domain).map(report => <OwnerReportLink key={report.key} href={report.href} label={report.title} />)}</div></OwnerSection>;
}
const dateLabel = (value?: string) => value ? new Date(value).toLocaleDateString("en-IN", { day: "numeric", month: "short" }) : "—";

export function OwnerSalesPage() {
  const { sales, generatedAt, demoOverlay, input } = useOwnerAnalytics();
  const { openProduct, openCustomer } = useOwnerPanel();
  const confirmed = input.saleEntries.filter(s => s.status === "confirmed").sort((a, b) => b.sale_date.localeCompare(a.sale_date));
  const month = (input.asOf || new Date()).toISOString().slice(0, 7);
  const monthSales = confirmed.filter(s => s.sale_date.startsWith(month));
  const daily = new Map<string, number>();
  const buyers = new Map<string, { name: string; value: number }>();
  for (const sale of monthSales) {
    daily.set(sale.sale_date.slice(0, 10), (daily.get(sale.sale_date.slice(0, 10)) || 0) + sale.total);
    const passport = input.customerPassports.find(c => c.id === sale.customer_passport_id || c.customer_id === sale.customer_id);
    const id = passport?.id || sale.customer_id;
    if (id) buyers.set(id, { name: passport?.display_name || input.parties.find(p => p.id === id)?.name || sale.customer_name || "Customer", value: (buyers.get(id)?.value || 0) + sale.total });
  }
  const trend = Array.from(daily).sort(([a], [b]) => a.localeCompare(b));
  const peak = Math.max(1, ...trend.map(([, value]) => value));
  return <OwnerPage title="Sales" meta={<><span>This month · </span><OwnerFreshness iso={generatedAt} demo={demoOverlay} /></>}>
    <OwnerMetricRow items={[
      { label: "Sales today", value: sales.todayTotal ? formatOwnerInr(sales.todayTotal) : "—" },
      { label: "This month", value: sales.monthTotal ? formatOwnerInr(sales.monthTotal) : "—" },
      { label: "Average transaction", value: sales.averageTicket ? formatOwnerInr(sales.averageTicket) : "—" },
      { label: "Items sold", value: sales.itemsSold ? String(sales.itemsSold) : "—" },
    ]} />
    {!confirmed.length ? <OwnerEmpty title="No confirmed sales yet" body="Record a sale to begin seeing product performance, category performance and customer purchasing." action={<OwnerReportLink href="/sales/record-sale" label="Open Sales Invoice" />} /> : <>
      <div className="owner-pair">
        <OwnerSection title="Sales trend">
          {trend.length ? <div className="space-y-3">{trend.slice(-7).map(([day, value]) => <div key={day} className="grid grid-cols-[56px_1fr_75px] items-center gap-3 text-xs"><span className="text-muted">{dateLabel(day)}</span><div className="h-1.5 rounded-full bg-surface"><div className="h-full rounded-full bg-sage/65" style={{ width: `${value / peak * 100}%` }} /></div><span className="text-right">{formatOwnerInr(value)}</span></div>)}</div> : <p className="text-sm text-muted">No confirmed sales this month.</p>}
        </OwnerSection>
        <OwnerSection title="Top categories"><OwnerShareBars rows={sales.byCategory} /><OwnerReportLink href="/owner/reports/sales_by_category" label="Explore categories" /></OwnerSection>
      </div>
      <div className="owner-pair">
        <OwnerSection title="Top products"><OwnerRecordList>{sales.topProducts.map(p => <OwnerRecordRow key={p.productId} title={p.title} image={productImage(input, p.productId)} meta={`${p.quantity} sold`} detail={formatOwnerInr(p.value)} onClick={() => openProduct(p.productId)} />)}</OwnerRecordList>{!sales.topProducts.length ? <p className="text-sm text-muted">No product sales this month.</p> : null}</OwnerSection>
        <OwnerSection title="Top customers"><OwnerRecordList>{Array.from(buyers).sort((a, b) => b[1].value - a[1].value).slice(0, 6).map(([id, buyer]) => <OwnerRecordRow key={id} title={buyer.name} detail={formatOwnerInr(buyer.value)} onClick={() => openCustomer(id)} />)}</OwnerRecordList>{!buyers.size ? <p className="text-sm text-muted">No linked customer purchases this month.</p> : null}</OwnerSection>
      </div>
      <OwnerSection title="Recent sales"><OwnerTable headers={["Invoice", "Date", "Customer", "Value"]}>{confirmed.slice(0, 8).map(s => {
        const id = s.customer_passport_id || s.customer_id;
        const name = input.customerPassports.find(c => c.id === id || c.customer_id === id)?.display_name || input.parties.find(p => p.id === id)?.name || s.customer_name || "Walk-in";
        return <tr key={s.id} className="border-b border-border/60 last:border-0"><td className="py-3 pr-4">{s.invoice_number || s.id}</td><td className="py-3 pr-4 text-muted">{dateLabel(s.sale_date)}</td><td className="py-3 pr-4">{id ? <OwnerEntityButton onClick={() => openCustomer(id)}>{name}</OwnerEntityButton> : name}</td><td className="py-3">{formatOwnerInr(s.total)}</td></tr>;
      })}</OwnerTable></OwnerSection>
    </>}
    <Reports domain="sales" />
  </OwnerPage>;
}

export function OwnerProductionPage() {
  const { production, generatedAt, demoOverlay, input } = useOwnerAnalytics();
  const { openProduct, openWorker } = useOwnerPanel();
  const overdue = getOverdueJobs(input);
  return <OwnerPage title="Production" meta={<OwnerFreshness iso={generatedAt} demo={demoOverlay} />} actions={<OwnerReportLink href="/production" label="View all jobs" />}>
    <OwnerMetricRow items={[
      { label: "Open jobs", value: String(production.openJobs) },
      { label: "Overdue", value: String(overdue.length) },
      { label: "Outside store", value: String(production.itemsOutside), hint: "Items with external workers" },
      { label: "Due this week", value: String(production.dueThisWeek) },
    ]} />
    <div className="owner-pair">
      <OwnerSection title="Needs attention">
        {overdue.length ? <OwnerRecordList>{overdue.map(job => <div key={job.id} className="border-b border-border/60 last:border-0">
          <OwnerRecordRow title={job.productTitle} image={productImage(input, job.product_id)} meta={`Due ${dateLabel(job.due_date || undefined)}`} detail={`${job.daysOverdue} days overdue`} urgent onClick={() => openProduct(job.product_id)} />
          <button type="button" onClick={() => openWorker(job.assigned_party_id)} className="mb-3 ml-[72px] text-xs text-sageDark">{job.partyName} →</button>
        </div>)}</OwnerRecordList> : <p className="text-sm text-muted">No overdue jobs.</p>}
      </OwnerSection>
      <OwnerSection title="By external worker">
        {production.byParty.length ? <OwnerRecordList>{production.byParty.map(p => <OwnerRecordRow key={p.id} title={p.name} meta={`${input.jobs.filter(j => j.assigned_party_id === p.id && isOpenOwnerJob(j)).length} open jobs`} detail={`${overdue.filter(j => j.assigned_party_id === p.id).length} overdue`} onClick={() => openWorker(p.id)} />)}</OwnerRecordList> : <p className="text-sm text-muted">No open external work.</p>}
      </OwnerSection>
    </div>
    <Reports domain="production" />
  </OwnerPage>;
}

export function OwnerCustomersPage() {
  const { customers, generatedAt, demoOverlay, input } = useOwnerAnalytics();
  const { openCustomer } = useOwnerPanel();
  const enriched = customers.topByValue.map(row => {
    const sales = getCustomerSales(input, row.id);
    const last = sales.map(s => s.sale_date).sort().at(-1);
    return { ...row, orders: sales.length, last, days: daysBetween(last, input.asOf || new Date()) };
  });
  const stale = enriched.filter(c => c.days != null && c.days >= 60);
  return <OwnerPage title="Customers" meta={<OwnerFreshness iso={generatedAt} demo={demoOverlay} />}>
    <OwnerMetricRow items={[
      { label: "Total customers", value: String(customers.totalCustomers) },
      { label: "Recent", value: String(customers.recentCustomers), hint: "Added in the last 90 days" },
      { label: "With purchases", value: String(enriched.length) },
    ]} />
    <div className="owner-pair">
      <OwnerSection title="Top customers">
        {enriched.length ? <OwnerRecordList>{enriched.slice(0, 8).map(c => <OwnerRecordRow key={c.id} title={c.name} meta={`${formatOwnerInr(c.value)} · ${c.orders} order${c.orders === 1 ? "" : "s"}`} detail={`Last purchase ${dateLabel(c.last)}`} onClick={() => openCustomer(c.id)} />)}</OwnerRecordList> : <p className="text-sm text-muted">No confirmed customer purchases yet.</p>}
      </OwnerSection>
      <OwnerSection title="Follow-up">
        {stale.length ? <OwnerRecordList>{stale.slice(0, 8).map(c => <OwnerRecordRow key={c.id} title={c.name} meta={`${c.days} days since purchase`} detail="Follow up" onClick={() => openCustomer(c.id)} />)}</OwnerRecordList> : <p className="text-sm text-muted">No customers due for a purchase follow-up.</p>}
      </OwnerSection>
    </div>
    <Reports domain="customers" />
    <OwnerReportLink href="/customers" label="Open customer records" />
  </OwnerPage>;
}

export function OwnerSuppliersPage() {
  const { suppliers, generatedAt, demoOverlay, input } = useOwnerAnalytics();
  const { openSupplier } = useOwnerPanel();
  const real = input.parties.filter(isPurchaseSupplier);
  const cutoff = new Date((input.asOf || new Date()).getTime() - 90 * 86400000).toISOString().slice(0, 10);
  const active = new Set(input.purchases.filter(p => p.status === "confirmed" && (p.invoice_date || p.created_at) >= cutoff && real.some(s => s.id === p.supplier_id)).map(p => p.supplier_id));
  const aged60 = getInventoryAgeing(input, 60);
  const ageingValue = suppliers.ageingBySupplier.reduce((sum, s) => sum + s.value, 0);
  const missingGst = real.filter(s => !s.gstin);
  return <OwnerPage title="Suppliers" meta={<OwnerFreshness iso={generatedAt} demo={demoOverlay} />}>
    <OwnerMetricRow items={[
      { label: "Total suppliers", value: String(real.length) },
      { label: "Active", value: String(active.size), hint: "Confirmed purchases · last 90 days" },
      { label: "Ageing-linked value", value: formatOwnerInr(ageingValue), hint: "90+ days" },
    ]} />
    <div className="owner-pair">
      <OwnerSection title="Purchase value by supplier">
        {suppliers.purchaseValueBySupplier.length ? <OwnerShareBars rows={suppliers.purchaseValueBySupplier} onSelect={openSupplier} amounts /> : <p className="text-sm text-muted">No confirmed supplier purchases yet.</p>}
        <OwnerReportLink href="/owner/reports/supplier_purchase_value" label="Explore purchases" />
      </OwnerSection>
      <OwnerSection title="Ageing inventory by supplier">
        {aged60.products.some(p => p.supplierId) ? <OwnerTable headers={["Supplier", "60+ days", "90+ days"]}>{real.filter(s => aged60.products.some(p => p.supplierId === s.id)).map(s => <tr key={s.id} className="border-b border-border/60 last:border-0"><td className="py-3 pr-4"><OwnerEntityButton onClick={() => openSupplier(s.id)}>{s.name}</OwnerEntityButton></td><td className="py-3 pr-4">{aged60.products.filter(p => p.supplierId === s.id).length}</td><td className="py-3">{aged60.products.filter(p => p.supplierId === s.id && p.daysAged >= 90).length}</td></tr>)}</OwnerTable> : <p className="text-sm text-muted">No ageing stock linked to purchase suppliers.</p>}
        <OwnerReportLink href="/owner/reports/supplier_ageing_stock" label="Explore ageing" />
      </OwnerSection>
    </div>
    {missingGst.length || ageingValue ? <OwnerSection title="Needs attention"><OwnerRecordList>{real.filter(s => missingGst.includes(s) || suppliers.ageingBySupplier.some(r => r.id === s.id)).map(s => <OwnerRecordRow key={s.id} title={s.name} meta={[!s.gstin ? "GSTIN not recorded" : "", suppliers.ageingBySupplier.find(r => r.id === s.id) ? `${formatOwnerInr(suppliers.ageingBySupplier.find(r => r.id === s.id)!.value)} in ageing stock` : ""].filter(Boolean).join(" · ")} onClick={() => openSupplier(s.id)} />)}</OwnerRecordList></OwnerSection> : null}
    <OwnerSection title="Supplier list" action={<Link href="/profiles/suppliers" className="text-sm font-semibold text-sageDark">Open records →</Link>}>
      {real.length ? <OwnerRecordList>{real.map(s => <OwnerRecordRow key={s.id} title={s.name} meta={[s.location, s.phone].filter(Boolean).join(" · ") || "Purchase supplier"} onClick={() => openSupplier(s.id)} />)}</OwnerRecordList> : <p className="text-sm text-muted">No purchase suppliers recorded.</p>}
    </OwnerSection>
  </OwnerPage>;
}

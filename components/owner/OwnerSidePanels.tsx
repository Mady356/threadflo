"use client";
import Link from "next/link";
import Image from "next/image";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { useOwnerPanel } from "@/lib/owner/panel-context";
import { useOwnerAnalyticsInput } from "@/lib/owner/use-owner-analytics";
import { daysBetween, formatOwnerInr } from "@/lib/owner/format";
import { useWorkerFormMode } from "@/lib/worker-form-mode";
import { getCustomerSales, getOverdueJobs, getProductSupplier, isOpenOwnerJob, productImage } from "@/lib/owner/analytics";
import { OwnerEntityButton, OwnerRecordList, OwnerRecordRow } from "@/components/owner/ui";
import { useOSStore } from "@/lib/os-store";

function PanelShell({ title, subtitle, children, fullHref, fullLabel = "View full record" }: { title: string; subtitle?: string; children: ReactNode; fullHref?: string; fullLabel?: string }) {
  const { closePanel } = useOwnerPanel();
  const { isPhoneMode, hydrated } = useWorkerFormMode();
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const escape = (e: KeyboardEvent) => { if (e.key === "Escape") closePanel(); };
    window.addEventListener("keydown", escape);
    return () => { window.removeEventListener("keydown", escape); if (previous?.isConnected) previous.focus(); };
  }, [closePanel]);
  return <aside className={`owner-record-panel fixed bottom-0 right-0 top-0 z-[70] flex max-w-full flex-col border-l border-border bg-[#fbf8f1] shadow-[-8px_0_24px_rgba(33,30,25,0.06)] ${hydrated && isPhoneMode ? "w-full" : "w-[440px]"}`} role="dialog" aria-label={title}>
    <div className="flex items-start justify-between gap-3 border-b border-border px-6 py-5"><div className="min-w-0"><h2 className="font-display text-2xl text-ink">{title}</h2>{subtitle ? <p className="mt-1 text-xs text-muted">{subtitle}</p> : null}</div><button ref={closeRef} type="button" onClick={closePanel} aria-label="Close panel" className="grid h-9 w-9 shrink-0 place-items-center rounded-md hover:bg-surface focus-visible:ring-2 focus-visible:ring-sage"><X size={18} /></button></div>
    <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>
    {fullHref ? <div className="border-t border-border px-6 py-4"><Link href={fullHref} onClick={closePanel} className="text-sm font-semibold text-sageDark">{fullLabel} →</Link></div> : null}
  </aside>;
}
function Fact({ label, value }: { label: string; value: ReactNode }) {
  return <div className="flex items-start justify-between gap-4 border-b border-border/60 py-3 text-sm"><span className="text-muted">{label}</span><span className="max-w-[65%] text-right font-medium text-ink">{value}</span></div>;
}
function Tabbed({ sections }: { sections: Record<string, () => ReactNode> }) {
  const [tab, setTab] = useState(Object.keys(sections)[0]);
  const current = sections[tab] ? tab : Object.keys(sections)[0];
  return <><div className="mb-4 flex gap-4 overflow-x-auto border-b border-border" role="tablist" aria-label="Record sections">{Object.keys(sections).map(name => <button type="button" role="tab" id={`owner-tab-${name}`} aria-selected={current === name} aria-controls="owner-record-content" key={name} onClick={() => setTab(name)} className={`whitespace-nowrap border-b-2 py-3 text-xs font-semibold ${current === name ? "border-sage text-sageDark" : "border-transparent text-muted"}`}>{name}</button>)}</div><div role="tabpanel" id="owner-record-content" aria-labelledby={`owner-tab-${current}`}>{sections[current]()}</div></>;
}
const date = (s?: string | null) => s ? new Date(s).toLocaleDateString("en-IN") : "—";
const empty = (text: string) => <p className="py-3 text-sm text-muted">{text}</p>;

export function OwnerSidePanels() {
  const { panel, openProduct, openSupplier, openWorker, openCustomer } = useOwnerPanel();
  const input = useOwnerAnalyticsInput();
  const { locations } = useOSStore();
  if (!panel.kind || !panel.id) return null;
  if (panel.kind === "product") {
    const product = input.products.find(p => p.id === panel.id);
    if (!product) return <PanelShell title="Product unavailable">{empty("This product is no longer in the current records.")}</PanelShell>;
    const units = input.inventoryUnits.filter(u => u.product_id === product.id && ["in_stock", "reserved"].includes(u.status));
    const qty = units.reduce((s, u) => s + Math.max(0, Number(u.quantity) || 0), 0);
    const value = units.reduce((s, u) => s + Number(u.cost_price ?? u.selling_price ?? 0) * Math.max(0, Number(u.quantity) || 0), 0);
    const master = input.itemMasters.find(m => m.id === product.item_master_id);
    const supplier = getProductSupplier(input, product);
    const movements = input.movements.filter(m => m.product_id === product.id).sort((a, b) => b.created_at.localeCompare(a.created_at));
    const purchaseIds = new Set(input.purchaseLines.filter(l => l.product_id === product.id || l.mapped_product_passport_id === product.id).map(l => l.purchase_entry_id));
    const purchases = input.purchases.filter(p => purchaseIds.has(p.id) && p.status === "confirmed");
    const salesIds = new Set(input.saleLines.filter(l => l.product_id === product.id).map(l => l.sale_entry_id));
    const sales = input.saleEntries.filter(s => salesIds.has(s.id) && s.status === "confirmed");
    const jobs = input.jobs.filter(j => j.product_id === product.id);
    const last = [movements[0]?.created_at, ...units.map(u => u.received_date || u.created_at), ...sales.map(s => s.sale_date)].filter(Boolean).sort().at(-1);
    const aged = daysBetween(last, input.asOf || new Date());
    const photo = productImage(input, product.id);
    const locationNames = Array.from(new Set(units.map(u => locations.find(l => l.id === u.location_id)?.name || "Location not recorded")));
    return <PanelShell key={product.id} title={product.title} subtitle={product.business_product_code || product.id} fullHref={`/products/${product.id}`} fullLabel="View full Product Passport">
      {photo ? <Image src={photo} alt={product.title} width={388} height={220} unoptimized className="mb-4 max-h-56 w-full rounded-lg bg-surface object-contain" /> : <p className="mb-4 text-xs text-muted">No product photo recorded.</p>}
      <Tabbed key={product.id} sections={{
        Overview: () => <><Fact label="Status" value={qty ? (aged != null && aged >= 90 ? `Slow moving · ${aged} days` : "In stock") : "No available stock"} /><Fact label="Stock" value={`${qty} ${master?.default_unit || "pcs"}`} /><Fact label="Stock value" value={formatOwnerInr(value)} /><Fact label="Location" value={locationNames.join(", ") || "—"} /><Fact label="Supplier" value={supplier ? <OwnerEntityButton onClick={() => openSupplier(supplier.id)}>{supplier.name}</OwnerEntityButton> : "Unlinked purchase source"} /><Fact label="Last activity" value={date(last)} /><Fact label="Category" value={product.category || master?.category || "—"} /></>,
        Movement: () => movements.length ? movements.map(m => <Fact key={m.id} label={m.movement_type.replaceAll("_", " ")} value={`${m.quantity} · ${date(m.created_at)}`} />) : empty("No movements recorded."),
        Purchase: () => purchases.length ? purchases.map(p => <Fact key={p.id} label={p.invoice_number || "Purchase"} value={`${formatOwnerInr(p.total)} · ${date(p.invoice_date || p.created_at)}`} />) : empty("No linked purchase invoices."),
        Production: () => jobs.length ? jobs.map(j => <Fact key={j.id} label={j.stage.replaceAll("_", " ")} value={<><OwnerEntityButton onClick={() => openWorker(j.assigned_party_id)}>{input.parties.find(p => p.id === j.assigned_party_id)?.name || "External worker"}</OwnerEntityButton><span className="mt-1 block text-xs text-muted">{j.status.replaceAll("_", " ")}</span></>} />) : empty("No production jobs recorded."),
        Sales: () => sales.length ? sales.map(s => <Fact key={s.id} label={s.invoice_number || "Sale"} value={`${formatOwnerInr(s.total)} · ${date(s.sale_date)}`} />) : empty("No confirmed sales recorded."),
      }} />
    </PanelShell>;
  }
  if (panel.kind === "customer") {
    const passport = input.customerPassports.find(c => c.id === panel.id || c.customer_id === panel.id);
    const party = input.parties.find(p => p.id === panel.id || p.id === passport?.customer_id);
    const sales = getCustomerSales(input, panel.id).sort((a, b) => b.sale_date.localeCompare(a.sale_date));
    const total = sales.reduce((sum, s) => sum + Number(s.total || 0), 0);
    const name = passport?.display_name || party?.name || "Customer";
    const preferences = [...(passport?.preferred_categories || []), ...(passport?.preferred_colours || []), ...(passport?.preferred_fabrics || []), ...(passport?.preferred_occasions || [])];
    const sections: Record<string, () => ReactNode> = {
      Overview: () => <><Fact label="Contact" value={passport?.primary_phone || party?.phone || "Not recorded"} /><Fact label="Total purchases" value={formatOwnerInr(total)} /><Fact label="Orders" value={String(sales.length)} /><Fact label="Last purchase" value={date(sales[0]?.sale_date)} /></>,
      Purchases: () => sales.length ? sales.map(s => <div key={s.id} className="mb-4"><Fact label={s.invoice_number || "Sale"} value={`${formatOwnerInr(s.total)} · ${date(s.sale_date)}`} />{input.saleLines.filter(l => l.sale_entry_id === s.id).map(l => <OwnerEntityButton key={l.id} className="mt-2 text-sm" onClick={() => openProduct(l.product_id)}>{input.products.find(p => p.id === l.product_id)?.title || "Product"}</OwnerEntityButton>)}</div>) : empty("No confirmed purchases."),
      ...(preferences.length ? { Preferences: () => <p className="text-sm leading-relaxed">{preferences.join(" · ")}</p> } : {}),
      "Notes / Follow-up": () => <><p className="text-sm leading-relaxed">{passport?.internal_notes || party?.notes || "No notes recorded."}</p>{sales[0] ? <p className="mt-4 text-sm text-muted">{daysBetween(sales[0].sale_date, input.asOf || new Date())} days since last purchase.</p> : null}</>,
    };
    return <PanelShell key={panel.id} title={name} subtitle="Customer Passport" fullHref={passport ? `/sales/customers/${passport.id}` : `/profiles/${panel.id}`} fullLabel="View full Customer Passport"><Tabbed key={panel.id} sections={sections} /></PanelShell>;
  }
  if (panel.kind === "supplier" || panel.kind === "worker") {
    const party = input.parties.find(p => p.id === panel.id);
    if (!party) return <PanelShell title="Record unavailable">{empty("This contact is no longer in the current records.")}</PanelShell>;
    const supplier = panel.kind === "supplier";
    const purchases = input.purchases.filter(p => p.supplier_id === party.id && p.status === "confirmed");
    const jobs = input.jobs.filter(j => j.assigned_party_id === party.id && isOpenOwnerJob(j));
    const overdue = getOverdueJobs(input).filter(j => j.assigned_party_id === party.id);
    const products = supplier ? input.products.filter(p => getProductSupplier(input, p)?.id === party.id) : input.products.filter(p => jobs.some(j => j.product_id === p.id));
    return <PanelShell key={party.id} title={party.name} subtitle={supplier ? "Supplier details" : "External worker details"} fullHref={`/profiles/${party.id}`}>
      <Fact label="Phone" value={party.phone || "—"} /><Fact label="Location" value={party.location || "—"} />
      {supplier ? <><Fact label="Confirmed purchase value" value={formatOwnerInr(purchases.reduce((s, p) => s + p.total, 0))} /><Fact label="Purchases" value={String(purchases.length)} /><Fact label="GSTIN" value={party.gstin || "Not recorded"} /></> : <><Fact label="Open jobs" value={String(jobs.length)} /><Fact label="Overdue" value={String(overdue.length)} /></>}
      <p className="mb-3 mt-6 text-sm font-semibold">{supplier ? "Linked products" : "Products in progress"}</p><OwnerRecordList>{products.map(p => <OwnerRecordRow key={p.id} title={p.title} image={productImage(input, p.id)} onClick={() => openProduct(p.id)} />)}</OwnerRecordList>
      {party.notes ? <p className="mt-5 text-sm text-muted">{party.notes}</p> : null}
    </PanelShell>;
  }
  const job = input.jobs.find(j => j.id === panel.id);
  if (!job) return null;
  const overdue = getOverdueJobs(input).find(j => j.id === job.id);
  return <PanelShell title="Production job" subtitle={job.id} fullHref="/production">
    <Fact label="Product" value={<OwnerEntityButton onClick={() => openProduct(job.product_id)}>{input.products.find(p => p.id === job.product_id)?.title || "Product"}</OwnerEntityButton>} />
    <Fact label="Worker" value={<OwnerEntityButton onClick={() => openWorker(job.assigned_party_id)}>{input.parties.find(p => p.id === job.assigned_party_id)?.name || "External worker"}</OwnerEntityButton>} />
    <Fact label="Status" value={job.status} />{overdue ? <Fact label="Overdue" value={`${overdue.daysOverdue} days`} /> : null}
  </PanelShell>;
}

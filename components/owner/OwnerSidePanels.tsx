"use client";

import Link from "next/link";
import { X } from "lucide-react";
import { useOwnerPanel } from "@/lib/owner/panel-context";
import { useOwnerAnalyticsInput } from "@/lib/owner/use-owner-analytics";
import { formatOwnerInr } from "@/lib/owner/format";
import { daysBetween } from "@/lib/owner/format";
import { useWorkerFormMode } from "@/lib/worker-form-mode";

function PanelShell({
  title,
  subtitle,
  children,
  fullHref,
  fullLabel = "View full record",
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  fullHref?: string;
  fullLabel?: string;
}) {
  const { closePanel } = useOwnerPanel();
  const { isPhoneMode, hydrated } = useWorkerFormMode();
  const phone = hydrated && isPhoneMode;

  return (
    <aside
      className={
        phone
          ? "fixed inset-0 z-[70] flex flex-col bg-[#fbf8f1]"
          : "fixed bottom-0 right-0 top-0 z-[70] flex w-[400px] max-w-[100vw] flex-col border-l border-[#e8dfd0] bg-[#fbf8f1] shadow-[-8px_0_24px_rgba(33,30,25,0.06)]"
      }
      role="dialog"
      aria-label={title}
    >
      <div className="flex items-start justify-between gap-3 border-b border-[#e8dfd0]/80 px-5 py-4">
        <div className="min-w-0">
          <p className="font-display text-xl text-ink">{title}</p>
          {subtitle ? <p className="mt-1 text-xs font-medium text-muted">{subtitle}</p> : null}
        </div>
        <button
          type="button"
          onClick={closePanel}
          aria-label="Close panel"
          className="grid h-10 w-10 place-items-center rounded-xl text-ink hover:bg-white"
        >
          <X size={18} />
        </button>
      </div>
      <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
      {fullHref ? (
        <div className="border-t border-[#e8dfd0]/80 px-5 py-4">
          <Link
            href={fullHref}
            onClick={closePanel}
            className="inline-flex min-h-11 items-center text-sm font-semibold text-sageDark"
          >
            {fullLabel} →
          </Link>
        </div>
      ) : null}
    </aside>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="border-b border-[#e8dfd0]/60 py-3">
      <p className="text-xs text-muted">{label}</p>
      <p className="mt-1 text-sm font-semibold text-ink">{value}</p>
    </div>
  );
}

export function OwnerSidePanels() {
  const { panel, closePanel } = useOwnerPanel();
  const input = useOwnerAnalyticsInput();
  if (!panel.kind || !panel.id) return null;

  if (panel.kind === "product") {
    const product = input.products.find((p) => p.id === panel.id);
    if (!product) return null;
    const units = input.inventoryUnits.filter((u) => u.product_id === product.id);
    const qty = units.reduce((s, u) => s + (Number(u.quantity) || 0), 0);
    const value = units.reduce((s, u) => s + (Number(u.cost_price || 0) * Number(u.quantity || 0)), 0);
    const master = input.itemMasters.find((m) => m.id === product.item_master_id);
    const supplier = input.parties.find((p) => p.id === product.supplier_id);
    const last = units[0]?.received_date || product.updated_at;
    const aged = daysBetween(last) ?? 0;
    return (
      <PanelShell
        title={product.title}
        subtitle={product.business_product_code || product.id}
        fullHref={`/products/${product.id}`}
        fullLabel="View full Product Passport"
      >
        <Fact label="Stock" value={`${qty} pcs`} />
        <Fact label="Value" value={formatOwnerInr(value, { compact: false })} />
        <Fact label="Category" value={product.category || "—"} />
        <Fact label="Colour" value={master?.colour || product.color_note || "—"} />
        <Fact label="Material" value={master?.fabric || "—"} />
        <Fact label="Supplier" value={supplier?.name || "—"} />
        <Fact label="Location" value={product.current_location_id || "—"} />
        <Fact label="Last movement" value={last ? new Date(last).toLocaleDateString("en-IN") : "—"} />
        {aged >= 90 ? <Fact label="Status" value={`Slow moving · ${aged} days`} /> : null}
        <div className="mt-4 flex flex-wrap gap-3 text-sm font-semibold text-sageDark">
          <Link href={`/transfer?from=owner&productIds=${encodeURIComponent(product.id)}`} onClick={closePanel}>
            Create transfer →
          </Link>
          <Link href={`/owner/ask?q=${encodeURIComponent(`Why hasn't ${product.title} moved?`)}&product=${product.id}`}>
            Ask about this →
          </Link>
        </div>
      </PanelShell>
    );
  }

  if (panel.kind === "customer") {
    const passport = input.customerPassports.find((c) => c.id === panel.id || c.customer_id === panel.id);
    const party = input.parties.find((p) => p.id === panel.id || p.id === passport?.customer_id);
    const name = passport?.display_name || party?.name || "Customer";
    const sales = input.saleEntries.filter(
      (s) => s.customer_passport_id === panel.id || s.customer_id === panel.id || s.customer_id === passport?.customer_id,
    );
    const total = sales.reduce((sum, s) => sum + (Number(s.total) || 0), 0);
    const last = sales.map((s) => s.sale_date).sort().at(-1);
    const fullId = passport?.id || panel.id;
    return (
      <PanelShell title={name} subtitle={passport?.primary_phone || party?.phone || undefined} fullHref={`/sales/customers/${fullId}`} fullLabel="View full Customer Passport">
        <Fact label="Purchase value" value={formatOwnerInr(total, { compact: false })} />
        <Fact label="Orders" value={String(sales.length)} />
        <Fact label="Last purchase" value={last ? new Date(last).toLocaleDateString("en-IN") : "—"} />
        {passport?.preferred_categories?.length ? (
          <Fact label="Preferred categories" value={passport.preferred_categories.join(", ")} />
        ) : null}
      </PanelShell>
    );
  }

  if (panel.kind === "supplier" || panel.kind === "worker") {
    const party = input.parties.find((p) => p.id === panel.id);
    if (!party) return null;
    const isSupplier = party.party_type === "supplier";
    const purchases = input.purchases.filter((p) => p.supplier_id === party.id);
    const purchaseTotal = purchases.reduce((s, p) => s + (Number(p.total) || 0), 0);
    const jobs = input.jobs.filter((j) => j.assigned_party_id === party.id);
    return (
      <PanelShell
        title={party.name}
        subtitle={isSupplier ? "Supplier" : party.party_type.replaceAll("_", " ")}
        fullHref={`/profiles/${party.id}`}
        fullLabel={isSupplier ? "View supplier details" : "View worker details"}
      >
        {isSupplier ? (
          <>
            <Fact label="Purchase value" value={formatOwnerInr(purchaseTotal, { compact: false })} />
            <Fact label="Purchases" value={String(purchases.length)} />
            <Fact label="GSTIN" value={party.gstin || "—"} />
          </>
        ) : (
          <>
            <Fact label="Open / assigned jobs" value={String(jobs.length)} />
            <Fact label="Location" value={party.location || "—"} />
            <Fact label="Phone" value={party.phone || "—"} />
          </>
        )}
        <Fact label="Notes" value={party.notes || "—"} />
      </PanelShell>
    );
  }

  if (panel.kind === "job") {
    const job = input.jobs.find((j) => j.id === panel.id);
    if (!job) return null;
    const product = input.products.find((p) => p.id === job.product_id);
    const party = input.parties.find((p) => p.id === job.assigned_party_id);
    const overdue = job.due_date ? (daysBetween(job.due_date) || 0) : 0;
    return (
      <PanelShell title={product?.title || "Production job"} subtitle={job.id} fullHref="/production" fullLabel="Open production workspace">
        <Fact label="Status" value={String(job.status)} />
        <Fact label="Worker" value={party?.name || "—"} />
        <Fact label="Due" value={job.due_date ? new Date(job.due_date).toLocaleDateString("en-IN") : "—"} />
        {overdue > 0 && !job.completed_at ? <Fact label="Overdue" value={`${overdue} days`} /> : null}
        <Fact label="Stage" value={String(job.stage)} />
      </PanelShell>
    );
  }

  return null;
}

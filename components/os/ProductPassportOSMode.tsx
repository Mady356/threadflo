"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ArrowRight, ArrowUpRight, Barcode, ChevronDown, MapPin, UserRound } from "lucide-react";
import { useOSAccess } from "@/components/os/useOSAccess";
import { useSatvaseekrExperience } from "@/components/os/useSatvaseekrExperience";
import { StatusBadge } from "@/components/os/StatusBadge";
import { getCustomerFacingProductImage } from "@/lib/customerFacingImages";
import { formatStatusLabel } from "@/lib/os-format";
import { canPersonViewField } from "@/lib/person-layout";
import {
  computeSuggestedProductAction,
  deriveProductOSState,
  type ProductOSAction,
  type ProductOSContext,
  type ProductOSRelatedRecords,
} from "@/lib/product-os-actions";
import { useOSStore } from "@/lib/os-store";

function OtherActionsMenu({ actions }: { actions: ProductOSAction[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  if (!actions.length) return null;

  return (
    <div ref={ref} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="inline-flex min-h-12 items-center gap-1.5 rounded-xl bg-card px-4 text-sm font-semibold text-ink ring-1 ring-border/70 hover:bg-surface"
      >
        Other actions <ChevronDown size={14} className={`transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div className="absolute bottom-full right-0 z-50 mb-2 min-w-48 rounded-xl bg-card py-1 shadow-md ring-1 ring-border/80">
          {actions.map((action) => (
            <Link key={action.key} href={action.href} onClick={() => setOpen(false)} className="block px-3.5 py-2 text-sm font-medium text-ink hover:bg-sageSoft">
              {action.label}
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Product Passport in OS mode — opened directly after scan/search with a sticky
 * suggested-action bar. No separate generic action panel.
 */
export function ProductPassportOSMode({ productId, context }: { productId: string; context?: ProductOSContext | null }) {
  const store = useOSStore();
  const access = useOSAccess();
  const { experience } = useSatvaseekrExperience();
  const resolvedContext: ProductOSContext = context || access.context;
  const isSalesContext = resolvedContext === "sales";

  const product = store.products.find((row) => row.id === productId);
  const itemMaster = product?.item_master_id ? store.itemMasters.find((row) => row.id === product.item_master_id) || null : null;

  const relatedRecords: ProductOSRelatedRecords = useMemo(() => ({
    productVersions: store.productVersions,
    inventoryUnits: store.inventoryUnits,
    movements: store.movements,
    jobs: store.jobs,
    jobIssueSlips: store.jobIssueSlips,
    qcRecords: store.qcRecords,
    customerCarts: store.customerCarts,
    customerCartItems: store.customerCartItems,
    media: store.media,
    printQueue: store.printQueue,
    parties: store.parties,
    locations: store.locations,
    purchaseLines: store.purchaseLines,
  }), [store.productVersions, store.inventoryUnits, store.movements, store.jobs, store.jobIssueSlips, store.qcRecords, store.customerCarts, store.customerCartItems, store.media, store.printQueue, store.parties, store.locations, store.purchaseLines]);

  const engine = useMemo(() => product ? computeSuggestedProductAction({
    productPassport: product,
    itemMaster,
    relatedRecords,
    functionAccess: access.functionAccess,
    context: resolvedContext,
  }) : null, [access.functionAccess, itemMaster, product, relatedRecords, resolvedContext]);

  const state = useMemo(() => product ? deriveProductOSState(product, itemMaster, relatedRecords) : null, [itemMaster, product, relatedRecords]);

  if (!product) {
    return (
      <main className="mx-auto max-w-2xl py-16 text-center">
        <p className="font-display text-2xl text-ink">Product not found</p>
        <Link href="/my-work" className="mt-6 inline-flex min-h-11 items-center rounded-full bg-sage px-5 text-sm font-semibold text-white">Back to My Work</Link>
      </main>
    );
  }

  const version = store.productVersions.filter((row) => row.product_passport_id === product.id).sort((a, b) => b.version_number - a.version_number)[0] || null;
  const stage = version?.stage || product.status;
  const productMedia = store.media.filter((row) => row.product_id === product.id);
  const image = isSalesContext
    ? getCustomerFacingProductImage(productMedia).imageUrl
    : (productMedia.find((row) => row.media_type === "image")?.media_url || null);

  const canSeePurchaseRate = access.person ? canPersonViewField(access.person, "purchase_rate") : false;
  const canOpenAnalytics = experience === "analytics" && (access.functionAccess.includes("view_product_ledger") || access.functionAccess.includes("view_analytics"));
  const units = store.inventoryUnits.filter((row) => row.product_id === product.id && !["sold", "written_off"].includes(row.status));
  const availableQuantity = units.reduce((sum, unit) => sum + Number(unit.quantity || 0), 0);
  const sellingPrice = units.map((unit) => Number(unit.selling_price || 0)).find((value) => value > 0) || null;

  const linkedRecord = state?.activeIssueSlip
    ? { label: `Job Issue ${state.activeIssueSlip.slip_number}`, href: `/production/job-receive?issue=${state.activeIssueSlip.id}` }
    : state?.inActiveCart
      ? { label: "Active cart", href: "/sales?view=cart" }
      : state?.hasInvoiceLink && !isSalesContext
        ? { label: "Purchase invoice", href: `/products/${product.id}?tab=purchase` }
        : null;

  const barInset = experience === "analytics" ? "md:left-[var(--satvaseekr-sidebar-width,16rem)]" : "md:left-0";

  return (
    <div className="mx-auto max-w-3xl pb-36">
      <section className="rounded-xl bg-card ring-1 ring-border/80">
        <div className="flex items-start justify-between gap-3 border-b border-border/60 px-4 py-3">
          <div className="min-w-0">
            <h1 className="font-display text-xl text-ink">{product.title}</h1>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {[product.business_product_code, product.barcode_value || product.barcode].filter(Boolean).map((code) => (
                <span key={String(code)} className="rounded bg-surface px-1.5 py-0.5 font-mono text-[11px] font-semibold text-ink">{code}</span>
              ))}
            </div>
          </div>
          <StatusBadge value={String(stage)} />
        </div>

        {image && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={image} alt={product.title} className="h-44 w-full object-cover" />
        )}

        <div className="grid gap-px bg-border/60 sm:grid-cols-3">
          {[
            { icon: Barcode, label: "Stage", value: formatStatusLabel(String(stage)) },
            { icon: MapPin, label: "Location", value: state?.locationName || "—" },
            { icon: UserRound, label: "Holder", value: state?.activeJobPartyName || "Business stock" },
          ].map((tile) => (
            <div key={tile.label} className="bg-card px-3 py-2.5">
              <p className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-[0.08em] text-muted"><tile.icon size={12} />{tile.label}</p>
              <p className="mt-0.5 text-sm font-semibold text-ink">{tile.value}</p>
            </div>
          ))}
        </div>

        <div className="grid gap-px border-t border-border/60 bg-border/60 sm:grid-cols-2">
          <div className="bg-card px-3 py-2.5">
            <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-muted">Stock</p>
            <p className="mt-0.5 text-sm font-semibold text-ink">{availableQuantity > 0 ? `${availableQuantity} ${version?.unit || "pcs"}` : "None"}</p>
          </div>
          <div className="bg-card px-3 py-2.5">
            <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-muted">{isSalesContext ? "Price" : "Supplier code"}</p>
            <p className="mt-0.5 text-sm font-semibold text-ink">
              {isSalesContext
                ? (sellingPrice ? `₹${sellingPrice.toLocaleString("en-IN")}` : "Not set")
                : (product.supplier_item_code || "—")}
            </p>
          </div>
        </div>

        {linkedRecord && (
          <Link href={linkedRecord.href} className="flex items-center justify-between border-t border-border/60 px-4 py-2.5 text-sm font-medium text-ink hover:bg-sageSoft/40">
            {linkedRecord.label} <ArrowUpRight size={14} className="text-muted" />
          </Link>
        )}

        {!isSalesContext && engine && engine.exceptions.length > 0 && (
          <div className="border-t border-border/60 px-4 py-2.5">
            <p className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-[0.08em] text-brass"><AlertTriangle size={12} /> Missing</p>
            <p className="mt-1 text-sm text-ink/85">{engine.exceptions.join(" · ")}</p>
          </div>
        )}

        {canOpenAnalytics && (
          <div className="border-t border-border/60 px-4 py-2.5">
            <Link href={`/products/${product.id}`} className="text-sm font-semibold text-sageDark hover:text-sage">Open analytics view</Link>
          </div>
        )}
      </section>

      {engine && (
        <div className={`fixed bottom-0 left-0 right-0 z-40 border-t border-border/70 bg-paper/95 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur ${barInset}`}>
          <div className="mx-auto flex max-w-3xl flex-wrap items-end gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-[10px] font-semibold uppercase tracking-[0.1em] text-sageDark">Suggested next action</p>
              <p className="text-sm font-semibold text-ink">{engine.suggestedAction?.label || "No action"}</p>
              <p className="text-xs text-muted">{engine.reason}</p>
            </div>
            {engine.suggestedAction && (
              <Link href={engine.suggestedAction.href} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-sage px-4 text-sm font-semibold text-white hover:bg-sageDark">
                {engine.suggestedAction.label} <ArrowRight size={14} />
              </Link>
            )}
            <OtherActionsMenu actions={engine.otherAllowedActions} />
          </div>
        </div>
      )}
    </div>
  );
}

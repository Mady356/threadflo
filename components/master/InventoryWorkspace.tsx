"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRightLeft, Barcode, Camera, PackageSearch, Search } from "lucide-react";
import { BulkActionBar, PassportSelectionToolbar, PassportSelectButton } from "@/components/os/BulkActionBar";
import { InventoryBulkTransferDrawer as SharedInventoryBulkTransferDrawer } from "@/components/inventory/InventoryBulkTransferDrawer";
import { FilterDropdown } from "@/components/os/FilterDropdown";
import { LocationStockCard } from "@/components/os/LocationStockCard";
import { ProductCodeScannerDialog } from "@/components/os/ProductCodeScannerDialog";
import { QuickActionButton } from "@/components/os/QuickActionButton";
import { SoftCard } from "@/components/os/SoftCard";
import { StatusBadge } from "@/components/os/StatusBadge";
import { getProductLabelCodes } from "@/lib/product-labels";
import { searchProductPassports, type ProductPassportSearchData } from "@/lib/product-search";
import { getBulkActionsForSelectedPassports } from "@/lib/bulk-actions";
import { formatHumanLabel, formatStatusLabel } from "@/lib/os-format";
import { useOSStore } from "@/lib/os-store";

type InventoryView = "overview" | "stock" | "wip" | "movements" | "passport";
type PassportFilter = "all" | "fabrics" | "wip" | "ready" | "movements" | "sold" | "needs_review";

const filterLabels: Record<PassportFilter, string> = {
  all: "All Stock",
  fabrics: "Fabrics / Raw Material",
  wip: "WIP",
  ready: "Finished Goods",
  movements: "Recently Moved",
  sold: "Sold / returned",
  needs_review: "Damaged / Needs Review",
};

const inventoryFilterOptions = (Object.keys(filterLabels) as PassportFilter[]).map((value) => ({
  value,
  label: filterLabels[value],
}));

const productImageUrl = (mediaUrl?: string | null, photoUrl?: string | null) => {
  if (mediaUrl?.startsWith("data:image") || mediaUrl?.startsWith("/uploads") || mediaUrl?.startsWith("http")) return mediaUrl;
  if (photoUrl?.startsWith("data:image") || photoUrl?.startsWith("/uploads") || photoUrl?.startsWith("http")) return photoUrl;
  return null;
};

export function InventoryWorkspace({ view = "passport" }: { view?: InventoryView }) {
  const s = useOSStore();
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [passportFilter, setPassportFilter] = useState<PassportFilter>("all");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectionMode, setSelectionMode] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [bulkStatus, setBulkStatus] = useState("");
  const countAt = (locationId: string) => s.inventoryUnits.filter((unit) => unit.location_id === locationId && !["sold", "written_off"].includes(unit.status)).length;
  const searchData = useMemo<ProductPassportSearchData>(() => ({
    productVersions: s.productVersions,
    parties: s.parties,
    locations: s.locations,
    purchases: s.purchases,
    purchaseLines: s.purchaseLines,
    purchaseLineAllocations: s.purchaseLineAllocations,
    supplierDocuments: s.supplierDocuments,
    inventoryUnits: s.inventoryUnits,
    movements: s.movements,
    jobs: s.jobs,
    qcRecords: s.qcRecords,
    jobIssueSlips: s.jobIssueSlips,
    jobIssueLineItems: s.jobIssueLineItems,
    saleEntries: s.saleEntries,
    saleLines: s.saleLines,
    interactions: s.interactions,
    customerPassports: s.customerPassports,
    customerPreferences: s.customerPreferences,
    visualFingerprints: s.visualFingerprints,
    visualAttributes: s.visualAttributes,
    visualComponents: s.visualComponents,
    media: s.media,
  }), [s]);
  const indexedSearchIds = useMemo(() => new Set(searchProductPassports(s.products, query, {}, "inventory", searchData).map((result) => result.product.id)), [query, s.products, searchData]);
  const productState = useMemo(() => {
    return s.products.map((product) => {
      const versions = s.getProductVersions(product.id);
      const currentVersion = versions.at(-1) || null;
      const units = s.inventoryUnits.filter((unit) => unit.product_id === product.id);
      const jobs = s.jobs.filter((job) => job.product_id === product.id);
      const activeJobs = jobs.filter((job) => !["completed", "cancelled"].includes(job.status));
      const movements = s.movements.filter((movement) => movement.product_id === product.id);
      const location = s.locations.find((loc) => loc.id === currentVersion?.location || loc.id === product.current_location_id || units.some((unit) => unit.location_id === loc.id));
      const supplier = s.parties.find((party) => party.id === product.supplier_id);
      const media = s.media.find((row) => row.product_id === product.id && row.media_type === "image" && row.purpose === "product_photo")
        || s.media.find((row) => row.product_id === product.id && row.media_type === "image");
      const hasReview = units.some((unit) => ["damaged", "written_off"].includes(unit.status)) || s.qcRecords.some((qc) => qc.product_id === product.id && qc.resolution_status === "open");
      return { product, versions, currentVersion, units, jobs, activeJobs, movements, location, supplier, media, hasReview };
    });
  }, [s]);
  const passportProducts = useMemo(() => {
    const q = query.trim().toLowerCase();
    return productState
      .filter(({ product, currentVersion, activeJobs, movements, hasReview }) => {
        if (passportFilter === "fabrics" && !(product.product_type.toLowerCase().includes("fabric") || product.category.toLowerCase().includes("fabric") || currentVersion?.stage === "raw_fabric")) return false;
        if (passportFilter === "wip" && !(activeJobs.length > 0 || product.status === "in_work" || ["dyed_fabric", "embroidered_fabric", "stitched_garment", "correction"].includes(currentVersion?.stage || ""))) return false;
        if (passportFilter === "ready" && !(["ready_for_sale", "finished_good"].includes(currentVersion?.stage || "") || ["ready", "active"].includes(product.status))) return false;
        if (passportFilter === "movements" && movements.length === 0) return false;
        if (passportFilter === "sold" && !(["sold", "returned"].includes(currentVersion?.stage || "") || ["sold", "returned"].includes(product.status))) return false;
        if (passportFilter === "needs_review" && !hasReview) return false;
        if (!q) return true;
        return indexedSearchIds.has(product.id);
      })
      .sort((a, b) => {
        const aTime = new Date(a.currentVersion?.created_at || a.product.updated_at).getTime();
        const bTime = new Date(b.currentVersion?.created_at || b.product.updated_at).getTime();
        return bTime - aTime;
      });
  }, [indexedSearchIds, passportFilter, productState, query]);
  const visibleProducts = useMemo(() => {
    const q = query.trim().toLowerCase();
    return s.products
      .filter((product) => !q || indexedSearchIds.has(product.id))
      .slice(0, 30);
  }, [indexedSearchIds, query, s.products]);
  const selectableIds = useMemo(() => (
    view === "passport" ? passportProducts.map((item) => item.product.id) : visibleProducts.map((product) => product.id)
  ), [passportProducts, view, visibleProducts]);
  const selectedInventoryItems = useMemo(() => selectedIds
    .map((productId) => productState.find((item) => item.product.id === productId))
    .filter(Boolean), [productState, selectedIds]);
  const inventoryBulkContext = useMemo(() => getBulkActionsForSelectedPassports({
    moduleContext: "inventory",
    userRole: s.activeUser.role,
    selectedPassports: selectedInventoryItems.map((item) => ({
      product: item!.product,
      currentVersion: item!.currentVersion,
      inventoryUnit: item!.units[0] || null,
      activeJob: item!.activeJobs[0] || null,
      openQc: item!.hasReview,
    })),
  }), [s.activeUser.role, selectedInventoryItems]);
  const markStockCheck = () => {
    let saved = 0;
    selectedInventoryItems.forEach((item) => {
      const event = s.logEvent({
        entity_type: "product",
        entity_id: item!.product.id,
        event_type: "stock_check_marked",
        actor_user_id: s.activeUser.id,
        source: "inventory_bulk_action",
        raw_payload: { product_id: item!.product.id, quantity: item!.currentVersion?.available_quantity ?? item!.currentVersion?.quantity ?? item!.units[0]?.quantity ?? null },
        normalized_payload: { product_id: item!.product.id, status: "stock_check_marked" },
        notes: "Stock check marked from inventory selection",
      });
      if (event) saved += 1;
    });
    setBulkStatus(saved ? `${saved} stock check${saved === 1 ? "" : "s"} marked.` : "No stock checks were marked.");
    if (saved) clearSelection();
  };
  const toggleSelected = (productId: string) => {
    setSelectionMode(true);
    setSelectedIds((current) => current.includes(productId) ? current.filter((id) => id !== productId) : [...current, productId]);
  };
  const clearSelection = () => {
    setSelectedIds([]);
    setSelectionMode(false);
  };
  const toggleSelectionMode = () => {
    setSelectionMode((current) => {
      if (current) setSelectedIds([]);
      return !current;
    });
  };
  const selectAllVisible = () => {
    setSelectionMode(true);
    setSelectedIds(selectableIds);
  };

  return (
    <div className="space-y-5">
      {view === "passport" && (
        <>
          <section className="rounded-xl bg-white p-2.5 shadow-[0_1px_2px_rgba(33,30,25,0.035)] ring-1 ring-border/70">
            <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
              <label className="flex min-h-10 flex-1 items-center gap-2.5 rounded-lg bg-sageSoft px-3">
                <Search size={18} className="text-ink/40" />
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search stock, passport, barcode, location..."
                  className="w-full bg-transparent text-sm font-medium outline-none placeholder:text-ink/35"
                />
              </label>
              <button
                type="button"
                onClick={() => setScannerOpen(true)}
                className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-white px-3.5 text-sm font-medium text-ink ring-1 ring-border/80 transition hover:bg-surface/30 focus:outline-none focus:ring-2 focus:ring-sage/20"
                aria-label="Scan barcode or QR code"
              >
                <Camera size={16} className="text-sageDark" />
                <span className="hidden md:inline">Scan</span>
              </button>
              <div className="flex items-center gap-2">
                <FilterDropdown
                  label="View"
                  value={passportFilter}
                  options={inventoryFilterOptions}
                  onChange={setPassportFilter}
                />
              </div>
              <Link href="/purchase" className="inline-flex min-h-10 items-center justify-center rounded-lg bg-sage px-4 text-sm font-medium text-white">
                Add item
              </Link>
            </div>
          </section>

          <PassportSelectionToolbar
            active={selectionMode}
            selectedCount={selectedIds.length}
            totalCount={selectableIds.length}
            onToggle={toggleSelectionMode}
            onClear={clearSelection}
            onSelectAll={selectAllVisible}
            label="Select inventory passports"
          />

          {passportProducts.length === 0 ? (
            <SoftCard>
              <div className="flex min-h-40 flex-col items-center justify-center text-center">
                <PackageSearch className="text-ink/25" size={34} />
                <p className="mt-3 text-lg font-semibold text-ink">No matching passports</p>
                <Link href="/purchase" className="mt-4 inline-flex min-h-11 items-center rounded-full bg-sage px-5 text-sm font-semibold text-white">
                  Add first item
                </Link>
              </div>
            </SoftCard>
          ) : (
            <section className="grid gap-3 xl:grid-cols-2">
              {passportProducts.map(({ product, currentVersion, location, supplier, media, hasReview }) => {
                const quantity = currentVersion?.available_quantity ?? currentVersion?.quantity ?? s.inventoryUnits.find((unit) => unit.product_id === product.id)?.quantity ?? 0;
                const unit = currentVersion?.unit || "pcs";
                const stage = currentVersion?.stage || product.status;
                const imageUrl = productImageUrl(media?.media_url, currentVersion?.photo_url);
                const codes = getProductLabelCodes(product);
                const passportHref = `/products/${product.id}?tab=inventory&source=inventory`;
                return (
                  <article
                    key={product.id}
                    role="link"
                    tabIndex={0}
                    onClick={() => {
                      if (!selectionMode) router.push(passportHref);
                    }}
                    onKeyDown={(event) => {
                      if (selectionMode) return;
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        router.push(passportHref);
                      }
                    }}
                    className={`cursor-pointer rounded-xl bg-card p-3 shadow-[0_1px_2px_rgba(33,30,25,0.035)] ring-1 transition hover:bg-surface/10 ${
                      selectedIds.includes(product.id) ? "ring-sage" : "ring-border/70"
                    }`}
                    aria-label={`Open ${product.title} passport`}
                  >
                    <div className="grid gap-3 sm:grid-cols-[76px_minmax(0,1fr)_auto] sm:items-center">
                      <div className="relative h-[72px] w-[72px] overflow-hidden rounded-lg bg-sageSoft ring-1 ring-border/70">
                        {selectionMode && (
                          <div className="absolute right-1 top-1 z-10" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
                            <PassportSelectButton selected={selectedIds.includes(product.id)} onToggle={() => toggleSelected(product.id)} />
                          </div>
                        )}
                        {imageUrl ? (
                          <img src={imageUrl} alt={product.title} className="h-full w-full object-cover" />
                        ) : (
                          <div className="flex h-full w-full flex-col items-center justify-center gap-1 text-center text-[10px] font-medium text-ink/45">
                            <Camera size={15} className="text-ink/30" />
                            Photo needed
                          </div>
                        )}
                      </div>

                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <StatusBadge value={stage} />
                          {hasReview ? <StatusBadge value="needs_review" /> : <StatusBadge value={s.inventoryUnits.find((item) => item.product_id === product.id)?.status || "in_stock"} />}
                        </div>
                        <h2 className="mt-1 truncate text-base font-semibold text-ink">{product.title}</h2>
                        <p className="mt-0.5 text-xs font-medium text-ink/45">
                          {codes.productCode} · {codes.shortCode} · {formatHumanLabel(product.product_type || product.category)}
                        </p>
                        <p className="mt-2 text-sm font-medium text-ink/60">
                          {formatStatusLabel(stage)} · {location?.name || "Location pending"} · {quantity} {unit}
                        </p>
                        <p className="mt-1 text-xs font-medium text-ink/45">{supplier?.name ? `Supplier ${supplier.name}` : "Supplier pending"}</p>
                      </div>

                      <div className="flex flex-row flex-wrap gap-2 sm:flex-col sm:items-stretch" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
                        <Link href={`/production/passport/${product.id}?action=transfer`} className="inline-flex min-h-9 items-center justify-center gap-2 rounded-lg bg-white px-3 text-xs font-medium text-ink ring-1 ring-border/70">
                          <ArrowRightLeft size={14} /> Transfer
                        </Link>
                        <Link href={`/print/barcode/${product.id}`} className="inline-flex min-h-9 items-center justify-center gap-2 rounded-lg bg-white px-3 text-xs font-medium text-ink ring-1 ring-border/70">
                          <Barcode size={14} /> Print
                        </Link>
                      </div>
                    </div>
                  </article>
                );
              })}
            </section>
          )}
        </>
      )}

      {(view === "overview" || view === "stock") && <section className="grid gap-4 lg:grid-cols-2 xl:grid-cols-4">
        {s.locations.map((loc) => (
          <LocationStockCard
            key={loc.id}
            name={loc.name}
            type={formatStatusLabel(loc.location_type)}
            count={countAt(loc.id)}
            movements={s.movements.filter((movement) => movement.from_location_id === loc.id || movement.to_location_id === loc.id).slice(0, 4).map((movement) => `${formatStatusLabel(movement.movement_type)} · ${s.products.find((product) => product.id === movement.product_id)?.title || "Item"}`)}
            warning={loc.location_type === "transit" ? "Check transit" : undefined}
          />
        ))}
      </section>}

      {view === "stock" && (
        <PassportSelectionToolbar
          active={selectionMode}
          selectedCount={selectedIds.length}
          totalCount={selectableIds.length}
          onToggle={toggleSelectionMode}
          onClear={clearSelection}
          onSelectAll={selectAllVisible}
          label="Select inventory passports"
        />
      )}

      {view === "stock" && <SoftCard>
        <div className="mb-3 grid gap-2 sm:grid-cols-[1fr_auto]">
          <label className="flex min-h-11 items-center gap-3 rounded-xl bg-sageSoft px-3.5">
            <Search size={18} className="text-ink/40" />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search inventory by item, barcode, location, status, or note" className="w-full bg-transparent text-sm font-medium outline-none placeholder:text-ink/35" />
          </label>
          <button
            type="button"
            onClick={() => setScannerOpen(true)}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-white px-4 text-sm font-medium text-ink ring-1 ring-border/80 transition hover:bg-surface/30 focus:outline-none focus:ring-2 focus:ring-sage/20"
            aria-label="Scan barcode or QR code"
          >
            <Camera size={17} className="text-sageDark" />
            <span className="hidden md:inline">Scan</span>
          </button>
        </div>

        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {visibleProducts.map((product) => {
            const codes = getProductLabelCodes(product);
            const unit = s.inventoryUnits.find((item) => item.product_id === product.id);
            const location = s.locations.find((loc) => loc.id === product.current_location_id || loc.id === unit?.location_id);
            const version = s.getCurrentProductVersion(product.id);
            const docs = version ? s.getSupplierDocumentsForVersion(version.id) : null;
            const invoiceStatus = docs?.invoices[0]?.purchase.status;
            const documentStatus = invoiceStatus
              ? invoiceStatus === "pending_review" ? "Needs Review" : invoiceStatus === "confirmed" ? "Confirmed" : "Invoice Linked"
              : "Invoice Pending";
            const returnsStatus = docs?.returns.length ? "Return Recorded" : "No Returns";
            const passportHref = `/products/${product.id}?tab=inventory&source=inventory`;
            return (
              <article
                key={product.id}
                role="link"
                tabIndex={0}
                onClick={() => {
                  if (!selectionMode) router.push(passportHref);
                }}
                onKeyDown={(event) => {
                  if (selectionMode) return;
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    router.push(passportHref);
                  }
                }}
                className="cursor-pointer rounded-2xl bg-white p-3 shadow-canopy ring-1 ring-border/70 transition hover:bg-surface/20"
                aria-label={`Open ${product.title} passport`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-ink">{product.title}</p>
                    <p className="mt-1 text-xs font-semibold text-ink/50">{codes.productCode}</p>
                  </div>
                  <StatusBadge value={product.status} />
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <StatusBadge value={documentStatus} />
                  <StatusBadge value={returnsStatus} />
                </div>
                <div className="mt-4 grid grid-cols-2 gap-2 text-xs font-bold text-ink/55">
                  <span>{location?.name || "Location pending"}</span>
                  <span>{version?.available_quantity ?? unit?.quantity ?? 0} {version?.unit || (unit?.quantity === 1 ? "unit" : "units")}</span>
                  <span>{codes.productCode}</span>
                  <span>{formatStatusLabel(version?.stage || product.category)}</span>
                </div>
                <div className="mt-4 grid gap-2 sm:grid-cols-2" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
                  {selectionMode && <PassportSelectButton selected={selectedIds.includes(product.id)} onToggle={() => toggleSelected(product.id)} />}
                  <Link href={`/production/passport/${product.id}?action=transfer`} className="inline-flex min-h-9 items-center justify-center gap-2 rounded-xl bg-sageSoft px-3 text-xs font-medium text-ink ring-1 ring-border/70"><ArrowRightLeft size={15}/>Transfer</Link>
                  <Link href={`/print/barcode/${product.id}`} className="inline-flex min-h-9 items-center justify-center gap-2 rounded-xl bg-sageSoft px-3 text-xs font-medium text-ink ring-1 ring-border/70"><Barcode size={15}/>Print</Link>
                </div>
              </article>
            );
          })}
        </div>
      </SoftCard>}

      <BulkActionBar
        count={selectedIds.length}
        actions={[
          { label: "Transfer", onClick: () => setTransferOpen(true) },
          { label: "Print barcodes", onClick: () => { window.location.href = `/print/barcodes?ids=${encodeURIComponent(selectedIds.join(","))}`; }, tone: "light" },
        ]}
        moreActions={inventoryBulkContext.secondaryActions.some((action) => action.id === "stock_check") ? [
          { label: "Mark Stock Check", onClick: markStockCheck },
        ] : []}
        onClear={clearSelection}
      />
      {bulkStatus && <p className="rounded-2xl bg-white px-4 py-3 text-sm font-medium text-ink/65 shadow-sm ring-1 ring-border/70">{bulkStatus}</p>}

      {transferOpen && (
        <SharedInventoryBulkTransferDrawer
          selectedProductIds={selectedIds}
          onClose={() => setTransferOpen(false)}
          onDone={() => {
            setTransferOpen(false);
            clearSelection();
          }}
        />
      )}

      {view === "overview" && <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {[
          ["Total stock", s.inventoryUnits.reduce((sum, unit) => sum + unit.quantity, 0)],
          ["Ready stock", s.inventoryUnits.filter((unit) => unit.status === "in_stock").length],
          ["WIP", s.jobs.filter((job) => !["completed", "cancelled"].includes(job.status)).length],
          ["In transit", s.inventoryUnits.filter((unit) => unit.status === "transferred").length],
          ["With production partners", s.jobs.filter((job) => ["karigar", "tailor", "dyer", "finishing"].includes(job.stage)).length],
          ["Needs review", s.inventoryUnits.filter((unit) => ["damaged", "written_off"].includes(unit.status)).length + s.qcRecords.filter((qc) => qc.resolution_status === "open").length],
        ].map(([label, value]) => <div key={label} className="rounded-2xl bg-white p-4 shadow-canopy ring-1 ring-border"><p className="text-3xl font-semibold text-ink">{value}</p><p className="mt-1 text-sm font-semibold text-ink/50">{label}</p></div>)}
      </section>}

      {view === "wip" && <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{s.jobs.filter((job) => !["completed", "cancelled"].includes(job.status)).map((job) => {
        const product = s.products.find((item) => item.id === job.product_id);
        return <Link key={job.id} href={`/products/${job.product_id}?tab=production&source=inventory`} className="rounded-[22px] bg-white p-4 shadow-canopy ring-1 ring-border"><StatusBadge value={job.stage} /><p className="mt-3 font-semibold">{product?.title || "WIP product"}</p><p className="mt-1 text-sm font-bold text-ink/55">{s.parties.find((party) => party.id === job.assigned_party_id)?.name || "Assigned"} · {job.due_date || "No due date"}</p><StatusBadge value={job.status} /></Link>;
      })}</section>}

      <ProductCodeScannerDialog
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        title="Scan product QR or barcode"
      />

      {view === "movements" && <section className="space-y-3">
        <div className="flex justify-end">
          <QuickActionButton icon={ArrowRightLeft} href="/production">Create movement</QuickActionButton>
        </div>
        {s.movements.map((movement) => <article key={movement.id} className="rounded-2xl bg-white p-4 shadow-canopy ring-1 ring-border"><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="font-semibold">{s.products.find((product) => product.id === movement.product_id)?.title || "Stock item"}</p><p className="mt-1 text-sm font-bold text-ink/55">{s.locations.find((location) => location.id === movement.from_location_id)?.name || "Source"} → {s.locations.find((location) => location.id === movement.to_location_id)?.name || "Destination"}</p></div><StatusBadge value={movement.movement_type} /></div></article>)}
      </section>}
    </div>
  );
}

function InventoryBulkTransferDrawer({ selectedProductIds, onClose, onDone }: { selectedProductIds: string[]; onClose: () => void; onDone: () => void }) {
  const s = useOSStore();
  const selectedProducts = selectedProductIds.map((id) => s.products.find((product) => product.id === id)).filter(Boolean);
  const [toLocationId, setToLocationId] = useState(s.locations[0]?.id || "");
  const [reason, setReason] = useState("Stock transfer");
  const [quantities, setQuantities] = useState<Record<string, string>>(() => Object.fromEntries(selectedProducts.map((product) => {
    const version = s.getCurrentProductVersion(product!.id);
    const unit = s.inventoryUnits.find((item) => item.product_id === product!.id);
    return [product!.id, String(version?.available_quantity ?? version?.quantity ?? unit?.quantity ?? 1)];
  })));
  const [status, setStatus] = useState("");
  const save = () => {
    if (!toLocationId || !reason.trim()) {
      setStatus("Destination and reason are required.");
      return;
    }
    let saved = 0;
    selectedProducts.forEach((product) => {
      const version = s.getCurrentProductVersion(product!.id);
      const quantity = Number(quantities[product!.id] || 0);
      if (quantity <= 0) return;
      const result = s.createGodownTransferEntry({
        item_code: product!.id,
        from_location_id: version?.location || product!.current_location_id || null,
        to_location_id: toLocationId,
        quantity,
        reason,
      });
      if (result) saved += 1;
    });
    if (!saved) {
      setStatus("Add a quantity for at least one selected item.");
      return;
    }
    setStatus(`${saved} transfer${saved === 1 ? "" : "s"} saved.`);
    onDone();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-sage/40 p-4 md:items-center">
      <div className="w-full max-w-2xl rounded-2xl bg-white p-4 shadow-canopy ring-1 ring-border/70">
        <div className="flex items-center justify-between gap-4">
          <h2 className="text-2xl font-semibold text-ink">Transfer Selected Stock</h2>
          <button onClick={onClose} className="rounded-full bg-sageSoft px-3 py-2 text-xs font-semibold text-ink/60">Close</button>
        </div>
        <div className="mt-4 grid gap-3">
          <select value={toLocationId} onChange={(event) => setToLocationId(event.target.value)} className="min-h-10 rounded-xl bg-sageSoft px-3.5 text-sm font-medium text-ink outline-none">{s.locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select>
          <input value={reason} onChange={(event) => setReason(event.target.value)} className="min-h-10 rounded-xl bg-sageSoft px-3.5 text-sm font-medium text-ink outline-none" />
          {selectedProducts.map((product) => {
            const version = s.getCurrentProductVersion(product!.id);
            const location = s.locations.find((item) => item.id === (version?.location || product!.current_location_id));
            return (
              <label key={product!.id} className="rounded-2xl bg-sageSoft p-3 text-sm font-medium text-ink">
                {product!.title}
                <input type="number" value={quantities[product!.id] || ""} onChange={(event) => setQuantities((current) => ({ ...current, [product!.id]: event.target.value }))} className="mt-2 w-full rounded-xl bg-white px-3 py-2 outline-none" />
                <span className="mt-1 block text-xs text-ink/45">{location?.name || "Location pending"} · {version?.unit || "pcs"}</span>
              </label>
            );
          })}
        </div>
        {status && <p className="mt-4 rounded-2xl bg-sageSoft px-3 py-2 text-sm font-medium text-ink/70">{status}</p>}
        <button onClick={save} className="mt-4 flex min-h-10 w-full items-center justify-center rounded-full bg-sage px-4 text-sm font-medium text-white">Confirm Transfer</button>
      </div>
    </div>
  );
}

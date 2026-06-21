"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ArrowRightLeft, Barcode, Clock3, Layers3, PackageCheck, PackageSearch, Search } from "lucide-react";
import { BulkActionBar, PassportSelectionToolbar, PassportSelectButton } from "@/components/os/BulkActionBar";
import { FilterDropdown } from "@/components/os/FilterDropdown";
import { LocationStockCard } from "@/components/os/LocationStockCard";
import { QuickActionButton } from "@/components/os/QuickActionButton";
import { SoftCard } from "@/components/os/SoftCard";
import { StatusBadge } from "@/components/os/StatusBadge";
import { TextileVisual } from "@/components/TextileVisual";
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

export function InventoryWorkspace({ view = "passport" }: { view?: InventoryView }) {
  const s = useOSStore();
  const [query, setQuery] = useState("");
  const [passportFilter, setPassportFilter] = useState<PassportFilter>("all");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectionMode, setSelectionMode] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const countAt = (locationId: string) => s.inventoryUnits.filter((unit) => unit.location_id === locationId && !["sold", "written_off"].includes(unit.status)).length;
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
      const hasReview = units.some((unit) => ["damaged", "written_off"].includes(unit.status)) || s.qcRecords.some((qc) => qc.product_id === product.id && qc.resolution_status === "open");
      return { product, versions, currentVersion, units, jobs, activeJobs, movements, location, supplier, hasReview };
    });
  }, [s]);
  const passportProducts = useMemo(() => {
    const q = query.trim().toLowerCase();
    return productState
      .filter(({ product, currentVersion, activeJobs, movements, location, supplier, hasReview }) => {
        if (passportFilter === "fabrics" && !(product.product_type.toLowerCase().includes("fabric") || product.category.toLowerCase().includes("fabric") || currentVersion?.stage === "raw_fabric")) return false;
        if (passportFilter === "wip" && !(activeJobs.length > 0 || product.status === "in_work" || ["dyed_fabric", "embroidered_fabric", "stitched_garment", "correction"].includes(currentVersion?.stage || ""))) return false;
        if (passportFilter === "ready" && !(["ready_for_sale", "finished_good"].includes(currentVersion?.stage || "") || ["ready", "active"].includes(product.status))) return false;
        if (passportFilter === "movements" && movements.length === 0) return false;
        if (passportFilter === "sold" && !(["sold", "returned"].includes(currentVersion?.stage || "") || ["sold", "returned"].includes(product.status))) return false;
        if (passportFilter === "needs_review" && !hasReview) return false;
        if (!q) return true;
        return [
          product.title,
          product.id,
          product.barcode,
          product.palki_sku,
          product.category,
          product.product_type,
          product.status,
          product.color_note,
          currentVersion?.stage,
          currentVersion?.name,
          location?.name,
          supplier?.name,
        ].some((value) => String(value || "").toLowerCase().includes(q));
      })
      .sort((a, b) => {
        const aTime = new Date(a.currentVersion?.created_at || a.product.updated_at).getTime();
        const bTime = new Date(b.currentVersion?.created_at || b.product.updated_at).getTime();
        return bTime - aTime;
      });
  }, [passportFilter, productState, query]);
  const visibleProducts = useMemo(() => {
    const q = query.trim().toLowerCase();
    return s.products
      .filter((product) => {
        if (!q) return true;
        const location = s.locations.find((loc) => loc.id === product.current_location_id)?.name || "";
        return [product.title, product.id, product.barcode, product.palki_sku, product.category, product.status, product.color_note, location].some((value) => String(value || "").toLowerCase().includes(q));
      })
      .slice(0, 30);
  }, [query, s.locations, s.products]);
  const selectableIds = useMemo(() => (
    view === "passport" ? passportProducts.map((item) => item.product.id) : visibleProducts.map((product) => product.id)
  ), [passportProducts, view, visibleProducts]);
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
          <SoftCard>
            <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
              <label className="flex min-h-14 flex-1 items-center gap-3 rounded-2xl bg-mist px-4">
                <Search size={18} className="text-ink/40" />
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search stock, passport, barcode, location..."
                  className="w-full bg-transparent text-sm font-bold outline-none placeholder:text-ink/35"
                />
              </label>
              <Link href="/purchase" className="inline-flex min-h-14 items-center justify-center rounded-2xl bg-ink px-5 text-sm font-black text-white">
                Add item
              </Link>
            </div>

            <div className="mt-4 max-w-sm">
              <FilterDropdown
                label="View"
                value={passportFilter}
                options={inventoryFilterOptions}
                onChange={setPassportFilter}
              />
            </div>
          </SoftCard>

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
                <p className="mt-3 text-lg font-black text-ink">No matching passports</p>
                <Link href="/purchase" className="mt-4 inline-flex min-h-11 items-center rounded-full bg-ink px-5 text-sm font-black text-white">
                  Add first item
                </Link>
              </div>
            </SoftCard>
          ) : (
            <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {passportProducts.map(({ product, currentVersion, versions, activeJobs, movements, location, supplier, hasReview }) => {
                const quantity = currentVersion?.available_quantity ?? currentVersion?.quantity ?? s.inventoryUnits.find((unit) => unit.product_id === product.id)?.quantity ?? 0;
                const unit = currentVersion?.unit || "pcs";
                const stage = currentVersion?.stage || product.status;
                const accentColor = product.color_note.toLowerCase().includes("blue")
                  ? "Peacock teal"
                  : product.color_note.toLowerCase().includes("rani") || product.color_note.toLowerCase().includes("pink")
                    ? "Rani pink"
                    : product.color_note.toLowerCase().includes("green")
                      ? "Mehendi green"
                      : "Ivory gold";
                return (
                  <article
                    key={product.id}
                    className={`group overflow-hidden rounded-[28px] bg-white shadow-satva ring-1 transition hover:-translate-y-0.5 hover:shadow-soft ${
                      selectedIds.includes(product.id) ? "ring-ink" : "ring-ink/8"
                    }`}
                  >
                    <div className="relative aspect-[4/3] overflow-hidden bg-mist">
                      {selectionMode && (
                        <div className="absolute right-3 top-3 z-10">
                          <PassportSelectButton selected={selectedIds.includes(product.id)} onToggle={() => toggleSelected(product.id)} />
                        </div>
                      )}
                      <TextileVisual title={product.title} color={accentColor} category={formatStatusLabel(stage)} />
                      <div className="absolute left-3 top-3 flex flex-wrap gap-2">
                        <StatusBadge value={stage} />
                        {hasReview && <StatusBadge value="needs_review" />}
                      </div>
                    </div>
                    <div className="space-y-4 p-4">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <h2 className="truncate text-xl font-black text-ink">{product.title}</h2>
                          <p className="mt-1 text-sm font-bold text-ink/45">{product.barcode || product.palki_sku || product.id}</p>
                        </div>
                        <Link href={`/products/${product.id}?tab=inventory`} className="inline-flex min-h-10 shrink-0 items-center justify-center rounded-full bg-ink px-3 text-xs font-black text-white">
                          Open
                        </Link>
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-sm font-black text-ink/60">
                        <span className="rounded-2xl bg-mist px-3 py-2">{quantity} {unit}</span>
                        <span className="rounded-2xl bg-mist px-3 py-2">{location?.name || "Location pending"}</span>
                        <span className="rounded-2xl bg-mist px-3 py-2">{formatHumanLabel(product.category)}</span>
                        <span className="rounded-2xl bg-mist px-3 py-2">{supplier?.name || "Supplier pending"}</span>
                      </div>

                      <div className="grid grid-cols-3 gap-2">
                        <div className="rounded-2xl bg-white p-3 text-center ring-1 ring-ink/8">
                          <Layers3 className="mx-auto text-seekr" size={18} />
                          <p className="mt-1 text-lg font-black text-ink">{versions.length}</p>
                          <p className="text-[11px] font-black uppercase text-ink/35">Stages</p>
                        </div>
                        <div className="rounded-2xl bg-white p-3 text-center ring-1 ring-ink/8">
                          <Clock3 className="mx-auto text-watch" size={18} />
                          <p className="mt-1 text-lg font-black text-ink">{activeJobs.length}</p>
                          <p className="text-[11px] font-black uppercase text-ink/35">Work</p>
                        </div>
                        <div className="rounded-2xl bg-white p-3 text-center ring-1 ring-ink/8">
                          <PackageCheck className="mx-auto text-healthy" size={18} />
                          <p className="mt-1 text-lg font-black text-ink">{movements.length}</p>
                          <p className="text-[11px] font-black uppercase text-ink/35">Moves</p>
                        </div>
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

      {(view === "stock" || view === "passport") && <SoftCard>
        <label className="mb-4 flex min-h-14 items-center gap-3 rounded-2xl bg-mist px-4">
          <Search size={18} className="text-ink/40" />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={view === "passport" ? "Search product passport by item, barcode, supplier, note..." : "Search inventory by item, barcode, location, status, or note"} className="w-full bg-transparent text-sm font-bold outline-none placeholder:text-ink/35" />
        </label>

        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {visibleProducts.map((product) => {
            const unit = s.inventoryUnits.find((item) => item.product_id === product.id);
            const location = s.locations.find((loc) => loc.id === product.current_location_id || loc.id === unit?.location_id);
            const version = s.getCurrentProductVersion(product.id);
            const docs = version ? s.getSupplierDocumentsForVersion(version.id) : null;
            const invoiceStatus = docs?.invoices[0]?.purchase.status;
            const documentStatus = invoiceStatus
              ? invoiceStatus === "pending_review" ? "Needs Review" : invoiceStatus === "confirmed" ? "Confirmed" : "Invoice Linked"
              : "Invoice Pending";
            const returnsStatus = docs?.returns.length ? "Return Recorded" : "No Returns";
            return (
              <article key={product.id} className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-ink/8">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-black text-ink">{product.title}</p>
                    <p className="mt-1 text-xs font-semibold text-ink/50">{product.id}</p>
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
                  <span>{product.barcode || product.palki_sku || "Code pending"}</span>
                  <span>{formatStatusLabel(version?.stage || product.category)}</span>
                </div>
                <div className="mt-4 grid gap-2 sm:grid-cols-3">
                  {selectionMode && <PassportSelectButton selected={selectedIds.includes(product.id)} onToggle={() => toggleSelected(product.id)} />}
                  <Link href={`/products/${product.id}?tab=inventory`} className="inline-flex min-h-10 items-center justify-center rounded-xl bg-mist px-3 text-xs font-black text-ink">Open Passport</Link>
                  <Link href={`/production/passport/${product.id}?action=transfer`} className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-mist px-3 text-xs font-black text-ink"><ArrowRightLeft size={15}/>Transfer</Link>
                  <Link href={`/print/barcode-labels/${product.id}`} className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-mist px-3 text-xs font-black text-ink"><Barcode size={15}/>Print</Link>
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
        onClear={clearSelection}
      />

      {transferOpen && (
        <InventoryBulkTransferDrawer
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
        ].map(([label, value]) => <div key={label} className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><p className="text-3xl font-black text-ink">{value}</p><p className="mt-1 text-sm font-black text-ink/50">{label}</p></div>)}
      </section>}

      {view === "wip" && <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{s.jobs.filter((job) => !["completed", "cancelled"].includes(job.status)).map((job) => {
        const product = s.products.find((item) => item.id === job.product_id);
        return <Link key={job.id} href={`/products/${job.product_id}?tab=production`} className="rounded-[22px] bg-white p-4 shadow-satva ring-1 ring-ink/5"><StatusBadge value={job.stage} /><p className="mt-3 font-black">{product?.title || "WIP product"}</p><p className="mt-1 text-sm font-bold text-ink/55">{s.parties.find((party) => party.id === job.assigned_party_id)?.name || "Assigned"} · {job.due_date || "No due date"}</p><StatusBadge value={job.status} /></Link>;
      })}</section>}

      {view === "movements" && <section className="space-y-3">
        <div className="flex justify-end">
          <QuickActionButton icon={ArrowRightLeft} href="/production">Create movement</QuickActionButton>
        </div>
        {s.movements.map((movement) => <article key={movement.id} className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="font-black">{s.products.find((product) => product.id === movement.product_id)?.title || "Stock item"}</p><p className="mt-1 text-sm font-bold text-ink/55">{s.locations.find((location) => location.id === movement.from_location_id)?.name || "Source"} → {s.locations.find((location) => location.id === movement.to_location_id)?.name || "Destination"}</p></div><StatusBadge value={movement.movement_type} /></div></article>)}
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
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-ink/40 p-4 md:items-center">
      <div className="w-full max-w-2xl rounded-[28px] bg-white p-5 shadow-satva ring-1 ring-ink/10">
        <div className="flex items-center justify-between gap-4">
          <h2 className="text-2xl font-black text-ink">Transfer Selected Stock</h2>
          <button onClick={onClose} className="rounded-full bg-mist px-3 py-2 text-xs font-black text-ink/60">Close</button>
        </div>
        <div className="mt-5 grid gap-3">
          <select value={toLocationId} onChange={(event) => setToLocationId(event.target.value)} className="min-h-12 rounded-2xl bg-mist px-4 text-sm font-black text-ink outline-none">{s.locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select>
          <input value={reason} onChange={(event) => setReason(event.target.value)} className="min-h-12 rounded-2xl bg-mist px-4 text-sm font-black text-ink outline-none" />
          {selectedProducts.map((product) => {
            const version = s.getCurrentProductVersion(product!.id);
            const location = s.locations.find((item) => item.id === (version?.location || product!.current_location_id));
            return (
              <label key={product!.id} className="rounded-2xl bg-mist p-3 text-sm font-black text-ink">
                {product!.title}
                <input type="number" value={quantities[product!.id] || ""} onChange={(event) => setQuantities((current) => ({ ...current, [product!.id]: event.target.value }))} className="mt-2 w-full rounded-xl bg-white px-3 py-2 outline-none" />
                <span className="mt-1 block text-xs text-ink/45">{location?.name || "Location pending"} · {version?.unit || "pcs"}</span>
              </label>
            );
          })}
        </div>
        {status && <p className="mt-4 rounded-2xl bg-mist px-4 py-3 text-sm font-black text-ink/70">{status}</p>}
        <button onClick={save} className="mt-5 flex min-h-12 w-full items-center justify-center rounded-full bg-ink px-5 text-sm font-black text-white">Confirm Transfer</button>
      </div>
    </div>
  );
}

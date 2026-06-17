"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ArrowRight, ArrowRightLeft, Barcode, Clock3, Layers3, PackageCheck, PackageSearch, Search, Send } from "lucide-react";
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
  all: "All passports",
  fabrics: "Fabrics",
  wip: "Work in progress",
  ready: "Ready to sell",
  movements: "Recently moved",
  sold: "Sold / returned",
  needs_review: "Needs review",
};

export function InventoryWorkspace({ view = "passport" }: { view?: InventoryView }) {
  const s = useOSStore();
  const [query, setQuery] = useState("");
  const [passportFilter, setPassportFilter] = useState<PassportFilter>("all");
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
  const filterCounts = useMemo<Record<PassportFilter, number>>(() => {
    return {
      all: productState.length,
      fabrics: productState.filter(({ product, currentVersion }) => product.product_type.toLowerCase().includes("fabric") || product.category.toLowerCase().includes("fabric") || currentVersion?.stage === "raw_fabric").length,
      wip: productState.filter(({ activeJobs, currentVersion, product }) => activeJobs.length > 0 || product.status === "in_work" || ["dyed_fabric", "embroidered_fabric", "stitched_garment", "correction"].includes(currentVersion?.stage || "")).length,
      ready: productState.filter(({ currentVersion, product }) => ["ready_for_sale", "finished_good"].includes(currentVersion?.stage || "") || ["ready", "active"].includes(product.status)).length,
      movements: productState.filter(({ movements }) => movements.length > 0).length,
      sold: productState.filter(({ currentVersion, product }) => ["sold", "returned"].includes(currentVersion?.stage || "") || ["sold", "returned"].includes(product.status)).length,
      needs_review: productState.filter(({ hasReview }) => hasReview).length,
    };
  }, [productState]);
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
                  placeholder="Search item, barcode, fabric, supplier, location..."
                  className="w-full bg-transparent text-sm font-bold outline-none placeholder:text-ink/35"
                />
              </label>
              <Link href="/purchase/inventory-master" className="inline-flex min-h-14 items-center justify-center rounded-2xl bg-ink px-5 text-sm font-black text-white">
                Add item
              </Link>
            </div>

            <div className="mt-4 flex gap-2 overflow-x-auto pb-1">
              {(Object.keys(filterLabels) as PassportFilter[]).map((key) => (
                <button
                  key={key}
                  onClick={() => setPassportFilter(key)}
                  className={`inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full px-4 text-sm font-black ring-1 transition ${
                    passportFilter === key ? "bg-ink text-white ring-ink" : "bg-white text-ink ring-ink/10"
                  }`}
                >
                  {filterLabels[key]}
                  <span className={`rounded-full px-2 py-0.5 text-xs ${passportFilter === key ? "bg-white/15 text-white" : "bg-mist text-ink/55"}`}>{filterCounts[key]}</span>
                </button>
              ))}
            </div>
          </SoftCard>

          {passportProducts.length === 0 ? (
            <SoftCard>
              <div className="flex min-h-40 flex-col items-center justify-center text-center">
                <PackageSearch className="text-ink/25" size={34} />
                <p className="mt-3 text-lg font-black text-ink">No matching passports</p>
                <Link href="/purchase/inventory-master" className="mt-4 inline-flex min-h-11 items-center rounded-full bg-ink px-5 text-sm font-black text-white">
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
                  <Link
                    key={product.id}
                    href={`/products/${product.id}`}
                    className="group overflow-hidden rounded-[28px] bg-white shadow-satva ring-1 ring-ink/8 transition hover:-translate-y-0.5 hover:shadow-soft"
                  >
                    <div className="relative aspect-[4/3] overflow-hidden bg-mist">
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
                        <ArrowRight className="mt-1 shrink-0 text-ink/25 transition group-hover:translate-x-1 group-hover:text-ink" size={20} />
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
                  </Link>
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
                <div className="mt-4 grid gap-2 sm:grid-cols-4">
                  <Link href={`/products/${product.id}`} className="inline-flex min-h-10 items-center justify-center rounded-xl bg-mist px-3 text-xs font-black text-ink">Open Passport</Link>
                  <Link href={`/production/job-issue?product=${product.id}&version=${version?.id || ""}`} className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-ink px-3 text-xs font-black text-white"><Send size={15}/>Issue</Link>
                  <Link href={`/production/godown-transfer?product=${product.id}`} className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-mist px-3 text-xs font-black text-ink"><ArrowRightLeft size={15}/>Transfer</Link>
                  <Link href={`/print/barcode-labels/${product.id}`} className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-mist px-3 text-xs font-black text-ink"><Barcode size={15}/>Print</Link>
                </div>
              </article>
            );
          })}
        </div>
      </SoftCard>}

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
        return <Link key={job.id} href={`/products/${job.product_id}`} className="rounded-[22px] bg-white p-4 shadow-satva ring-1 ring-ink/5"><StatusBadge value={job.stage} /><p className="mt-3 font-black">{product?.title || "WIP product"}</p><p className="mt-1 text-sm font-bold text-ink/55">{s.parties.find((party) => party.id === job.assigned_party_id)?.name || "Assigned"} · {job.due_date || "No due date"}</p><StatusBadge value={job.status} /></Link>;
      })}</section>}

      {view === "movements" && <section className="space-y-3">
        <div className="flex justify-end">
          <QuickActionButton icon={ArrowRightLeft} href="/production/godown-transfer">Create movement</QuickActionButton>
        </div>
        {s.movements.map((movement) => <article key={movement.id} className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="font-black">{s.products.find((product) => product.id === movement.product_id)?.title || "Stock item"}</p><p className="mt-1 text-sm font-bold text-ink/55">{s.locations.find((location) => location.id === movement.from_location_id)?.name || "Source"} → {s.locations.find((location) => location.id === movement.to_location_id)?.name || "Destination"}</p></div><StatusBadge value={movement.movement_type} /></div></article>)}
      </section>}
    </div>
  );
}

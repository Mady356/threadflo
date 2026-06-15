"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ArrowRightLeft, Search } from "lucide-react";
import { LocationStockCard } from "@/components/os/LocationStockCard";
import { QuickActionButton } from "@/components/os/QuickActionButton";
import { SoftCard } from "@/components/os/SoftCard";
import { StatusBadge } from "@/components/os/StatusBadge";
import { formatHumanLabel, formatStatusLabel } from "@/lib/os-format";
import { useOSStore } from "@/lib/os-store";

type InventoryView = "overview" | "stock" | "wip" | "movements" | "passport";

export function InventoryWorkspace({ view = "overview" }: { view?: InventoryView }) {
  const s = useOSStore();
  const [query, setQuery] = useState("");
  const countAt = (locationId: string) => s.inventoryUnits.filter((unit) => unit.location_id === locationId && !["sold", "written_off"].includes(unit.status)).length;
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
            const components = s.components.filter((component) => component.product_id === product.id);
            return (
              <Link key={product.id} href={`/products/${product.id}`} className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-ink/8 transition hover:-translate-y-0.5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-black text-ink">{product.title}</p>
                    <p className="mt-1 text-xs font-semibold text-ink/50">{product.id}</p>
                  </div>
                  <StatusBadge value={product.status} />
                </div>
                <div className="mt-4 grid grid-cols-2 gap-2 text-xs font-bold text-ink/55">
                  <span>{location?.name || "Location pending"}</span>
                  <span>{unit?.quantity || 0} {unit?.quantity === 1 ? "unit" : "units"}</span>
                  <span>{product.barcode || product.palki_sku || "Code pending"}</span>
                  <span>{components.length ? `${components.length} component(s)` : formatHumanLabel(product.category)}</span>
                </div>
              </Link>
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
          <QuickActionButton icon={ArrowRightLeft} onClick={() => s.moveInventory(s.products[0]?.id, "transfer")}>Create movement</QuickActionButton>
        </div>
        {s.movements.map((movement) => <article key={movement.id} className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="font-black">{s.products.find((product) => product.id === movement.product_id)?.title || "Stock item"}</p><p className="mt-1 text-sm font-bold text-ink/55">{s.locations.find((location) => location.id === movement.from_location_id)?.name || "Source"} → {s.locations.find((location) => location.id === movement.to_location_id)?.name || "Destination"}</p></div><StatusBadge value={movement.movement_type} /></div></article>)}
      </section>}
    </div>
  );
}

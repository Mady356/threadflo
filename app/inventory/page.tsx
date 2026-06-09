"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowRightLeft, MapPinned } from "lucide-react";
import { LocationStockCard } from "@/components/os/LocationStockCard";
import { QuickActionButton } from "@/components/os/QuickActionButton";
import { StatusBadge } from "@/components/os/StatusBadge";
import { WorkspaceHeader } from "@/components/os/WorkspaceHeader";
import { formatHumanLabel, formatStatusLabel } from "@/lib/os-format";
import { useOSStore } from "@/lib/os-store";

const tabs = ["all", "fabrics", "wip", "finished", "components", "movement", "passport", "analysis"] as const;
type InventoryTab = typeof tabs[number];
const tabLabels: Record<InventoryTab, string> = {
  all: "All Inventory",
  fabrics: "Fabrics",
  wip: "WIP",
  finished: "Finished Goods",
  components: "Components / Sets",
  movement: "Stock Movement",
  passport: "Product Passport",
  analysis: "Analysis",
};

export default function InventoryPage() {
  const s = useOSStore();
  const [tab, setTab] = useState<InventoryTab>("all");
  const countAt = (loc: string) => s.inventoryUnits.filter((u) => u.location_id === loc && !["sold","written_off"].includes(u.status)).length;
  useEffect(() => {
    const value = new URLSearchParams(window.location.search).get("tab") as InventoryTab | null;
    if (value && tabs.includes(value)) setTab(value);
  }, []);
  const changeTab = (next: InventoryTab) => {
    setTab(next);
    window.history.replaceState(null, "", `/inventory?tab=${next}`);
  };

  return <div>
    <WorkspaceHeader title="Inventory" purpose="Full physical stock truth: fabrics, WIP, finished goods, components, movements, and product passports." icon={MapPinned} metrics={[
      { label: "All Stock", value: s.inventoryUnits.length, tone: "active" },
      { label: "WIP", value: s.jobs.filter((j) => !["completed","cancelled"].includes(j.status)).length, tone: "warning" },
      { label: "Finished", value: s.products.filter((p) => ["in_stock","ready","transferred"].includes(p.status)).length, tone: "success" },
      { label: "Movements", value: s.movements.length, tone: "neutral" },
      { label: "Write-offs", value: s.inventoryUnits.filter((u) => u.status === "written_off").length, tone: "danger" }
    ]} action={<QuickActionButton icon={ArrowRightLeft} onClick={() => s.moveInventory(s.products[0]?.id, "transfer")}>Create movement</QuickActionButton>}/>
    <div className="mb-4 flex flex-wrap gap-2">{tabs.map((x) => <button key={x} onClick={() => changeTab(x)} className={(tab === x ? "bg-ink text-white" : "bg-white text-ink ring-1 ring-ink/10") + " min-h-10 rounded-full px-4 text-sm font-black"}>{tabLabels[x]}</button>)}</div>

    {tab === "all" && <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-4">{s.locations.map((loc) => <LocationStockCard key={loc.id} name={loc.name} type={formatStatusLabel(loc.location_type)} count={countAt(loc.id)} movements={s.movements.filter((m) => m.from_location_id === loc.id || m.to_location_id === loc.id).map((m) => formatStatusLabel(m.movement_type) + " · " + s.products.find((p) => p.id === m.product_id)?.title)} warning={loc.location_type === "transit" ? "Check transit" : undefined}/>)}</div>}
    {tab === "fabrics" && <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{s.products.filter((p) => p.category.includes("fabric") || p.color_note.includes("fabric") || p.title.toLowerCase().includes("chanderi")).map((p) => <div key={p.id} className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><StatusBadge value="fabric" /><p className="mt-3 font-black">{p.title}</p><p className="text-sm text-ink/55">Supplier {s.parties.find((x) => x.id === p.supplier_id)?.name} · linked products/designs</p></div>)}</section>}
    {tab === "wip" && <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{s.jobs.filter((j) => !["completed","cancelled"].includes(j.status)).map((j) => <div key={j.id} className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><StatusBadge value={j.stage} /><p className="mt-3 font-black">{s.products.find((p) => p.id === j.product_id)?.title}</p><p className="text-sm text-ink/55">{s.parties.find((p) => p.id === j.assigned_party_id)?.name} · due {j.due_date || "not set"}</p></div>)}</section>}
    {tab === "finished" && <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{s.products.filter((p) => ["in_stock","ready","transferred"].includes(p.status)).map((p) => <div key={p.id} className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><StatusBadge value={p.status} /><p className="mt-3 font-black">{p.title}</p><p className="text-sm text-ink/55">SKU {p.palki_sku || p.barcode || "pending"} · {s.locations.find((l) => l.id === p.current_location_id)?.name}</p></div>)}</section>}
    {tab === "components" && <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">{s.components.map((c) => <div key={c.id} className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><StatusBadge value={c.status} /><p className="mt-3 font-black">{formatHumanLabel(c.component_type)}</p><p className="text-sm text-ink/55">{s.products.find((p) => p.id === c.product_id)?.title} · {c.notes}</p></div>)}</section>}
    {tab === "movement" && <section className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><h3 className="mb-3 text-xl font-black">Stock Movement</h3><div className="space-y-3">{s.movements.map((m) => <div key={m.id} className="grid gap-2 rounded-lg bg-mist p-3 md:grid-cols-[1fr_auto]"><div><p className="font-black">{s.products.find((p) => p.id === m.product_id)?.title}</p><p className="text-sm text-ink/60">{s.locations.find((l) => l.id === m.from_location_id)?.name || "Supplier"} to {s.locations.find((l) => l.id === m.to_location_id)?.name || "Customer"}</p></div><StatusBadge value={m.movement_type}/></div>)}</div></section>}
    {tab === "passport" && <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">{s.products.map((p) => <Link key={p.id} href={`/products/${p.id}`} className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><StatusBadge value="product passport" /><p className="mt-3 font-black">{p.title}</p><p className="text-sm text-ink/55">Open complete life story</p></Link>)}</section>}
    {tab === "analysis" && <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">{["Stock by location", "Dead stock", "WIP aging", "Ghost stock warnings"].map((x) => <div key={x} className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><p className="font-black">{x}</p><p className="mt-2 text-sm text-ink/55">Analysis grows from movements and stock checks.</p></div>)}</section>}
  </div>;
}

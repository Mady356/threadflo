"use client";
import Link from "next/link";
import { PackageSearch, Search } from "lucide-react";
import { StatusBadge } from "@/components/os/StatusBadge";
import { WorkspaceHeader } from "@/components/os/WorkspaceHeader";
import { TextileVisual } from "@/components/TextileVisual";
import { useOSStore } from "@/lib/os-store";
const chips = ["All", "In Stock", "In Work", "Ready", "Sold", "Needs Review", "Dead Stock"];
export default function ProductsPage() {
  const s = useOSStore();
  return <div><WorkspaceHeader title="Products" purpose="Product universe and complete life story: photos, journey, stock, work, sales, finance, and context." icon={PackageSearch} metrics={[
    { label: "Products", value: s.products.length, tone: "active" },
    { label: "In Stock", value: s.products.filter((p)=>p.status.includes("stock")).length, tone: "success" },
    { label: "In Work", value: s.jobs.filter((j)=>!["completed","cancelled"].includes(j.status)).length, tone: "warning" },
    { label: "Needs Photos", value: s.products.filter((p)=>!s.media.some((m)=>m.product_id===p.id)).length, tone: "danger" },
  ]}/>
    <section className="mb-4 rounded-2xl bg-white p-3 shadow-soft ring-1 ring-ink/10"><div className="flex items-center gap-3"><Search className="text-ink/40"/><input placeholder="Search product, SKU, party, color, notes..." className="min-h-12 w-full bg-transparent text-lg outline-none"/></div><div className="mt-3 flex flex-wrap gap-2">{chips.map((chip)=><button key={chip} className="rounded-full bg-mist px-3 py-2 text-xs font-black text-ink/65">{chip}</button>)}</div></section>
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{s.products.map((p)=><Link key={p.id} href={`/products/${p.id}`} className="overflow-hidden rounded-2xl bg-white shadow-soft ring-1 ring-ink/10 transition hover:-translate-y-0.5 hover:shadow-lg"><div className="relative aspect-[5/4]"><TextileVisual title={p.title} color={p.color_note.includes("blue") ? "Peacock teal" : p.color_note.includes("rani") ? "Rani pink" : "Ivory gold"} category={p.category}/></div><div className="space-y-2 p-4"><p className="font-black">{p.title}</p><p className="text-sm text-ink/60">{s.companyEntities.find((e)=>e.id===p.current_entity_id)?.name} · {p.palki_sku || p.barcode || "SKU pending"}</p><div className="flex flex-wrap gap-2"><StatusBadge value={p.status}/>{s.jobs.some((j)=>j.product_id===p.id && j.status!=="completed") && <StatusBadge value="in work"/>}{!s.media.some((m)=>m.product_id===p.id) && <StatusBadge value="add photo"/>}</div></div></Link>)}</div>
  </div>;
}

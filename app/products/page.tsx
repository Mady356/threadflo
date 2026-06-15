"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ArrowRight, Search } from "lucide-react";
import { SoftCard } from "@/components/os/SoftCard";
import { StatusBadge } from "@/components/os/StatusBadge";
import { TextileVisual } from "@/components/TextileVisual";
import { buildFlowItems, FLOW_STAGES } from "@/lib/flow";
import { formatHumanLabel } from "@/lib/os-format";
import { useOSStore } from "@/lib/os-store";
import { canViewField } from "@/lib/persona";

const filters = ["All", "Needs Review", "In Stock", "In Work", "Ready", "Sales", "Closed"] as const;
type Filter = typeof filters[number];

export default function ProductsPage() {
  const s = useOSStore();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("All");
  const flowItems = buildFlowItems(s);
  const showMoney = canViewField(s.activeUser.role, "margin");
  const productFlow = new Map(flowItems.filter((item) => item.productId).map((item) => [item.productId, item]));
  const products = useMemo(() => {
    const q = query.trim().toLowerCase();
    return s.products
      .filter((product) => {
        const flow = productFlow.get(product.id);
        const stageLabel = flow ? FLOW_STAGES.find((stage) => stage.id === flow.stage)?.label || flow.stage : "";
        const location = s.locations.find((loc) => loc.id === product.current_location_id)?.name || "";
        const supplier = s.parties.find((party) => party.id === product.supplier_id)?.name || "";
        const matchesQuery = !q || [product.title, product.id, product.category, product.product_type, product.color_note, product.price_band, product.barcode, product.palki_sku, stageLabel, location, supplier].some((value) => String(value || "").toLowerCase().includes(q));
        if (!matchesQuery) return false;
        if (filter === "All") return true;
        if (filter === "Needs Review") return flow?.stage === "review" || Boolean(flow?.blockedReason);
        if (filter === "In Stock") return flow?.stage === "inventory";
        if (filter === "In Work") return ["work_issue", "work_receive", "quality_check"].includes(flow?.stage || "");
        if (filter === "Ready") return flow?.stage === "finished_goods";
        if (filter === "Sales") return flow?.stage === "sales";
        if (filter === "Closed") return flow?.stage === "closed";
        return true;
      })
      .slice(0, 48);
  }, [filter, productFlow, query, s.locations, s.parties, s.products]);

  return (
    <div className="space-y-5">
      <SoftCard>
        <div className="mb-4 grid gap-3 lg:grid-cols-[1fr_auto]">
          <label className="flex min-h-14 items-center gap-3 rounded-2xl bg-mist px-4">
            <Search size={18} className="text-ink/40" />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search blue chanderi, barcode, supplier, karigar, location, or note" className="w-full bg-transparent text-sm font-bold outline-none placeholder:text-ink/35" />
          </label>
          <Link href="/purchase/inventory-master" className="inline-flex min-h-14 items-center justify-center gap-2 rounded-2xl bg-ink px-5 text-sm font-black text-white">
            Add product <ArrowRight size={15} />
          </Link>
        </div>
        <div className="flex gap-2 overflow-x-auto pb-1">
          {filters.map((item) => (
            <button key={item} onClick={() => setFilter(item)} className={`whitespace-nowrap rounded-full px-4 py-2 text-sm font-black ${filter === item ? "bg-ink text-white" : "bg-white text-ink ring-1 ring-ink/10"}`}>
              {item}
            </button>
          ))}
        </div>
      </SoftCard>

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {products.map((product) => {
          const flow = productFlow.get(product.id);
          const stage = flow ? FLOW_STAGES.find((item) => item.id === flow.stage) : null;
          const location = s.locations.find((loc) => loc.id === product.current_location_id);
          const components = s.components.filter((component) => component.product_id === product.id);
          const unit = s.inventoryUnits.find((item) => item.product_id === product.id);
          const margin = unit?.selling_price && unit.cost_price ? unit.selling_price - unit.cost_price : null;
          return (
            <Link key={product.id} href={`/products/${product.id}`} className="overflow-hidden rounded-[24px] bg-white shadow-satva ring-1 ring-ink/5 transition hover:-translate-y-0.5">
              <div className="relative aspect-[4/5] bg-mist">
                <TextileVisual title={product.title} color={product.color_note.includes("blue") ? "Peacock teal" : product.color_note.includes("rani") ? "Rani pink" : "Ivory gold"} category={product.category} />
                {flow?.blockedReason && <span className="absolute left-3 top-3 rounded-full bg-urgent px-3 py-1 text-xs font-black text-white">{flow.blockedReason}</span>}
              </div>
              <div className="space-y-3 p-4">
                <div>
                  <p className="line-clamp-1 font-black text-ink">{product.title}</p>
                  <p className="mt-1 text-xs font-semibold text-ink/50">{product.id}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <StatusBadge value={stage?.label || product.status} />
                  <StatusBadge value={product.category} />
                </div>
                <div className="grid grid-cols-2 gap-2 text-xs font-bold text-ink/55">
                  <span>{location?.name || "Location pending"}</span>
                  <span>{product.price_band}</span>
                  <span>{product.barcode || product.palki_sku || "Code pending"}</span>
                  <span>{components.length ? `${components.length} component(s)` : formatHumanLabel(product.product_type)}</span>
                  {showMoney && <><span>Cost Rs {(unit?.cost_price || 0).toLocaleString("en-IN")}</span><span>Sell Rs {(unit?.selling_price || 0).toLocaleString("en-IN")}</span><span className={margin && margin > 0 ? "text-healthy" : "text-urgent"}>Margin Rs {(margin || 0).toLocaleString("en-IN")}</span></>}
                </div>
              </div>
            </Link>
          );
        })}
      </section>
    </div>
  );
}

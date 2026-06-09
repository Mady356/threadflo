"use client";

import { useEffect, useState } from "react";
import { RotateCcw, Search, ShoppingBag, SlidersHorizontal } from "lucide-react";
import { DetailDrawer } from "@/components/os/DetailDrawer";
import { EmptyState } from "@/components/os/EmptyState";
import { QuickActionButton } from "@/components/os/QuickActionButton";
import { StatusBadge } from "@/components/os/StatusBadge";
import { TextileVisual } from "@/components/TextileVisual";
import { WorkspaceHeader } from "@/components/os/WorkspaceHeader";
import { formatHumanLabel } from "@/lib/os-format";
import { useOSStore } from "@/lib/os-store";

const tabs = ["catalogue", "record", "alterations", "returns", "discount", "feedback", "analysis"] as const;
type SalesTab = typeof tabs[number];
const reasons = ["too heavy", "too light", "color mismatch", "too expensive", "fabric expectation mismatch", "blouse/dupatta mismatch", "family rejected", "other"];

export default function SalesPage() {
  const s = useOSStore();
  const [tab, setTab] = useState<SalesTab>("catalogue");
  const [q, setQ] = useState("");
  const [saleProduct, setSaleProduct] = useState<string | null>(null);
  const [reason, setReason] = useState(reasons[0]);
  const products = s.products.filter((p) => p.status !== "sold" && [p.title, p.category, p.color_note, p.price_band].join(" ").toLowerCase().includes(q.toLowerCase()));
  const active = s.products.find((p) => p.id === saleProduct);

  useEffect(() => {
    const value = new URLSearchParams(window.location.search).get("tab") as SalesTab | null;
    if (value && tabs.includes(value)) setTab(value);
  }, []);
  const changeTab = (next: SalesTab) => {
    setTab(next);
    window.history.replaceState(null, "", `/sales?tab=${next}`);
  };

  return (
    <div>
      <WorkspaceHeader title="Sales" purpose="Catalogue, sale entry, customer feedback, alterations, returns, and discount approval." icon={ShoppingBag} metrics={[
        { label: "Catalogue", value: products.length, tone: "success" },
        { label: "Shown", value: s.interactions.filter((i) => i.interaction_type === "shown").length, tone: "active" },
        { label: "Disliked", value: s.interactions.filter((i) => i.interaction_type === "rejected").length, tone: "danger" },
        { label: "Sold", value: s.interactions.filter((i) => i.interaction_type === "sold").length, tone: "success" },
        { label: "Alterations", value: s.alterationRequests.length, tone: "warning" },
      ]} />
      <div className="mb-4 flex flex-wrap gap-2">{tabs.map((x) => <button key={x} onClick={() => changeTab(x)} className={(tab === x ? "bg-ink text-white" : "bg-white text-ink ring-1 ring-ink/10") + " min-h-10 rounded-full px-4 text-sm font-black"}>{x === "catalogue" ? "Catalogue" : x === "record" ? "Record Sale" : x === "alterations" ? "Alterations / Customization" : x === "returns" ? "Sales Returns" : x === "discount" ? "Discount Approval" : x === "feedback" ? "Customer Feedback" : "Analysis"}</button>)}</div>

      {(tab === "catalogue" || tab === "record") && <section>
        <div className="mb-4 rounded-2xl bg-white p-3 shadow-satva ring-1 ring-ink/5">
          <div className="flex items-center gap-3"><Search className="text-ink/40" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search product type, color, occasion, fabric, location..." className="min-h-12 w-full bg-transparent text-lg outline-none" /><SlidersHorizontal className="text-ink/35" /></div>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{products.map((p) => <article key={p.id} className="overflow-hidden rounded-2xl bg-white shadow-satva ring-1 ring-ink/5">
          <div className="relative aspect-[4/5]"><TextileVisual title={p.title} color={p.color_note.includes("blue") ? "Peacock teal" : p.color_note.includes("rani") ? "Rani pink" : "Ivory gold"} category={p.category} /></div>
          <div className="space-y-3 p-4"><div><p className="font-black">{p.title}</p><p className="text-sm text-ink/60">{p.price_band} · {s.locations.find((l) => l.id === p.current_location_id)?.name}</p></div><StatusBadge value={p.status} /><div className="grid grid-cols-3 gap-2"><button onClick={() => s.addInteraction(p.id, "shown")} className="rounded-md bg-white p-2 text-xs font-black ring-1 ring-ink/10">Shown</button><button onClick={() => s.addInteraction(p.id, "liked")} className="rounded-md bg-white p-2 text-xs font-black ring-1 ring-ink/10">Liked</button><button onClick={() => s.addInteraction(p.id, "asked_similar")} className="rounded-md bg-white p-2 text-xs font-black ring-1 ring-ink/10">Similar</button><button onClick={() => s.addInteraction(p.id, "rejected", reason)} className="rounded-md bg-clay p-2 text-xs font-black text-white">Disliked</button><button onClick={() => setSaleProduct(p.id)} className="rounded-md bg-ink p-2 text-xs font-black text-white">Add to cart</button><button onClick={() => setSaleProduct(p.id)} className="rounded-md bg-leaf p-2 text-xs font-black text-white">Sold</button></div></div>
        </article>)}</div>
      </section>}

      {tab === "alterations" && <section className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><div className="flex items-center justify-between"><h3 className="text-xl font-black">Alterations / Customization</h3><QuickActionButton onClick={() => s.createAlterationRequest()}>Create alteration</QuickActionButton></div><div className="mt-4 grid gap-3 md:grid-cols-2">{s.alterationRequests.map((a) => <div key={a.id} className="rounded-2xl bg-mist p-3"><StatusBadge value={a.status} /><p className="mt-2 font-black">{s.products.find((p) => p.id === a.product_id)?.title}</p><p className="text-sm text-ink/55">{formatHumanLabel(a.charging_decision)} · {a.instructions}</p></div>)}</div></section>}
      {tab === "returns" && <section className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><h3 className="text-xl font-black">Sales Returns</h3><p className="mt-1 text-sm text-ink/55">Return reason, condition photo, refund/exchange, inventory status, and accounting impact.</p><div className="mt-4"><QuickActionButton icon={RotateCcw} tone="light">Create return</QuickActionButton></div></section>}
      {tab === "discount" && <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{s.saleEntries.map((sale) => <div key={sale.id} className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><StatusBadge value={sale.discount_total > 0 ? "needs approval" : "clear"} /><p className="mt-3 font-black">{sale.invoice_number || "Draft sale"}</p><p className="text-sm text-ink/55">Discount Rs {sale.discount_total} · Total Rs {sale.total}</p></div>)}</section>}
      {tab === "feedback" && <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{s.interactions.map((i) => <div key={i.id} className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><StatusBadge value={i.interaction_type} /><p className="mt-3 font-black">{s.products.find((p) => p.id === i.product_id)?.title}</p><p className="text-sm text-ink/55">{i.reason || i.occasion || "Customer interaction"}</p></div>)}</section>}
      {tab === "analysis" && <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">{["Sell-through by attribute", "Dead stock by age", "Revenue by time period", "Average transaction value", "Salesperson conversion", "Discount frequency", "Occasion mix", "Supplier to sale traceability"].map((x) => <div key={x} className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><p className="font-black">{x}</p><p className="mt-2 text-sm text-ink/55">Photo-first analysis grows from catalogue, sale, customer, and product lineage actions.</p></div>)}</section>}
      {tab !== "catalogue" && tab !== "record" && products.length === 0 && <EmptyState title="No matching sales items" body="Catalogue items appear when finished goods are in stock." />}

      <DetailDrawer open={!!active} title="Record Sale" onClose={() => setSaleProduct(null)}>{active && <div className="space-y-4"><div className="rounded-xl bg-white p-4 shadow-satva ring-1 ring-ink/10"><p className="text-xl font-black">{active.title}</p><p className="text-sm text-ink/60">Item code, customer, age, occasion, amount paid, GST, alteration notes, and print options.</p><div className="mt-3 grid gap-2 md:grid-cols-2"><input className="rounded-md bg-mist p-3" defaultValue="1" /><input className="rounded-md bg-mist p-3" defaultValue="0 discount" /><input className="rounded-md bg-mist p-3" placeholder="Amount paid" /><input className="rounded-md bg-mist p-3" placeholder="Age range optional" /><input className="rounded-md bg-mist p-3" placeholder="Occasion" /><input className="rounded-md bg-mist p-3" placeholder="Alteration / customization notes" /></div><select value={reason} onChange={(e) => setReason(e.target.value)} className="mt-3 w-full rounded-md bg-mist p-3">{reasons.map((r) => <option key={r}>{r}</option>)}</select><div className="mt-3 flex flex-wrap gap-2">{["E-invoice option", "E-way bill option", "Print sale invoice"].map((x) => <span key={x} className="rounded-full bg-mist px-3 py-2 text-xs font-black text-ink/60">{x}</span>)}</div></div><QuickActionButton onClick={() => { s.addInteraction(active.id, "sold"); setSaleProduct(null); }} tone="success">Confirm sale</QuickActionButton></div>}</DetailDrawer>
    </div>
  );
}

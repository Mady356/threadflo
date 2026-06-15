"use client";
import { useOSStore } from "@/lib/os-store";
export default function SalesAnalysisPage() {
  const s = useOSStore();
  const shown = s.interactions.filter((item) => item.interaction_type === "shown").length;
  const sold = s.interactions.filter((item) => item.interaction_type === "sold").length + s.saleEntries.filter((sale) => sale.status === "confirmed").length;
  const rejected = s.interactions.filter((item) => item.interaction_type === "rejected").length;
  return <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">{[
    ["Shown", shown],
    ["Sold", sold],
    ["Rejected", rejected],
    ["Conversion", shown ? `${Math.round((sold / shown) * 100)}%` : "0%"],
    ["Wedding occasions", s.interactions.filter((item) => item.occasion === "wedding").length],
    ["Alterations", s.alterationRequests.length],
  ].map(([label, value]) => <div key={label} className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><p className="text-3xl font-black text-ink">{value}</p><p className="mt-1 text-sm font-black text-ink/50">{label}</p></div>)}</section>;
}

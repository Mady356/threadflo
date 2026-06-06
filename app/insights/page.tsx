"use client";
import Link from "next/link";
import { BarChart3 } from "lucide-react";
import { ModuleHero } from "@/components/os/ModuleHero";
import { TextileVisual } from "@/components/TextileVisual";
import { useOSStore } from "@/lib/os-store";
function Gallery({ title, products, reason }: { title: string; products: any[]; reason: (p:any)=>string }) {
  return <section className="rounded-xl bg-white p-4 shadow-soft ring-1 ring-ink/10"><h3 className="mb-3 font-black">{title}</h3><div className="grid grid-cols-2 gap-3">{products.slice(0,4).map((p)=><Link key={p.id} href={"/products/" + p.id} className="overflow-hidden rounded-lg bg-mist"><div className="relative aspect-square"><TextileVisual title={p.title} color={p.color_note?.includes("blue")?"Peacock teal":"Rani pink"} category={p.category}/></div><div className="p-2"><p className="text-xs font-black">{p.title}</p><p className="text-[11px] text-ink/55">{reason(p)}</p></div></Link>)}</div></section>
}
export default function InsightsPage(){
  const s=useOSStore();
  const rejected=s.interactions.filter((i)=>i.interaction_type==="rejected").map((i)=>s.products.find((p)=>p.id===i.product_id)).filter(Boolean) as any[];
  return <div><ModuleHero title="Insights" purpose="Show pictures first, numbers second. Investigate through the product life story." icon={BarChart3} metrics={[{label:"Products",value:s.products.length,tone:"active"},{label:"QC Issues",value:s.qcRecords.length,tone:"danger"},{label:"Rejected",value:rejected.length,tone:"warning"},{label:"In Production",value:s.jobs.length,tone:"active"}]}/><div className="grid gap-4 lg:grid-cols-3"><Gallery title="Dead Stock / Not Sold" products={s.products.filter((p)=>!s.interactions.some((i)=>i.product_id===p.id&&i.interaction_type==="sold"))} reason={(p)=>p.status}/><Gallery title="Sold This Month" products={s.products.filter((p)=>s.interactions.some((i)=>i.product_id===p.id&&i.interaction_type==="sold"))} reason={()=>"sold"}/><Gallery title="High Rejection" products={rejected} reason={(p)=>s.interactions.find((i)=>i.product_id===p.id&&i.interaction_type==="rejected")?.reason || "rejected"}/><Gallery title="By Supplier" products={s.products} reason={(p)=>s.parties.find((x)=>x.id===p.supplier_id)?.name || "supplier"}/><Gallery title="By Karigar" products={s.products.filter((p)=>s.jobs.some((j)=>j.product_id===p.id))} reason={(p)=>s.parties.find((x)=>x.id===s.jobs.find((j)=>j.product_id===p.id)?.assigned_party_id)?.name || "jobwork"}/><Gallery title="QC Issues" products={s.products.filter((p)=>s.qcRecords.some((q)=>q.product_id===p.id))} reason={()=>"QC open"}/></div></div>
}

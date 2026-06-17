"use client";
import { use, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Camera, PackagePlus, Send, ShoppingBag } from "lucide-react";
import { ActivityTimeline } from "@/components/os/ActivityTimeline";
import { ProductJourneyTimeline } from "@/components/os/ProductJourneyTimeline";
import { ProductPhotoStrip } from "@/components/os/ProductPhotoStrip";
import { QuickActionButton } from "@/components/os/QuickActionButton";
import { StatusBadge } from "@/components/os/StatusBadge";
import { ContextThread } from "@/components/os/ContextThread";
import { LegacyLookupPanel } from "@/components/os/LegacyLookupPanel";
import { TextileVisual } from "@/components/TextileVisual";
import { formatStatusLabel } from "@/lib/os-format";
import { useOSStore } from "@/lib/os-store";
import { canPerformAction, canViewField, getDefaultRouteForRole, isMakerRole } from "@/lib/persona";
const tabs = ["Journey","Photos & Evidence","Components","Production","Inventory","Sales & Customer","Accounting","Activity"] as const;
export default function ProductPassport({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params); const s = useOSStore(); const p = s.products.find((x)=>x.id===id); const [tab,setTab] = useState<(typeof tabs)[number]>("Journey");
  const makerPartyId = s.activeUser.external_party_id;
  const assignedJobs = useMemo(() => {
    const productJobs = s.jobs.filter((j) => j.product_id === id);
    if (!isMakerRole(s.activeUser.role)) return productJobs;
    return productJobs.filter((job) => job.assigned_party_id === makerPartyId);
  }, [s.jobs, s.activeUser.role, makerPartyId, id]);
  const makerCanView = !isMakerRole(s.activeUser.role) || assignedJobs.length > 0;
  const visibleTabs = (isMakerRole(s.activeUser.role)
    ? ["Journey", "Photos & Evidence", "Production"]
    : s.activeUser.role === "warehouse"
      ? ["Journey", "Photos & Evidence", "Components", "Production", "Inventory"]
      : s.activeUser.role === "salesperson"
        ? ["Journey", "Photos & Evidence", "Inventory", "Sales & Customer"]
        : s.activeUser.role === "accounts"
          ? ["Journey", "Inventory", "Accounting"]
          : tabs.filter((x) => x !== "Activity" || ["owner", "admin"].includes(s.activeUser.role))) as Array<(typeof tabs)[number]>;
  const showCosts = canViewField(s.activeUser.role, "jobwork_cost");
  const productAccounting = s.accounting.filter((row) => row.related_entity_id === p?.id && row.related_entity_type === "product");
  useEffect(() => {
    if (!visibleTabs.includes(tab)) setTab("Journey");
  }, [s.activeUser.role]);
  if (!p) return <p>Product not found</p>;
  if (!makerCanView) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <p className="font-display text-2xl text-ink">Not in your work</p>
        <p className="mt-2 text-sm text-ink/55">This product is not assigned to you.</p>
        <Link href={getDefaultRouteForRole(s.activeUser.role)} className="mt-6 inline-flex min-h-11 items-center rounded-full bg-ink px-5 text-sm font-black text-white">
          Back to work
        </Link>
      </div>
    );
  }
  const entity = (eid?: string | null) => s.companyEntities.find((e)=>e.id===eid)?.name || "None";
  const location = (lid?: string | null) => s.locations.find((l)=>l.id===lid)?.name || "No Location";
  const media = s.media.filter((m)=>m.product_id===p.id); const jobs = assignedJobs; const movements = s.movements.filter((m)=>m.product_id===p.id);
  const versions = s.getProductVersions(p.id);
  const currentVersion = versions.at(-1) || null;
  return <div><Link href={s.activeUser.role === "warehouse" ? "/stock" : s.activeUser.role === "salesperson" ? "/catalogue" : "/inventory"} className="mb-4 inline-block text-sm font-black text-ink/55">Back</Link><section className="mb-5 grid gap-5 lg:grid-cols-[420px_1fr]"><div className="overflow-hidden rounded-2xl bg-white shadow-soft ring-1 ring-ink/10"><div className="relative aspect-[4/5]"><TextileVisual title={p.title} color={p.color_note.includes("blue")?"Peacock teal":p.color_note.includes("rani")?"Rani pink":"Ivory gold"} category={p.category}/></div></div><div className="rounded-2xl bg-ink p-5 text-white shadow-soft"><StatusBadge value={p.status}/><h2 className="mt-4 text-3xl font-black">{p.title}</h2><p className="mt-2 text-white/70">{p.id} · {entity(p.current_entity_id)} · {location(currentVersion?.location || p.current_location_id)} · {p.palki_sku || p.barcode || "SKU pending"}</p>{currentVersion && <p className="mt-2 text-sm font-black text-white/70">{formatStatusLabel(currentVersion.stage)} · {currentVersion.available_quantity ?? currentVersion.quantity} {currentVersion.unit}</p>}<div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4"><div><p className="text-2xl font-black">{media.length}</p><p className="text-xs text-white/55">Evidence</p></div><div><p className="text-2xl font-black">{jobs.length}</p><p className="text-xs text-white/55">Jobs</p></div><div><p className="text-2xl font-black">{movements.length}</p><p className="text-xs text-white/55">Movements</p></div>{canViewField(s.activeUser.role, "customer_sales") && <div><p className="text-2xl font-black">{s.interactions.filter((i)=>i.product_id===p.id).length}</p><p className="text-xs text-white/55">Customer Events</p></div>}</div><div className="mt-5 flex flex-wrap gap-2">{canPerformAction(s.activeUser.role, "transfer") && <QuickActionButton icon={PackagePlus} tone="light" href={`/production/godown-transfer?product=${p.id}`}>Move Stock</QuickActionButton>}{canPerformAction(s.activeUser.role, "issue") && <Link href={`/production/job-issue?product=${p.id}&version=${currentVersion?.id || ""}`} className="inline-flex min-h-10 items-center justify-center gap-2 rounded-md bg-white px-3 text-sm font-black text-ink shadow-sm ring-1 ring-ink/10"><Send size={16}/>Issue to Work</Link>}{canPerformAction(s.activeUser.role, "show_product") && <QuickActionButton icon={ShoppingBag} tone="success" onClick={()=>s.addInteraction(p.id,"shown")}>Mark Shown</QuickActionButton>}{!isMakerRole(s.activeUser.role) && <QuickActionButton icon={Camera} tone="light" onClick={()=>s.addPhotoEvidence({product_id:p.id,purpose:"product_photo",uploaded_by:s.activeUser.id})}>Add Photo</QuickActionButton>}</div></div></section><div className="mb-4 grid grid-cols-2 gap-2 md:grid-cols-4 lg:grid-cols-8">{visibleTabs.map((x)=><button key={x} onClick={()=>setTab(x)} className={(tab===x ? "bg-ink text-white" : "bg-white text-ink ring-1 ring-ink/10") + " min-h-11 rounded-md px-2 text-sm font-black"}>{x}</button>)}</div><section className="rounded-2xl bg-white p-4 shadow-soft ring-1 ring-ink/10">
  {tab==="Journey" && <div className="space-y-4"><div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{versions.map((version)=><article key={version.id} className="rounded-xl bg-mist p-4"><div className="flex items-start justify-between gap-3"><div><p className="font-black">{formatStatusLabel(version.stage)}</p><p className="mt-1 text-sm font-bold text-ink/55">{location(version.location)} · {version.quantity} {version.unit}</p></div><StatusBadge value={`v${version.version_number}`}/></div><p className="mt-3 text-sm text-ink/55">{version.notes || version.name}</p>{version.source_version_id && <p className="mt-2 text-xs font-black text-ink/40">From {version.source_version_id}</p>}</article>)}</div><ProductJourneyTimeline items={["Raw Fabric","Dyed","Karigar Work","Stitching","Finished","Ready for Sale","Sold / Return"].map((label)=>({label,status:versions.some((version)=>formatStatusLabel(version.stage).toLowerCase().includes(label.split(" ")[0].toLowerCase()))?"done":"pending",meta:""}))}/></div>}
  {tab==="Photos & Evidence" && <ProductPhotoStrip media={media} onAdd={()=>s.addPhotoEvidence({product_id:p.id,purpose:"other",uploaded_by:s.activeUser.id})}/>}
  {tab==="Components" && <div className="grid gap-3 md:grid-cols-3">{s.components.filter((c)=>c.product_id===p.id).map((c)=><article key={c.id} className="rounded-xl bg-mist p-4"><p className="text-xl font-black">{formatStatusLabel(c.component_type)}</p><StatusBadge value={c.status}/><p className="mt-2 text-sm text-ink/60">{c.notes}</p><button onClick={()=>s.addPhotoEvidence({product_id:p.id,component_id:c.id,purpose:"product_photo",uploaded_by:s.activeUser.id,notes:`Photo linked to ${formatStatusLabel(c.component_type)}`})} className="mt-4 rounded-md bg-white px-3 py-2 text-sm font-black ring-1 ring-ink/10">Link photo</button></article>)}</div>}
  {tab==="Production" && <div className="space-y-3">{jobs.map((j)=><article key={j.id} className="rounded-xl bg-mist p-4"><div className="flex items-start justify-between"><div><p className="font-black">{formatStatusLabel(j.stage)}</p><p className="text-sm text-ink/60">{s.parties.find((x)=>x.id===j.assigned_party_id)?.name}{showCosts ? ` · quoted Rs ${j.quoted_rate || 0} · agreed Rs ${j.agreed_rate || 0}` : ""}</p></div><StatusBadge value={j.status}/></div></article>)}</div>}
  {tab==="Inventory" && <div className="grid gap-3 md:grid-cols-2">{s.inventoryUnits.filter((u)=>u.product_id===p.id).map((u)=><article key={u.id} className="rounded-xl bg-mist p-4"><p className="font-black">{u.sku}</p><p className="text-sm text-ink/60">{entity(u.company_entity_id)} · {location(u.location_id)}</p><StatusBadge value={u.status}/></article>)}{movements.map((m)=><article key={m.id} className="rounded-xl bg-white p-4 ring-1 ring-ink/10"><p className="font-black">{formatStatusLabel(m.movement_type)}</p><p className="text-sm text-ink/60">{location(m.from_location_id)} → {location(m.to_location_id)}</p></article>)}</div>}
  {tab==="Sales & Customer" && <div className="space-y-3">{s.interactions.filter((i)=>i.product_id===p.id).map((i)=><article key={i.id} className="rounded-xl bg-mist p-4"><p className="font-black">{formatStatusLabel(i.interaction_type)}</p><p className="text-sm text-ink/60">{i.reason || i.notes || "Captured from catalogue"} · {i.occasion}</p></article>)}</div>}
  {tab==="Accounting" && <div className="space-y-3">{productAccounting.map((a)=><article key={a.id} className="rounded-xl bg-mist p-4"><p className="font-black">{formatStatusLabel(a.transaction_type)}</p><p className="text-sm text-ink/60">Rs {a.amount.toLocaleString("en-IN")} · {a.export_status}</p></article>)}{!productAccounting.length && <p className="text-sm font-semibold text-ink/45">No accounting rows for this product yet.</p>}</div>}
  {tab==="Activity" && <div className="grid gap-4 xl:grid-cols-2"><ContextThread productId={p.id} title="Product Thread" /><ActivityTimeline items={s.activity.filter((a)=>a.entity_id===p.id).concat(s.activity.slice(0,3))}/>{["owner","admin"].includes(s.activeUser.role) && <LegacyLookupPanel productId={p.id} />}</div>}
  </section></div>;
}

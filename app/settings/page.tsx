"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Settings } from "lucide-react";
import { ContextThread } from "@/components/os/ContextThread";
import { EcosystemCard } from "@/components/os/EcosystemCard";
import { SoftCard } from "@/components/os/SoftCard";
import { StatusBadge } from "@/components/os/StatusBadge";
import { WorkspaceHeader } from "@/components/os/WorkspaceHeader";
import { usePhase } from "@/lib/phase-context";
import { useOSStore } from "@/lib/os-store";
import { filterTabs } from "@/lib/role-access";

const tabs = ["business", "entities", "locations", "users", "permissions", "categories", "supplier_rules", "price_rules", "barcode_rules", "gst", "legacy", "phase", "internal"] as const;
type SettingsTab = typeof tabs[number];
const tabLabels: Record<SettingsTab, string> = {
  business: "Business Setup",
  entities: "Entities / Stores",
  locations: "Locations / Godowns",
  users: "Users & Roles",
  permissions: "Permissions",
  categories: "Product Categories",
  supplier_rules: "Supplier Code Rules",
  price_rules: "Price Code Rules",
  barcode_rules: "Barcode Rules",
  gst: "GST / HSN Lookup",
  legacy: "Legacy Import",
  phase: "Phase / Demo Mode",
  internal: "Internal Tools",
};

export default function SettingsPage() {
  const s = useOSStore();
  const { isInternalMode } = usePhase();
  const [tab, setTab] = useState<SettingsTab>("business");
  const roleTabs = filterTabs(s.activeUser.role, "settings", tabs) as SettingsTab[];
  const visibleTabs = roleTabs.filter((x) => x !== "internal" || isInternalMode);
  useEffect(() => {
    const value = new URLSearchParams(window.location.search).get("tab") as SettingsTab | null;
    if (value && visibleTabs.includes(value)) setTab(value);
    else if (!visibleTabs.includes(tab)) setTab(visibleTabs[0] || "business");
  }, [s.activeUser.role, isInternalMode]);

  return <div>
    <WorkspaceHeader title="Settings" purpose="Business setup, entities, roles, coding rules, GST lookup, legacy import, and pilot/demo mode." icon={Settings} metrics={[
      { label: "Entities", value: s.companyEntities.length, tone: "active" },
      { label: "Locations", value: s.locations.length, tone: "success" },
      { label: "Team", value: s.users.length, tone: "active" },
      { label: "Profiles", value: s.parties.length, tone: "warning" }
    ]}/>
    <div className="mb-4 flex flex-wrap gap-2">{visibleTabs.map((x) => <button key={x} onClick={() => setTab(x)} className={(tab === x ? "bg-ink text-white" : "bg-white text-ink ring-1 ring-ink/10") + " min-h-10 rounded-full px-4 text-sm font-black"}>{tabLabels[x]}</button>)}</div>

    {tab === "business" && <SoftCard><div className="flex items-center justify-between gap-3"><div><h3 className="text-2xl font-black text-ink">{s.businessGroup.name}</h3><p className="text-sm text-ink/55">Business setup and onboarding.</p></div><Link href="/onboarding" className="rounded-full bg-ink px-4 py-2 text-sm font-black text-white">Open setup</Link></div></SoftCard>}
    {tab === "entities" && <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{s.companyEntities.map((e) => <div key={e.id} className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><StatusBadge value={e.entity_type} /><p className="mt-3 font-black">{e.name}</p><p className="text-sm text-ink/55">{e.legal_name} · {e.gstin || "GSTIN optional"}</p></div>)}</section>}
    {tab === "locations" && <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">{s.locations.map((l) => <div key={l.id} className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><StatusBadge value={l.location_type} /><p className="mt-3 font-black">{l.name}</p><p className="text-sm text-ink/55">{s.companyEntities.find((e) => e.id === l.company_entity_id)?.name}</p></div>)}</section>}
    {tab === "users" && <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">{s.users.map((u) => <div key={u.id} className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><StatusBadge value={u.role} /><p className="mt-3 font-black">{u.name}</p><p className="text-sm text-ink/55">{u.phone} · {u.email}</p></div>)}</section>}
    {tab === "permissions" && <SoftCard><h3 className="text-xl font-black">Permissions</h3><p className="mt-2 text-sm text-ink/55">Owner sees all. Staff visibility follows assigned role and entity access.</p></SoftCard>}
    {tab === "categories" && <section className="grid gap-3 md:grid-cols-4">{["Saree", "Lehenga", "Ghagra set", "Blouse", "Dupatta", "Fabric", "Finished goods", "Components"].map((x) => <div key={x} className="rounded-2xl bg-white p-4 font-black shadow-satva ring-1 ring-ink/5">{x}</div>)}</section>}
    {(tab === "supplier_rules" || tab === "price_rules" || tab === "barcode_rules" || tab === "gst") && <SoftCard><h3 className="text-xl font-black">{tabLabels[tab]}</h3><p className="mt-2 text-sm text-ink/55">Configure supplier codes, price codes, barcode conventions, HSN and GST lookup rules.</p></SoftCard>}
    {tab === "legacy" && <SoftCard><h3 className="text-xl font-black">Legacy Import</h3><p className="mt-2 text-sm text-ink/55">Old ERP data is read-only reference. New work should be captured in Satvaseekr records. Import stays here, not as a daily workspace.</p></SoftCard>}
    {tab === "phase" && <SoftCard><h3 className="text-xl font-black">Phase / Demo Mode</h3><p className="mt-2 text-sm text-ink/55">Pilot rollout and route gating are preserved.</p><Link href="/settings/phase-readiness" className="mt-4 inline-flex rounded-full bg-ink px-4 py-2 text-sm font-black text-white">Open phase readiness</Link></SoftCard>}
    {tab === "internal" && isInternalMode && <section className="grid gap-4 xl:grid-cols-[1fr_360px]"><ContextThread title="Internal notes" /><div className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><h3 className="font-black">Internal tools</h3><p className="mt-2 text-sm text-ink/55">Developer/debug surfaces remain hidden from daily users.</p><div className="mt-4 space-y-2">{["Activity events", "Raw events", "Maturity checks", "Seed data", "Feature flags"].map((x) => <div key={x} className="rounded-lg bg-mist p-3 text-sm font-black text-ink/65">{x}</div>)}</div></div></section>}

    {tab === "business" && <SoftCard className="mt-5"><h3 className="text-xl font-black text-ink">Ecosystem preview</h3><div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">{s.parties.slice(0, 4).map((party)=><EcosystemCard key={party.id} party={party}/>)}</div></SoftCard>}
  </div>;
}

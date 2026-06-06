"use client";

import { useState } from "react";
import { UserRoundSearch } from "lucide-react";
import { ContextThread } from "@/components/os/ContextThread";
import { EcosystemCard } from "@/components/os/EcosystemCard";
import { StatusBadge } from "@/components/os/StatusBadge";
import { WorkspaceHeader } from "@/components/os/WorkspaceHeader";
import { formatHumanLabel } from "@/lib/os-format";
import { useOSStore } from "@/lib/os-store";

const tabs = ["suppliers", "manufacturers", "karigars", "tailors", "dyers", "finishers", "customers", "staff"] as const;
type ProfileTab = typeof tabs[number];

const partyMatch = (type: ProfileTab, partyType: string) => {
  if (type === "manufacturers") return partyType === "supplier";
  if (type === "karigars") return partyType === "karigar";
  if (type === "tailors") return partyType === "tailor";
  if (type === "dyers") return partyType === "dyer";
  if (type === "finishers") return partyType === "finisher";
  if (type === "customers") return partyType === "customer";
  return partyType === "supplier";
};

export default function ProfilesPage() {
  const s = useOSStore();
  const [tab, setTab] = useState<ProfileTab>("suppliers");
  const parties = s.parties.filter((p) => partyMatch(tab, p.party_type));
  const active = parties[0];
  const activeJobs = active ? s.jobs.filter((j) => j.assigned_party_id === active.id) : [];
  const activePurchases = active ? s.purchases.filter((p) => p.supplier_id === active.id) : [];

  return (
    <div>
      <WorkspaceHeader title="Profiles" purpose="The business ecosystem: suppliers, karigars, tailors, dyers, finishers, customers, staff, and linked history." icon={UserRoundSearch} metrics={[
        { label: "Parties", value: s.parties.length, tone: "active" },
        { label: "Suppliers", value: s.parties.filter((p) => p.party_type === "supplier").length, tone: "warning" },
        { label: "Karigars", value: s.parties.filter((p) => ["karigar","tailor","dyer","finisher"].includes(p.party_type)).length, tone: "success" },
        { label: "Staff", value: s.users.length, tone: "neutral" },
      ]} />
      <div className="mb-4 flex flex-wrap gap-2">{tabs.map((x) => <button key={x} onClick={() => setTab(x)} className={(tab === x ? "bg-ink text-white" : "bg-white text-ink ring-1 ring-ink/10") + " min-h-10 rounded-full px-4 text-sm font-black"}>{formatHumanLabel(x)}</button>)}</div>

      {tab === "staff" ? <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">{s.users.map((u) => <div key={u.id} className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><StatusBadge value={u.role} /><p className="mt-3 font-black">{u.name}</p><p className="text-sm text-ink/55">{u.phone} · {s.companyEntities.find((e) => e.id === u.default_company_entity_id)?.name}</p></div>)}</section> : <section className="grid gap-5 lg:grid-cols-[1fr_380px]">
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{parties.map((party) => <EcosystemCard key={party.id} party={party} />)}</div>
        <aside className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5">
          <StatusBadge value={active?.party_type || "profile"} />
          <h3 className="mt-3 text-2xl font-black">{active?.name || "No profile yet"}</h3>
          <p className="mt-1 text-sm text-ink/55">{active?.phone || "Phone optional"} · {active?.gstin || "GSTIN optional"} · {active?.location || "Location optional"}</p>
          <p className="mt-3 text-sm text-ink/60">{active?.notes}</p>
          <div className="mt-4 grid grid-cols-2 gap-2 text-sm">
            <div className="rounded-xl bg-mist p-3"><p className="text-2xl font-black">{activePurchases.length}</p><p className="text-ink/55">Purchases</p></div>
            <div className="rounded-xl bg-mist p-3"><p className="text-2xl font-black">{activeJobs.length}</p><p className="text-ink/55">Jobs</p></div>
            <div className="rounded-xl bg-mist p-3"><p className="text-2xl font-black">{s.orders.filter((o) => o.external_party_id === active?.id).length}</p><p className="text-ink/55">Orders</p></div>
            <div className="rounded-xl bg-mist p-3"><p className="text-2xl font-black">{s.debitCreditNotes.filter((n) => n.party_id === active?.id).length}</p><p className="text-ink/55">Notes</p></div>
          </div>
          <div className="mt-4"><ContextThread boardId={s.boards.find((b) => b.external_party_id === active?.id)?.id} title="Profile activity" /></div>
        </aside>
      </section>}
    </div>
  );
}

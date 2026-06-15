"use client";

import { useState } from "react";
import Link from "next/link";
import { Building2, Check, MapPin, PackagePlus, UsersRound } from "lucide-react";
import { ConfirmChip } from "@/components/os/ConfirmChip";
import { QuickActionButton } from "@/components/os/QuickActionButton";
import { SoftCard } from "@/components/os/SoftCard";
import { useOSStore } from "@/lib/os-store";

const steps = ["Business", "Entities", "Ecosystem", "Team", "Config", "Start"] as const;

export default function OnboardingPage() {
  const s = useOSStore();
  const [step, setStep] = useState(0);
  const next = () => setStep((x) => Math.min(x + 1, steps.length - 1));
  return (
    <div className="mx-auto max-w-4xl">
      <div className="mb-5"><p className="text-sm font-bold text-seekr">Create your business ecosystem</p><h2 className="font-display text-4xl text-ink">Set up Satvaseekr</h2></div>
      <div className="mb-5 grid grid-cols-6 gap-2">{steps.map((label, i) => <button key={label} onClick={() => setStep(i)} className={(i === step ? "bg-ink text-white" : "bg-white text-ink/55 ring-1 ring-ink/10") + " rounded-full px-2 py-2 text-xs font-black"}>{label}</button>)}</div>
      {step === 0 && <SoftCard><Building2 className="text-seekr"/><h3 className="mt-3 text-2xl font-black">Business setup</h3><div className="mt-5 grid gap-3 md:grid-cols-2"><input className="rounded-2xl bg-mist p-3 outline-none" defaultValue={s.businessGroup.name} aria-label="Business name"/><select className="rounded-2xl bg-mist p-3 outline-none"><option>Retail store</option><option>Production house</option><option>Boutique</option><option>Wholesaler</option><option>Hybrid production + retail</option><option>Other</option></select><input className="rounded-2xl bg-mist p-3 outline-none" defaultValue={s.activeUser.name} aria-label="Owner name"/><input className="rounded-2xl bg-mist p-3 outline-none" aria-label="Phone"/><input className="rounded-2xl bg-mist p-3 outline-none" aria-label="GSTIN optional"/><input className="rounded-2xl bg-mist p-3 outline-none" aria-label="City/location"/></div><div className="mt-5"><QuickActionButton onClick={next}>Continue</QuickActionButton></div></SoftCard>}
      {step === 1 && <SoftCard><MapPin className="text-seekr"/><h3 className="mt-3 text-2xl font-black">Entities and stores</h3><p className="mt-1 text-ink/55">Add stores, godowns, production units, warehouses, outlets, or head office.</p><div className="mt-4 grid gap-3 md:grid-cols-2">{s.companyEntities.map((e) => <div key={e.id} className="rounded-2xl bg-mist p-4"><p className="font-black">{e.name}</p><p className="text-sm text-ink/55">{e.entity_type} · {e.gstin || "GSTIN optional"}</p></div>)}<button className="rounded-2xl border border-dashed border-ink/20 p-4 text-left font-black text-ink/55">+ Add entity</button></div><div className="mt-5"><QuickActionButton onClick={next}>Continue</QuickActionButton></div></SoftCard>}
      {step === 2 && <SoftCard><UsersRound className="text-seekr"/><h3 className="mt-3 text-2xl font-black">Ecosystem</h3><div className="mt-4 flex flex-wrap gap-2">{["Suppliers","Manufacturers","Karigars","Tailors","Dyers","Finishers","Customers","Other"].map((x) => <ConfirmChip key={x} selected>{x}</ConfirmChip>)}</div><div className="mt-4 grid gap-3 md:grid-cols-2">{s.parties.slice(0,4).map((p) => <div key={p.id} className="rounded-2xl bg-mist p-4"><p className="font-black">{p.name}</p><p className="text-sm text-ink/55">{p.party_type} · {p.phone}</p></div>)}</div><div className="mt-5"><QuickActionButton onClick={next}>Continue</QuickActionButton></div></SoftCard>}
      {step === 3 && <SoftCard><h3 className="text-2xl font-black">Team</h3><div className="mt-4 grid gap-3 md:grid-cols-2">{["owner","admin","warehouse","designer","salesperson","accounts","production manager","viewer"].map((role) => <div key={role} className="rounded-2xl bg-mist p-4"><p className="font-black capitalize">{role}</p><p className="text-sm text-ink/55">Invite now or add later</p></div>)}</div><div className="mt-5"><QuickActionButton onClick={next}>Continue</QuickActionButton></div></SoftCard>}
      {step === 4 && <SoftCard><h3 className="text-2xl font-black">Initial configuration</h3><div className="mt-4 grid gap-3 md:grid-cols-2">{["Do you use an existing ERP?","Do you use barcodes?","Do you want to import old data?","What locations exist?","What product categories do you sell?"].map((q) => <label key={q} className="rounded-2xl bg-mist p-4 font-black text-ink">{q}<input className="mt-3 w-full rounded-xl bg-white p-3 text-sm outline-none" aria-label={`${q} answer`}/></label>)}</div><div className="mt-5"><QuickActionButton onClick={next}>Continue</QuickActionButton></div></SoftCard>}
      {step === 5 && <SoftCard><Check className="text-healthy"/><h3 className="mt-3 text-2xl font-black">Start using Satvaseekr</h3><div className="mt-5 grid gap-3 md:grid-cols-3"><Link href="/purchase?tab=inventory_master" className="rounded-2xl bg-mist p-4 font-black">Add first product photo</Link><Link href="/settings" className="rounded-2xl bg-mist p-4 font-black">Add suppliers</Link><Link href="/finance?tab=legacy" className="rounded-2xl bg-mist p-4 font-black">Import legacy data</Link></div></SoftCard>}
    </div>
  );
}

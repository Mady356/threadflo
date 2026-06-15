"use client";

import { Factory, Scissors, Shirt, Store, UserRoundCog, UsersRound, Wand2 } from "lucide-react";
import { ModuleLandingPage } from "@/components/os/ModuleLandingPage";
import { useOSStore } from "@/lib/os-store";

export default function ProfilesLandingPage() {
  const s = useOSStore();
  const countParty = (type: string) => s.parties.filter((party) => party.party_type === type).length;
  return <ModuleLandingPage title="Profiles" subtabs={[
    { name: "Suppliers", href: "/profiles/suppliers", icon: Store, count: countParty("supplier"), description: "Purchase value, lead time, returns, issues" },
    { name: "Manufacturers", href: "/profiles/manufacturers", icon: Factory, count: countParty("manufacturer"), description: "Production volume and quality performance" },
    { name: "Karigars", href: "/profiles/karigars", icon: Wand2, count: countParty("karigar"), description: "Jobs, rates, turnaround, quality" },
    { name: "Tailors", href: "/profiles/tailors", icon: Scissors, count: countParty("tailor"), description: "Current jobs, rework, completion time" },
    { name: "Dyers", href: "/profiles/dyers", icon: Shirt, count: countParty("dyer"), description: "Dye jobs, turnaround, quality issues" },
    { name: "Finishers", href: "/profiles/finishers", icon: Factory, count: countParty("finisher"), description: "Finishing work and cost history" },
    { name: "Customers", href: "/profiles/customers", icon: UsersRound, count: countParty("customer"), description: "Purchases, preferences, returns, alterations" },
    { name: "Staff", href: "/profiles/staff", icon: UserRoundCog, count: s.users.length, description: "Role-specific performance" },
  ]} />;
}

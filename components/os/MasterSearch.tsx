"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Search } from "lucide-react";
import { contextForRole } from "@/lib/product-os-actions";
import { searchMasterRecords, type MasterSearchData, type MasterSearchResult } from "@/lib/master-search";
import { formatHumanLabel } from "@/lib/os-format";
import { useOSStore } from "@/lib/os-store";
import { ProductItemActionPanel } from "@/components/os/ProductItemActionPanel";
import { FUNCTION_KEYS } from "@/lib/function-access";
import { appRoleForPerson, getFunctionAccessForPerson } from "@/lib/person-layout";

export function MasterSearch({ compact = false }: { compact?: boolean }) {
  const store = useOSStore();
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<MasterSearchResult | null>(null);
  const person = store.personForUser(store.activeUser.id);
  const permissionRecord = store.entityAccess.find((entry) => entry.user_id === store.activeUser.id && entry.company_entity_id === store.activeEntityId);
  const functionAccess = useMemo(() => person ? getFunctionAccessForPerson(person, permissionRecord) : [], [permissionRecord, person]);
  const role = person ? appRoleForPerson(person) : "viewer";
  const grants = useMemo(() => FUNCTION_KEYS.map((function_key) => ({ function_key, allowed: functionAccess.includes(function_key) })), [functionAccess]);
  const data: MasterSearchData = useMemo(() => ({ products: store.products, itemMasters: store.itemMasters, productVersions: store.productVersions, inventoryUnits: store.inventoryUnits, parties: store.parties, customerPassports: store.customerPassports, purchases: store.purchases, purchaseLines: store.purchaseLines, jobs: store.jobs, jobIssueSlips: store.jobIssueSlips, locations: store.locations, personProfiles: store.personProfiles }), [store.products, store.itemMasters, store.productVersions, store.inventoryUnits, store.parties, store.customerPassports, store.purchases, store.purchaseLines, store.jobs, store.jobIssueSlips, store.locations, store.personProfiles]);
  const results = useMemo(() => searchMasterRecords(data, query, role, grants), [data, grants, query, role]);

  return (
    <section className={`${compact ? "p-3" : "p-4"} rounded-xl bg-card ring-1 ring-border/80`}>
      <label className="flex min-h-11 items-center gap-3 rounded-lg bg-surface px-3 ring-1 ring-border/60">
        <Search size={17} className="text-muted" />
        <input value={query} onChange={(event) => { setQuery(event.target.value); setSelected(null); }} placeholder="Search items, products, people, invoices, jobs, locations..." className="w-full bg-transparent text-sm font-medium text-ink outline-none placeholder:text-muted/70" />
      </label>
      {query.trim() && !selected && <div className="mt-2 overflow-hidden rounded-lg ring-1 ring-border/70">
        {results.length ? results.map((result) => <button type="button" key={`${result.type}-${result.id}`} onClick={() => { if (result.type === "product_passport") { router.push(`/products/${result.id}?mode=os&context=${contextForRole(role)}`); setQuery(""); return; } setSelected(result); }} className="flex w-full items-start justify-between gap-3 border-b border-border/50 bg-card px-3 py-2.5 text-left last:border-0 hover:bg-sageSoft"><span><span className="block text-sm font-semibold text-ink">{result.title}</span><span className="mt-0.5 block text-xs text-muted">{result.subtitle}{result.currentState ? ` · ${result.currentState}` : ""}</span></span><span className="shrink-0 rounded-full bg-surface px-2 py-1 text-[10px] font-semibold text-muted">{formatHumanLabel(result.type)}</span></button>) : <p className="bg-card px-3 py-4 text-sm text-muted">No matching records.</p>}
      </div>}
      {selected && <div className="mt-3"><ProductItemActionPanel result={selected} onClose={() => setSelected(null)} /></div>}
    </section>
  );
}

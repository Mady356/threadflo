"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Barcode, Camera, Search } from "lucide-react";
import { contextForRole } from "@/lib/product-os-actions";
import { ProductCodeScannerDialog } from "@/components/os/ProductCodeScannerDialog";
import { ProductItemActionPanel } from "@/components/os/ProductItemActionPanel";
import { useOSStore } from "@/lib/os-store";
import { resolveMasterRecordByCode, type MasterSearchData, type MasterSearchResult } from "@/lib/master-search";
import { FUNCTION_KEYS } from "@/lib/function-access";
import { appRoleForPerson, getFunctionAccessForPerson } from "@/lib/person-layout";

export default function ScanPage() {
  const store = useOSStore();
  const router = useRouter();
  const [code, setCode] = useState("");
  const [message, setMessage] = useState("Enter or scan a Product Passport code.");
  const [scannerOpen, setScannerOpen] = useState(false);
  const [resolved, setResolved] = useState<MasterSearchResult | null>(null);
  const masterData: MasterSearchData = useMemo(() => ({ products: store.products, itemMasters: store.itemMasters, productVersions: store.productVersions, inventoryUnits: store.inventoryUnits, parties: store.parties, customerPassports: store.customerPassports, purchases: store.purchases, purchaseLines: store.purchaseLines, jobs: store.jobs, jobIssueSlips: store.jobIssueSlips, locations: store.locations, personProfiles: store.personProfiles }), [store.products, store.itemMasters, store.productVersions, store.inventoryUnits, store.parties, store.customerPassports, store.purchases, store.purchaseLines, store.jobs, store.jobIssueSlips, store.locations, store.personProfiles]);
  const person = store.personForUser(store.activeUser.id);
  const permissionRecord = store.entityAccess.find((entry) => entry.user_id === store.activeUser.id && entry.company_entity_id === store.activeEntityId);
  const functionAccess = useMemo(() => person ? getFunctionAccessForPerson(person, permissionRecord) : [], [permissionRecord, person]);
  const grants = useMemo(() => FUNCTION_KEYS.map((function_key) => ({ function_key, allowed: functionAccess.includes(function_key) })), [functionAccess]);
  const role = person ? appRoleForPerson(person) : "viewer";

  const openCode = useCallback((rawCode: string) => {
    const clean = rawCode.trim();
    if (!clean) {
      setMessage("Enter a product, barcode, QR, or supplier item code.");
      return;
    }
    const resolved = resolveMasterRecordByCode(masterData, clean, role, grants);
    if (resolved) {
      // Products open the Product Passport itself in OS mode, with the sticky
      // suggested-action bar — not a separate generic action panel.
      if (resolved.type === "product_passport") {
        router.push(`/products/${resolved.id}?mode=os&context=${contextForRole(role)}`);
        return;
      }
      setResolved(resolved);
      setMessage("Record found. Choose an allowed action.");
      return;
    }
    setResolved(null);
    setMessage(`No product or Item Master found for ${clean}.`);
  }, [grants, masterData, role, router]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const initialCode = params.get("code") || params.get("q") || "";
    if (initialCode) {
      setCode(initialCode);
      openCode(initialCode);
    }
  }, [openCode]);

  return (
    <main className="mx-auto max-w-2xl space-y-4">
      <section className="rounded-2xl bg-card p-5 shadow-soft ring-1 ring-border/80">
        <div className="flex items-start gap-3">
          <div className="grid h-11 w-11 place-items-center rounded-2xl bg-sageSoft text-sageDark"><Barcode size={21} /></div>
          <div>
            <h1 className="text-2xl font-semibold text-ink">Find Product or Item</h1>
            <p className="mt-1 text-sm font-medium text-muted">Scan a label or enter a business product code, barcode, short code, or supplier item code.</p>
          </div>
        </div>

        <div className="mt-5 grid gap-3 sm:grid-cols-[1fr_auto_auto]">
          <label className="flex min-h-11 items-center gap-3 rounded-xl bg-surface px-3.5 ring-1 ring-border/70">
            <Search size={17} className="text-muted" />
            <input
              value={code}
              onChange={(event) => setCode(event.target.value)}
              onKeyDown={(event) => { if (event.key === "Enter") openCode(code); }}
              placeholder="RJ-AV-SAR-1042-001"
              className="w-full bg-transparent text-sm font-medium text-ink outline-none placeholder:text-muted/70"
            />
          </label>
          <button type="button" onClick={() => openCode(code)} className="inline-flex min-h-11 items-center justify-center rounded-xl bg-sage px-4 text-sm font-semibold text-white">Find product</button>
          <button type="button" onClick={() => setScannerOpen(true)} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-card px-4 text-sm font-semibold text-ink ring-1 ring-border/80"><Camera size={16} />Scan</button>
        </div>

        <p className="mt-4 rounded-xl bg-sageSoft px-3 py-2 text-sm font-medium text-ink">{message}</p>
        {resolved && <div className="mt-4"><ProductItemActionPanel result={resolved} onClose={() => setResolved(null)} /></div>}
      </section>
      <ProductCodeScannerDialog open={scannerOpen} onClose={() => setScannerOpen(false)} onResolved={(result) => { if (result.type === "product_passport") { router.push(`/products/${result.id}?mode=os&context=${contextForRole(role)}`); return; } setResolved(result); setMessage("Record found. Choose an allowed action."); }} title="Scan product QR or barcode" />
    </main>
  );
}

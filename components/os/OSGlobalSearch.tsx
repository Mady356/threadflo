"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Barcode, Camera, CornerDownLeft, FileText, Landmark, MapPin, PackageSearch, ReceiptText, Search, ShoppingBag, UserRound, UsersRound, Wrench } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { ProductCodeScannerDialog } from "@/components/os/ProductCodeScannerDialog";
import { RecordActionPanel } from "@/components/os/RecordActionPanel";
import { useOSAccess } from "@/components/os/useOSAccess";
import { searchMasterRecords, type MasterSearchData, type MasterSearchResult, type MasterSearchResultType } from "@/lib/master-search";
import { allowedOSForms, recordRecentFormKey } from "@/lib/os-platform";
import { formatHumanLabel } from "@/lib/os-format";
import { useOSStore } from "@/lib/os-store";

const RESULT_ICONS: Record<MasterSearchResultType, LucideIcon> = {
  product_passport: PackageSearch,
  item_master: Barcode,
  customer: UserRound,
  supplier: Landmark,
  external_worker: Wrench,
  invoice: ReceiptText,
  job_issue: UsersRound,
  location: MapPin,
};

const RESULT_GROUP_LABELS: Partial<Record<MasterSearchResultType, string>> = {
  product_passport: "Products",
  item_master: "Item Masters",
  external_worker: "External Workers",
  job_issue: "Job Issues",
};

/**
 * Global OS search/scan bar. Finds forms, Item Masters, Product Passports,
 * barcodes, invoices, job issues, customers, suppliers, workers, and locations.
 * Product results open the Product Passport in OS mode directly.
 */
export function OSGlobalSearch({ placeholder = "Search forms, products, items, invoices, jobs, customers, suppliers, locations..." }: { placeholder?: string }) {
  const store = useOSStore();
  const router = useRouter();
  const { role, grants, functionAccess, context } = useOSAccess();
  const [query, setQuery] = useState("");
  const [scannerOpen, setScannerOpen] = useState(false);
  const [selected, setSelected] = useState<MasterSearchResult | null>(null);

  const data: MasterSearchData = useMemo(() => ({
    products: store.products, itemMasters: store.itemMasters, productVersions: store.productVersions,
    inventoryUnits: store.inventoryUnits, parties: store.parties, customerPassports: store.customerPassports,
    purchases: store.purchases, purchaseLines: store.purchaseLines, jobs: store.jobs,
    jobIssueSlips: store.jobIssueSlips, locations: store.locations, personProfiles: store.personProfiles,
  }), [store.products, store.itemMasters, store.productVersions, store.inventoryUnits, store.parties, store.customerPassports, store.purchases, store.purchaseLines, store.jobs, store.jobIssueSlips, store.locations, store.personProfiles]);

  const needle = query.trim().toLowerCase();
  const formMatches = useMemo(() => {
    if (!needle) return [];
    return allowedOSForms(functionAccess)
      .filter((form) => form.status === "available")
      .filter((form) => form.label.toLowerCase().includes(needle) || form.key.replaceAll("_", " ").includes(needle))
      .slice(0, 4);
  }, [functionAccess, needle]);

  const recordMatches = useMemo(() => needle ? searchMasterRecords(data, needle, role, grants, 10) : [], [data, grants, needle, role]);

  const openResult = (result: MasterSearchResult) => {
    setQuery("");
    setSelected(null);
    if (result.type === "product_passport") {
      router.push(`/products/${result.id}?mode=os&context=${context}`);
      return;
    }
    if (["customer", "supplier", "external_worker", "location", "item_master"].includes(result.type)) {
      router.push(result.href);
      return;
    }
    setSelected(result);
  };

  const grouped = useMemo(() => {
    const groups = new Map<MasterSearchResultType, MasterSearchResult[]>();
    recordMatches.forEach((result) => {
      const list = groups.get(result.type) || [];
      list.push(result);
      groups.set(result.type, list);
    });
    return Array.from(groups.entries());
  }, [recordMatches]);

  const hasResults = formMatches.length > 0 || recordMatches.length > 0;

  return (
    <section className="rounded-2xl bg-card p-4 shadow-soft ring-1 ring-border/80">
      <div className="flex gap-2">
        <label className="group flex min-h-12 flex-1 items-center gap-3 rounded-xl bg-surface px-3.5 ring-1 ring-border/70 transition-shadow focus-within:ring-2 focus-within:ring-sage/60">
          <Search size={17} className="shrink-0 text-muted transition-colors group-focus-within:text-sage" />
          <input
            value={query}
            onChange={(event) => { setQuery(event.target.value); setSelected(null); }}
            onKeyDown={(event) => {
              if (event.key === "Escape") { setQuery(""); setSelected(null); return; }
              if (event.key !== "Enter") return;
              if (formMatches[0]) { recordRecentFormKey(store.activeUser.id, formMatches[0].key); router.push(formMatches[0].href); return; }
              if (recordMatches[0]) openResult(recordMatches[0]);
            }}
            placeholder={placeholder}
            className="w-full bg-transparent text-sm font-medium text-ink outline-none placeholder:text-muted/70"
          />
          {needle && hasResults && (
            <span className="hidden shrink-0 items-center gap-1 rounded-md bg-card px-1.5 py-0.5 text-[10px] font-semibold text-muted ring-1 ring-border/60 sm:inline-flex">
              <CornerDownLeft size={10} /> opens top result
            </span>
          )}
        </label>
        <button type="button" onClick={() => setScannerOpen(true)} className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-sage px-4 text-sm font-semibold text-white shadow-soft transition-colors hover:bg-sageDark">
          <Camera size={16} /> Scan
        </button>
      </div>

      {needle && !selected && (
        <div className="mt-3 space-y-3">
          {formMatches.length > 0 && (
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted">Forms</p>
              <div className="mt-1 flex flex-wrap gap-2">
                {formMatches.map((form) => (
                  <Link key={form.key} href={form.href} onClick={() => recordRecentFormKey(store.activeUser.id, form.key)} className="inline-flex min-h-9 items-center gap-2 rounded-lg bg-sageSoft px-3 text-sm font-semibold text-sageDark transition-colors hover:bg-sage hover:text-white">
                    <FileText size={14} /> {form.label}
                  </Link>
                ))}
              </div>
            </div>
          )}
          {grouped.map(([type, results]) => {
            const Icon = RESULT_ICONS[type];
            return (
              <div key={type}>
                <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted">{RESULT_GROUP_LABELS[type] || `${formatHumanLabel(type)}s`}</p>
                <div className="mt-1 overflow-hidden rounded-lg ring-1 ring-border/70">
                  {results.map((result) => (
                    <button
                      type="button"
                      key={`${result.type}-${result.id}`}
                      onClick={() => openResult(result)}
                      className="flex w-full items-center gap-3 border-b border-border/50 bg-card px-3 py-2.5 text-left last:border-0 hover:bg-sageSoft"
                    >
                      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-surface text-sageDark ring-1 ring-border/50">
                        <Icon size={15} />
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-semibold text-ink">{result.title}</span>
                        <span className="mt-0.5 block truncate text-xs text-muted">{result.subtitle}{result.currentState ? ` · ${result.currentState}` : ""}</span>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
          {!hasResults && (
            <div className="rounded-lg border border-dashed border-border bg-surface/60 px-3 py-5 text-center">
              <p className="text-sm font-semibold text-ink">No matches for &ldquo;{query.trim()}&rdquo;</p>
              <p className="mt-1 text-xs font-medium text-muted">Try a product code, barcode, supplier item code, invoice number, or form name.</p>
            </div>
          )}
        </div>
      )}

      {selected && <div className="mt-3"><RecordActionPanel result={selected} onClose={() => setSelected(null)} /></div>}

      <ProductCodeScannerDialog
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onResolved={(result) => {
          if (result.type === "product_passport") {
            router.push(`/products/${result.id}?mode=os&context=${context}`);
            return;
          }
          openResult(result);
        }}
        title="Scan product QR or barcode"
      />
    </section>
  );
}

"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowRight, Barcode, CameraOff, Filter, Printer, Search, X } from "lucide-react";
import { buildProductScanPath, getProductLabelCodes } from "@/lib/product-labels";
import { formatHumanLabel, formatStatusLabel } from "@/lib/os-format";
import { useOSStore } from "@/lib/os-store";
import type * as T from "@/lib/os-types";
import {
  type ProductPassportSearchContext,
  type ProductPassportSearchData,
  type ProductPassportSearchFilters,
  type ProductPassportSearchSort,
  resolveProductByCode,
  searchProductPassports,
} from "@/lib/product-search";

type SavedView = "all" | "ready_sale" | "catalogue_needed" | "overdue" | "with_karigar" | "invoice_pending" | "missing_visual" | "recent";

const sortOptions: Array<{ value: ProductPassportSearchSort; label: string }> = [
  { value: "recently_updated", label: "Recently updated" },
  { value: "newest_added", label: "Newest added" },
  { value: "oldest_pending", label: "Oldest pending" },
  { value: "name_az", label: "Name A-Z" },
  { value: "stage", label: "Stage" },
  { value: "location", label: "Location" },
  { value: "due_soon", label: "Due soon" },
  { value: "overdue_first", label: "Overdue first" },
  { value: "catalogue_readiness", label: "Catalogue readiness" },
  { value: "visual_readiness", label: "Visual readiness" },
];

const savedViews: Array<{ value: SavedView; label: string }> = [
  { value: "all", label: "All products" },
  { value: "ready_sale", label: "Ready for sale" },
  { value: "catalogue_needed", label: "Catalogue photo needed" },
  { value: "overdue", label: "Overdue production" },
  { value: "with_karigar", label: "With karigar" },
  { value: "invoice_pending", label: "Invoice pending" },
  { value: "missing_visual", label: "Missing Visual Fingerprint evidence" },
  { value: "recent", label: "Recently updated" },
];

const contextLabels: Record<ProductPassportSearchContext, string> = {
  purchase: "Purchase",
  production: "Production",
  inventory: "Inventory",
  sales: "Sales",
  visual_fingerprint: "Visual Fingerprint",
  global: "Global",
};

const imageUrlFor = (product: T.Product, data: ProductPassportSearchData, version: T.ProductVersion | null) => {
  const media = (data.media || []).find((item) => item.product_id === product.id && item.media_type === "image" && item.media_url)
    || (data.media || []).find((item) => item.product_id === product.id && item.media_url);
  if (media?.media_url?.startsWith("data:image") || media?.media_url?.startsWith("/uploads") || media?.media_url?.startsWith("http")) return media.media_url;
  if (version?.photo_url?.startsWith("data:image") || version?.photo_url?.startsWith("/uploads") || version?.photo_url?.startsWith("http")) return version.photo_url;
  return null;
};

const selectValues = (items: Array<string | null | undefined>) => Array.from(new Set(items.filter(Boolean) as string[])).sort((a, b) => a.localeCompare(b));

function searchDataFromStore(store: ReturnType<typeof useOSStore>): ProductPassportSearchData {
  return {
    productVersions: store.productVersions,
    parties: store.parties,
    locations: store.locations,
    purchases: store.purchases,
    purchaseLines: store.purchaseLines,
    purchaseLineAllocations: store.purchaseLineAllocations,
    supplierDocuments: store.supplierDocuments,
    inventoryUnits: store.inventoryUnits,
    movements: store.movements,
    jobs: store.jobs,
    qcRecords: store.qcRecords,
    jobIssueSlips: store.jobIssueSlips,
    jobIssueLineItems: store.jobIssueLineItems,
    saleEntries: store.saleEntries,
    saleLines: store.saleLines,
    interactions: store.interactions,
    customerPassports: store.customerPassports,
    customerPreferences: store.customerPreferences,
    customerCarts: store.customerCarts,
    customerCartItems: store.customerCartItems,
    visualFingerprints: store.visualFingerprints,
    visualAttributes: store.visualAttributes,
    visualComponents: store.visualComponents,
    media: store.media,
  };
}

const filtersForSavedView = (view: SavedView): { filters: ProductPassportSearchFilters; sort: ProductPassportSearchSort } => {
  if (view === "ready_sale") return { filters: { readyForSale: true, soldState: "unsold" }, sort: "recently_updated" };
  if (view === "catalogue_needed") return { filters: { cataloguePhotoStatus: "photo_needed", soldState: "unsold" }, sort: "catalogue_readiness" };
  if (view === "overdue") return { filters: { dueStatus: "overdue" }, sort: "overdue_first" };
  if (view === "with_karigar") return { filters: { workerRole: "karigar" }, sort: "oldest_pending" };
  if (view === "invoice_pending") return { filters: { invoiceStatus: "invoice_pending" }, sort: "oldest_pending" };
  if (view === "missing_visual") return { filters: { visualEvidence: "missing" }, sort: "visual_readiness" };
  if (view === "recent") return { filters: {}, sort: "recently_updated" };
  return { filters: {}, sort: "recently_updated" };
};

const filterChipLabels: Array<[keyof ProductPassportSearchFilters, string]> = [
  ["productType", "Type"],
  ["stage", "Stage"],
  ["status", "Status"],
  ["locationId", "Location"],
  ["supplierId", "Supplier"],
  ["assignedWorkerId", "Worker"],
  ["customerId", "Customer"],
  ["colour", "Colour"],
  ["fabric", "Fabric"],
  ["workType", "Work"],
  ["cataloguePhotoStatus", "Catalogue"],
  ["visualReadiness", "Visual"],
  ["invoiceStatus", "Invoice"],
  ["dueStatus", "Due"],
  ["soldState", "Sale"],
];

export function ProductPassportFinder({ context = "global" }: { context?: ProductPassportSearchContext }) {
  const store = useOSStore();
  const router = useRouter();
  const searchParams = useSearchParams();
  const data = useMemo(() => searchDataFromStore(store), [store]);
  const initialMode = searchParams.get("mode");
  const [query, setQuery] = useState(searchParams.get("q") || "");
  const [codeInput, setCodeInput] = useState(initialMode === "scan" ? searchParams.get("q") || "" : "");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [savedView, setSavedView] = useState<SavedView>("all");
  const [filters, setFilters] = useState<ProductPassportSearchFilters>({});
  const [sort, setSort] = useState<ProductPassportSearchSort>("recently_updated");
  const [lookupStatus, setLookupStatus] = useState("");

  const optionSets = useMemo(() => {
    const productTypes = selectValues(store.products.map((product) => product.product_type || product.category));
    const stages = selectValues(store.productVersions.map((version) => version.stage));
    const statuses = selectValues([...store.products.map((product) => product.status), ...store.inventoryUnits.map((unit) => unit.status)]);
    const colours = selectValues([
      ...store.products.map((product) => product.color_note),
      ...store.visualFingerprints.map((fingerprint) => fingerprint.colour_family),
      ...store.visualAttributes.filter((attribute) => /colour|color/.test(attribute.attribute_key)).map((attribute) => attribute.attribute_value),
    ]);
    const fabrics = selectValues([
      ...store.visualFingerprints.map((fingerprint) => fingerprint.fabric),
      ...store.visualAttributes.filter((attribute) => /fabric/.test(attribute.attribute_key)).map((attribute) => attribute.attribute_value),
    ]);
    const workTypes = selectValues([
      ...store.visualFingerprints.map((fingerprint) => fingerprint.work_type),
      ...store.visualAttributes.filter((attribute) => /work|embroidery|pattern|motif/.test(attribute.attribute_key)).map((attribute) => attribute.attribute_value),
      ...store.jobs.map((job) => job.stage),
    ]);
    return { productTypes, stages, statuses, colours, fabrics, workTypes };
  }, [store]);

  const results = useMemo(() => searchProductPassports(store.products, query, filters, context, data, sort), [context, data, filters, query, sort, store.products]);
  const exactProduct = useMemo(() => resolveProductByCode(store.products, codeInput || query), [codeInput, query, store.products]);

  const openProduct = (product: T.Product, source = "finder") => {
    const path = buildProductScanPath(product, {
      currentVersion: store.getCurrentProductVersion(product.id),
      jobs: store.jobs,
      qcRecords: store.qcRecords,
      saleLines: store.saleLines,
      saleEntries: store.saleEntries,
      interactions: store.interactions,
      purchases: store.purchases,
      purchaseLines: store.purchaseLines,
    }).replace("source=scan", `source=${source}`);
    router.push(path);
  };

  const lookupCode = () => {
    const product = resolveProductByCode(store.products, codeInput.trim() || query.trim());
    if (!product) {
      setLookupStatus("No product found for that code.");
      return;
    }
    openProduct(product, "scan");
  };

  const updateFilter = <K extends keyof ProductPassportSearchFilters>(key: K, value: ProductPassportSearchFilters[K] | "all" | "") => {
    setFilters((current) => {
      const next = { ...current };
      if (!value || value === "all") delete next[key];
      else next[key] = value as ProductPassportSearchFilters[K];
      return next;
    });
    setSavedView("all");
  };

  const applySavedView = (value: SavedView) => {
    const next = filtersForSavedView(value);
    setSavedView(value);
    setFilters(next.filters);
    setSort(next.sort);
  };

  const activeChips = filterChipLabels
    .map(([key, label]) => {
      const value = filters[key];
      if (!value) return null;
      const readable = key === "locationId"
        ? store.locations.find((location) => location.id === value)?.name
        : key === "supplierId" || key === "assignedWorkerId"
          ? store.parties.find((party) => party.id === value)?.name
          : key === "customerId"
            ? store.customerPassports.find((customer) => customer.id === value || customer.customer_id === value)?.display_name
            : String(value);
      return { key, label, value: readable || String(value) };
    })
    .filter(Boolean) as Array<{ key: keyof ProductPassportSearchFilters; label: string; value: string }>;

  return (
    <div className="space-y-4">
      <section className="rounded-2xl bg-card p-3 shadow-canopy ring-1 ring-border/70">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          <label className="flex min-h-11 flex-1 items-center gap-3 rounded-xl bg-surface/70 px-3.5">
            <Search size={18} className="text-muted" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Find Product Passports by name, code, barcode, supplier, worker, location, invoice, customer, colour..."
              className="w-full bg-transparent text-sm font-medium text-ink outline-none placeholder:text-muted/70"
            />
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <select value={savedView} onChange={(event) => applySavedView(event.target.value as SavedView)} className="min-h-10 rounded-xl bg-card px-3 text-sm font-medium text-ink ring-1 ring-border/70">
              {savedViews.map((view) => <option key={view.value} value={view.value}>{view.label}</option>)}
            </select>
            <select value={sort} onChange={(event) => setSort(event.target.value as ProductPassportSearchSort)} className="min-h-10 rounded-xl bg-card px-3 text-sm font-medium text-ink ring-1 ring-border/70">
              {sortOptions.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
            <button type="button" onClick={() => setFiltersOpen((value) => !value)} className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-card px-3 text-sm font-medium text-ink ring-1 ring-border/70">
              <Filter size={16} />
              Filters
            </button>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="rounded-full bg-sageSoft px-2.5 py-1 text-xs font-medium text-sageDark">{results.length} result{results.length === 1 ? "" : "s"}</span>
          <span className="rounded-full bg-surface px-2.5 py-1 text-xs font-medium text-muted">{contextLabels[context]} context</span>
          {activeChips.map((chip) => (
            <button key={String(chip.key)} type="button" onClick={() => updateFilter(chip.key, "")} className="inline-flex items-center gap-1 rounded-full bg-card px-2.5 py-1 text-xs font-medium text-ink ring-1 ring-border/70">
              {chip.label}: {formatHumanLabel(chip.value)}
              <X size={12} />
            </button>
          ))}
          {activeChips.length > 0 && <button type="button" onClick={() => { setFilters({}); setSavedView("all"); }} className="text-xs font-medium text-muted hover:text-ink">Clear filters</button>}
        </div>

        {filtersOpen && (
          <div className="mt-3 grid gap-2 rounded-xl bg-paper p-3 ring-1 ring-border/70 sm:grid-cols-2 xl:grid-cols-4">
            <FilterSelect label="Product type" value={filters.productType || "all"} values={optionSets.productTypes} onChange={(value) => updateFilter("productType", value)} />
            <FilterSelect label="Stage" value={filters.stage || "all"} values={optionSets.stages} onChange={(value) => updateFilter("stage", value)} />
            <FilterSelect label="Status" value={filters.status || "all"} values={optionSets.statuses} onChange={(value) => updateFilter("status", value)} />
            <FilterSelect label="Location" value={filters.locationId || "all"} options={store.locations.map((location) => ({ value: location.id, label: location.name }))} onChange={(value) => updateFilter("locationId", value)} />
            <FilterSelect label="Supplier" value={filters.supplierId || "all"} options={store.parties.filter((party) => party.party_type === "supplier").map((party) => ({ value: party.id, label: party.name }))} onChange={(value) => updateFilter("supplierId", value)} />
            <FilterSelect label="Assigned worker" value={filters.assignedWorkerId || "all"} options={store.parties.filter((party) => ["karigar", "tailor", "dyer", "finisher", "manufacturer"].includes(party.party_type)).map((party) => ({ value: party.id, label: party.name }))} onChange={(value) => updateFilter("assignedWorkerId", value)} />
            <FilterSelect label="Customer" value={filters.customerId || "all"} options={store.customerPassports.map((customer) => ({ value: customer.id, label: customer.display_name }))} onChange={(value) => updateFilter("customerId", value)} />
            <FilterSelect label="Colour" value={filters.colour || "all"} values={optionSets.colours} onChange={(value) => updateFilter("colour", value)} />
            <FilterSelect label="Fabric" value={filters.fabric || "all"} values={optionSets.fabrics} onChange={(value) => updateFilter("fabric", value)} />
            <FilterSelect label="Work type" value={filters.workType || "all"} values={optionSets.workTypes} onChange={(value) => updateFilter("workType", value)} />
            <FilterSelect label="Catalogue" value={filters.cataloguePhotoStatus || "all"} values={["photo_needed", "pending_review", "approved", "rejected"]} onChange={(value) => updateFilter("cataloguePhotoStatus", value)} />
            <FilterSelect label="Visual readiness" value={filters.visualReadiness || "all"} values={["empty", "draft", "partial", "mostly_complete", "approved"]} onChange={(value) => updateFilter("visualReadiness", value)} />
            <FilterSelect label="Invoice" value={filters.invoiceStatus || "all"} values={["invoice_pending", "pending_review", "confirmed", "needs_review", "mapped", "unmapped"]} onChange={(value) => updateFilter("invoiceStatus", value)} />
            <FilterSelect label="Due" value={filters.dueStatus || "all"} values={["overdue", "due_soon", "on_track"]} onChange={(value) => updateFilter("dueStatus", value as ProductPassportSearchFilters["dueStatus"] | "all")} />
            <FilterSelect label="Sale state" value={filters.soldState || "all"} values={["sold", "unsold"]} onChange={(value) => updateFilter("soldState", value as ProductPassportSearchFilters["soldState"] | "all")} />
            <label className="flex min-h-10 items-center gap-2 rounded-xl bg-card px-3 text-sm font-medium text-ink ring-1 ring-border/70">
              <input type="checkbox" checked={filters.readyForSale === true} onChange={(event) => updateFilter("readyForSale", event.target.checked ? true : "")} />
              Ready for sale
            </label>
          </div>
        )}
      </section>

      <section className="rounded-2xl bg-card p-3 shadow-canopy ring-1 ring-border/70">
        <div className="grid gap-3 lg:grid-cols-[1fr_auto] lg:items-center">
          <label className="flex min-h-10 items-center gap-3 rounded-xl bg-surface/70 px-3.5">
            <Barcode size={17} className="text-muted" />
            <input
              value={codeInput}
              onChange={(event) => setCodeInput(event.target.value)}
              onKeyDown={(event) => { if (event.key === "Enter") lookupCode(); }}
              placeholder="Enter product code or scanned barcode, e.g. PRD-ADV-SAR-0001"
              className="w-full bg-transparent text-sm font-medium text-ink outline-none placeholder:text-muted/70"
            />
          </label>
          <button type="button" onClick={lookupCode} className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-sage px-4 text-sm font-medium text-white">
            Open code
            <ArrowRight size={16} />
          </button>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs font-medium text-muted">
          <CameraOff size={14} />
          Camera barcode scanning is not configured in this build. Manual code entry opens the same Product Passport route.
          {exactProduct && <button type="button" onClick={() => openProduct(exactProduct, "scan")} className="rounded-full bg-sageSoft px-2.5 py-1 text-sageDark">Exact match: {exactProduct.title}</button>}
          {lookupStatus && <span className="text-urgent">{lookupStatus}</span>}
        </div>
      </section>

      {results.length ? (
        <section className="grid gap-3">
          {results.map(({ product, index, matchedFields }) => {
            const codes = getProductLabelCodes(product);
            const imageUrl = imageUrlFor(product, data, index.currentVersion);
            const locationName = store.locations.find((location) => location.id === index.locationId)?.name || "Location pending";
            const primaryHref = buildProductScanPath(product, {
              currentVersion: index.currentVersion,
              jobs: store.jobs,
              qcRecords: store.qcRecords,
              saleLines: store.saleLines,
              saleEntries: store.saleEntries,
              interactions: store.interactions,
              purchases: store.purchases,
              purchaseLines: store.purchaseLines,
            }).replace("source=scan", "source=finder");
            return (
              <article
                key={product.id}
                role="link"
                tabIndex={0}
                onClick={() => router.push(primaryHref)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    router.push(primaryHref);
                  }
                }}
                className="cursor-pointer rounded-2xl bg-card p-3 shadow-canopy ring-1 ring-border/70 transition hover:bg-surface/20"
                aria-label={`Open ${product.title} passport`}
              >
                <div className="grid gap-3 md:grid-cols-[76px_minmax(0,1fr)_auto] md:items-center">
                  <div className="flex h-[72px] w-[72px] items-center justify-center overflow-hidden rounded-xl bg-surface text-center text-[11px] font-medium text-muted ring-1 ring-border/70">
                    {imageUrl ? <img src={imageUrl} alt={product.title} className="h-full w-full object-cover" /> : "Photo needed"}
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-full bg-sageSoft px-2.5 py-1 text-xs font-medium text-sageDark">{formatStatusLabel(index.currentVersion?.stage || product.status)}</span>
                      <span className="rounded-full bg-surface px-2.5 py-1 text-xs font-medium text-muted">{index.customerFacingStatus === "available" ? "Catalogue ready" : "Catalogue photo needed"}</span>
                    </div>
                    <h2 className="mt-2 truncate text-base font-semibold text-ink">{product.title}</h2>
                    <p className="mt-1 text-sm font-medium text-muted">
                      <span className="font-mono text-ink">{codes.productCode}</span> · {codes.shortCode} · {formatHumanLabel(product.product_type || product.category)}
                    </p>
                    <p className="mt-1 text-sm font-medium text-muted">
                      {locationName} · {index.currentVersion?.quantity ?? "Qty pending"} {index.currentVersion?.unit || ""} · {formatHumanLabel(product.status)}
                    </p>
                    {matchedFields.length > 0 && <p className="mt-1 text-xs font-medium text-muted">Matched {matchedFields.map(formatHumanLabel).join(", ")}</p>}
                  </div>
                  <div className="flex flex-wrap gap-2 md:flex-col" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
                    <Link href={`/print/barcode/${product.id}`} className="inline-flex min-h-9 items-center justify-center gap-2 rounded-xl bg-card px-3 text-sm font-medium text-ink ring-1 ring-border/70"><Printer size={15} />Print label</Link>
                  </div>
                </div>
              </article>
            );
          })}
        </section>
      ) : (
        <section className="rounded-2xl bg-card p-8 text-center shadow-canopy ring-1 ring-border/70">
          <Search className="mx-auto text-muted" size={32} />
          <h2 className="mt-3 text-lg font-semibold text-ink">No Product Passports found</h2>
          <p className="mt-1 text-sm font-medium text-muted">Try a product code, short code, barcode, supplier, worker, document number, or Visual Fingerprint attribute.</p>
        </section>
      )}
    </div>
  );
}

function FilterSelect({
  label,
  value,
  values,
  options,
  onChange,
}: {
  label: string;
  value: string;
  values?: string[];
  options?: Array<{ value: string; label: string }>;
  onChange: (value: string) => void;
}) {
  const resolved = options || (values || []).map((item) => ({ value: item, label: formatHumanLabel(item) }));
  return (
    <label className="grid gap-1">
      <span className="text-xs font-medium text-muted">{label}</span>
      <select value={value} onChange={(event) => onChange(event.target.value)} className="min-h-10 rounded-xl bg-card px-3 text-sm font-medium text-ink ring-1 ring-border/70">
        <option value="all">All</option>
        {resolved.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </label>
  );
}

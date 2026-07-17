"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useOSStore } from "@/lib/os-store";
import type * as T from "@/lib/os-types";
import {
  EmptyMasterState,
  formatMasterDate,
  formatMasterInr,
  MasterAddButton,
  MasterAddDrawer,
  MasterClearFilters,
  MasterContextPanel,
  MasterContextSection,
  MasterField,
  MasterFilterButton,
  MasterFilterPopover,
  MasterFilterSelect,
  MasterInfoRows,
  MasterIssueBadge,
  MasterLayout,
  MasterNeedsAttention,
  MasterPrimaryButton,
  MasterQuickFilters,
  MasterSearchBar,
  MasterSecondaryButton,
  MasterStatusBadge,
  MasterTable,
  MasterTableRow,
  MasterTabs,
  MasterTd,
  MasterTh,
  MasterToolbar,
  MasterVisualMarker,
  PreferenceChips,
  masterInputClass,
  topIssue,
  type MasterIssue,
} from "@/components/master/master-ui";

type MasterTabKey = "items" | "suppliers" | "customers";

const TABS: Array<{ key: MasterTabKey; label: string }> = [
  { key: "items", label: "Item Master" },
  { key: "suppliers", label: "Supplier Master" },
  { key: "customers", label: "Customer Master" },
];

function normalizeTab(value: string | null): MasterTabKey {
  if (value === "suppliers" || value === "customers" || value === "supplier-master" || value === "customer-master") {
    if (value === "supplier-master") return "suppliers";
    if (value === "customer-master") return "customers";
    return value as MasterTabKey;
  }
  if (value === "item-master" || value === "items") return "items";
  return "items";
}

function matchesQuery(values: Array<string | number | null | undefined>, query: string) {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return values.some((value) => String(value || "").toLowerCase().includes(q));
}

function itemTypeLabel(item: T.ItemMaster) {
  const cls = item.inventory_class;
  if (cls === "raw") return "Raw";
  if (cls === "semi_finished") return "Semi-finished";
  if (cls === "finished") return "Finished";
  if (cls === "service" || item.service_item) return "Service";
  const t = (item.item_type || "").toLowerCase();
  if (t.includes("raw") || t.includes("fabric") || t.includes("material")) return t.includes("material") ? "Material" : "Raw";
  if (t.includes("semi")) return "Semi-finished";
  if (t.includes("service")) return "Service";
  if (t.includes("finish") || t.includes("saree") || t.includes("lehenga") || t.includes("dupatta")) return "Finished";
  return item.item_type || "Material";
}

function itemTypeTone(label: string): "raw" | "semi" | "finished" | "service" | "neutral" {
  if (label === "Raw" || label === "Material") return "raw";
  if (label === "Semi-finished") return "semi";
  if (label === "Finished") return "finished";
  if (label === "Service") return "service";
  return "neutral";
}

function itemIssues(item: T.ItemMaster, hasImage: boolean): MasterIssue[] {
  const issues: MasterIssue[] = [];
  if (!item.business_item_code) issues.push({ label: "Code pending", tone: "warn" });
  if (!item.supplier_item_code) issues.push({ label: "Supplier item code missing", tone: "danger" });
  if (!item.hsn_sac) issues.push({ label: "HSN missing", tone: "warn" });
  if (!item.barcode) issues.push({ label: "Barcode missing", tone: "danger" });
  if (!hasImage) issues.push({ label: "Image missing", tone: "warn" });
  if (!item.fabric && !item.colour && !item.style) issues.push({ label: "Taxonomy incomplete", tone: "neutral" });
  if ((item.current_stock_quantity ?? 0) <= 0) issues.push({ label: "Stock is zero", tone: "danger" });
  return issues;
}

function barcodeStatus(item: T.ItemMaster): { label: string; tone: "ok" | "warn" | "danger" | "neutral" } {
  if (item.barcode) return { label: "Barcode set", tone: "ok" };
  if (item.business_item_code && !item.barcode) return { label: "Barcode pending", tone: "warn" };
  return { label: "Barcode missing", tone: "danger" };
}

function parseLocation(location?: string | null): { city: string; state: string } {
  if (!location) return { city: "—", state: "" };
  const parts = location.split(",").map((p) => p.trim()).filter(Boolean);
  if (parts.length >= 2) return { city: parts[0], state: parts.slice(1).join(", ") };
  return { city: location, state: "" };
}

function supplierIssues(party: T.ExternalParty, linkedItems: number, returnCount: number, hasPurchase: boolean): MasterIssue[] {
  const issues: MasterIssue[] = [];
  if (!party.supplier_code) issues.push({ label: "Code missing", tone: "warn" });
  if (!party.gstin) issues.push({ label: "GST missing", tone: "danger" });
  if (!linkedItems) issues.push({ label: "No linked items", tone: "neutral" });
  if (!hasPurchase) issues.push({ label: "Invoice mapping pending", tone: "warn" });
  if (returnCount > 0) issues.push({ label: "Return pending", tone: "info" });
  return issues;
}

function customerIssues(
  passport: T.CustomerPassport,
  prefs: string[],
  hasReturn: boolean,
  hasAlteration: boolean,
  daysSinceActivity: number | null,
): MasterIssue[] {
  const issues: MasterIssue[] = [];
  if (hasAlteration) issues.push({ label: "Alteration pending", tone: "info" });
  if (hasReturn) issues.push({ label: "Return pending", tone: "danger" });
  if (!prefs.length) issues.push({ label: "No preferences captured", tone: "neutral" });
  if (daysSinceActivity !== null && daysSinceActivity > 45) issues.push({ label: "Follow-up needed", tone: "warn" });
  return issues;
}

function daysBetween(iso?: string | null) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return Math.floor((Date.now() - d.getTime()) / (1000 * 60 * 60 * 24));
}

function useMasterTab() {
  const [activeTab, setActiveTabState] = useState<MasterTabKey>("items");

  useEffect(() => {
    const readTab = () => setActiveTabState(normalizeTab(new URLSearchParams(window.location.search).get("tab")));
    readTab();
    window.addEventListener("popstate", readTab);
    return () => window.removeEventListener("popstate", readTab);
  }, []);

  const setActiveTab = (tab: MasterTabKey) => {
    setActiveTabState(tab);
    const params = new URLSearchParams(window.location.search);
    params.set("tab", tab);
    window.history.replaceState(null, "", `/master?${params.toString()}`);
  };

  return { activeTab, setActiveTab };
}

/* ================================================================ ITEM */

function ItemMasterPanel() {
  const store = useOSStore();
  const router = useRouter();
  const filterAnchor = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [supplierFilter, setSupplierFilter] = useState("all");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [typeFilter, setTypeFilter] = useState("all");
  const [stockFilter, setStockFilter] = useState("all");
  const [quickFilter, setQuickFilter] = useState<string | null>(null);
  const [form, setForm] = useState({
    item_name: "",
    supplier_id: "",
    supplier_item_code: "",
    category: "Saree",
    inventory_class: "finished" as "raw" | "semi_finished" | "finished" | "service",
    default_unit: "pcs",
    hsn_sac: "",
    gst_rate: "5",
    barcode: "",
    opening_stock: "0",
  });
  const [saveError, setSaveError] = useState("");

  const suppliers = useMemo(
    () => store.parties.filter((p) => ["supplier", "manufacturer"].includes(p.party_type)),
    [store.parties],
  );
  const categories = useMemo(
    () => Array.from(new Set(store.itemMasters.map((i) => i.category).filter(Boolean))).sort(),
    [store.itemMasters],
  );

  const imageByItem = useMemo(() => {
    const map = new Map<string, string>();
    for (const product of store.products) {
      if (!product.item_master_id || map.has(product.item_master_id)) continue;
      const version = store.getCurrentProductVersion(product.id);
      const media = store.media.find((m) => m.product_id === product.id && m.media_type === "image");
      const url = version?.photo_url || media?.media_url || null;
      if (url) map.set(product.item_master_id, url);
    }
    return map;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store.products, store.media, store.productVersions, store.getCurrentProductVersion]);

  const linkedPassports = useMemo(() => {
    const map = new Map<string, T.Product[]>();
    for (const product of store.products) {
      if (!product.item_master_id) continue;
      const list = map.get(product.item_master_id) || [];
      list.push(product);
      map.set(product.item_master_id, list);
    }
    return map;
  }, [store.products]);

  const rows = useMemo(() => {
    return store.itemMasters.filter((item) => {
      if (!matchesQuery([item.item_name, item.supplier_item_code, item.business_item_code, item.category, item.supplier_name, item.barcode], query)) return false;
      if (supplierFilter !== "all" && item.supplier_id !== supplierFilter && item.supplier_name !== supplierFilter) return false;
      if (categoryFilter !== "all" && item.category !== categoryFilter) return false;
      if (typeFilter !== "all" && itemTypeLabel(item).toLowerCase() !== typeFilter) return false;
      const stock = item.current_stock_quantity ?? 0;
      if (stockFilter === "active" && stock <= 0) return false;
      if (stockFilter === "zero" && stock > 0) return false;
      const hasImage = imageByItem.has(item.id);
      if (quickFilter === "missing_code" && item.business_item_code) return false;
      if (quickFilter === "missing_hsn" && item.hsn_sac) return false;
      if (quickFilter === "missing_image" && hasImage) return false;
      if (quickFilter === "missing_taxonomy" && (item.fabric || item.colour || item.style)) return false;
      return true;
    });
  }, [store.itemMasters, query, supplierFilter, categoryFilter, typeFilter, stockFilter, quickFilter, imageByItem]);

  const selected = rows.find((r) => r.id === selectedId) || store.itemMasters.find((r) => r.id === selectedId) || null;
  const selectedIssues = selected ? itemIssues(selected, imageByItem.has(selected.id)) : [];
  const selectedPassports = selected ? linkedPassports.get(selected.id) || [] : [];
  const selectedLocation = selected?.preferred_location_id
    ? store.locations.find((l) => l.id === selected.preferred_location_id)
    : store.locations[0];
  const filtersActive = supplierFilter !== "all" || categoryFilter !== "all" || typeFilter !== "all" || stockFilter !== "all" || Boolean(quickFilter);

  const clearFilters = () => {
    setSupplierFilter("all");
    setCategoryFilter("all");
    setTypeFilter("all");
    setStockFilter("all");
    setQuickFilter(null);
  };

  const openDetail = (id: string) => router.push(`/inventory/items/${id}`);

  const saveItem = () => {
    if (!form.item_name.trim()) {
      setSaveError("Item name is required.");
      return;
    }
    const created = store.createItemMaster({
      item_name: form.item_name.trim(),
      supplier_id: form.supplier_id || null,
      supplier_item_code: form.supplier_item_code || null,
      category: form.category || "Uncategorised",
      item_type: form.inventory_class === "finished" ? "Finished" : form.inventory_class === "semi_finished" ? "Semi-finished" : form.inventory_class === "service" ? "Service" : "Raw",
      inventory_class: form.inventory_class,
      default_unit: form.default_unit || "pcs",
      hsn_sac: form.hsn_sac || null,
      barcode: form.barcode || null,
      current_stock_quantity: Number(form.opening_stock || 0),
      notes: form.gst_rate ? `GST ${form.gst_rate}%` : null,
    });
    if (!created) {
      setSaveError("Could not create item. Check required fields.");
      return;
    }
    setAddOpen(false);
    setSaveError("");
    setForm({ item_name: "", supplier_id: "", supplier_item_code: "", category: "Saree", inventory_class: "finished", default_unit: "pcs", hsn_sac: "", gst_rate: "5", barcode: "", opening_stock: "0" });
    setSelectedId(created.id);
  };

  return (
    <>
      <MasterToolbar>
        <MasterSearchBar value={query} onChange={setQuery} placeholder="Search item name, supplier code, category..." />
        <div ref={filterAnchor} className="relative">
          <MasterFilterButton active={filtersActive} open={filtersOpen} onClick={() => setFiltersOpen((v) => !v)} />
          <MasterFilterPopover open={filtersOpen} onClose={() => setFiltersOpen(false)} anchorRef={filterAnchor} title="Filter items">
            <MasterFilterSelect
              label="Supplier"
              value={supplierFilter}
              onChange={setSupplierFilter}
              options={[{ value: "all", label: "All Suppliers" }, ...suppliers.map((s) => ({ value: s.id, label: s.name }))]}
            />
            <MasterFilterSelect
              label="Category"
              value={categoryFilter}
              onChange={setCategoryFilter}
              options={[{ value: "all", label: "All Categories" }, ...categories.map((c) => ({ value: c, label: c }))]}
            />
            <MasterFilterSelect
              label="Type"
              value={typeFilter}
              onChange={setTypeFilter}
              options={[
                { value: "all", label: "All Types" },
                { value: "raw", label: "Raw" },
                { value: "semi-finished", label: "Semi-finished" },
                { value: "finished", label: "Finished" },
                { value: "service", label: "Service" },
                { value: "material", label: "Material" },
              ]}
            />
            <MasterFilterSelect
              label="Stock status"
              value={stockFilter}
              onChange={setStockFilter}
              options={[
                { value: "all", label: "All stock" },
                { value: "active", label: "Active (> 0)" },
                { value: "zero", label: "Zero stock" },
              ]}
            />
            <MasterQuickFilters
              value={quickFilter}
              onChange={setQuickFilter}
              options={[
                { value: "missing_code", label: "Missing code" },
                { value: "missing_hsn", label: "Missing HSN" },
                { value: "missing_image", label: "Missing image" },
                { value: "missing_taxonomy", label: "Missing taxonomy" },
              ]}
            />
            <MasterClearFilters onClick={clearFilters} />
          </MasterFilterPopover>
        </div>
        <MasterAddButton label="Add Item" onClick={() => setAddOpen(true)} />
      </MasterToolbar>

      <MasterLayout
        contextOpen={Boolean(selected)}
        context={
          selected ? (
            <MasterContextPanel title="Item Context" onClose={() => setSelectedId(null)}>
              <div className="mb-3 flex items-start gap-2.5">
                <MasterVisualMarker name={selected.item_name} imageUrl={imageByItem.get(selected.id)} />
                <div className="min-w-0">
                  <p className="truncate text-base font-bold text-[#213629]">{selected.item_name}</p>
                  <p className="text-[12px] text-[#776f63]">{selected.supplier_name || "No supplier"}</p>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    <MasterStatusBadge tone="neutral">{selected.category}</MasterStatusBadge>
                    <MasterStatusBadge tone={itemTypeTone(itemTypeLabel(selected))}>{itemTypeLabel(selected)}</MasterStatusBadge>
                  </div>
                </div>
              </div>

              <MasterNeedsAttention issues={selectedIssues} />

              <MasterContextSection title="Codes">
                <MasterInfoRows
                  rows={[
                    ["Internal code", selected.business_item_code || <span key="pending" className="italic text-[#963A2F]">Pending</span>],
                    ["Supplier code", selected.supplier_item_code || <span key="not-set" className="italic text-[#963A2F]">Not set</span>],
                    ["Barcode", <MasterStatusBadge key="barcode" tone={barcodeStatus(selected).tone}>{barcodeStatus(selected).label}</MasterStatusBadge>],
                  ]}
                />
              </MasterContextSection>

              <MasterContextSection title="Identity">
                <MasterInfoRows
                  rows={[
                    ["Category", selected.category],
                    ["Item type", itemTypeLabel(selected)],
                    ["Unit", selected.default_unit || "pcs"],
                    ["Material", selected.fabric || "—"],
                    ["Colour", selected.colour || "—"],
                    ["HSN / SAC", selected.hsn_sac || <span key="hsn-missing" className="italic text-[#963A2F]">Missing</span>],
                    ["GST %", selected.notes?.match(/GST\s+([\d.]+)/i)?.[1] ? `${selected.notes.match(/GST\s+([\d.]+)/i)?.[1]}%` : "—"],
                  ]}
                />
              </MasterContextSection>

              <MasterContextSection title="Stock">
                <MasterInfoRows
                  rows={[
                    ["Total stock", `${selected.current_stock_quantity ?? 0} ${selected.default_unit || "pcs"}`],
                    ["Status", (selected.current_stock_quantity ?? 0) > 0 ? "Active" : "Zero"],
                    ["Primary location", selectedLocation?.name || "—"],
                  ]}
                />
              </MasterContextSection>

              <MasterContextSection title="Last purchase">
                <MasterInfoRows
                  rows={[
                    ["Rate", formatMasterInr(selected.last_purchase_rate ?? selected.default_rate)],
                    ["Date", formatMasterDate(selected.last_purchase_date)],
                    ["Supplier", selected.supplier_name || "—"],
                  ]}
                />
              </MasterContextSection>

              <MasterContextSection title="Product Passport">
                {selectedPassports.length === 0 ? (
                  <p className="text-[12px] italic text-[#aca397]">No Product Passports yet</p>
                ) : selectedPassports.length === 1 ? (
                  <MasterPrimaryButton onClick={() => router.push(`/products/${selectedPassports[0].id}`)}>Open Product Passport</MasterPrimaryButton>
                ) : (
                  <div className="grid gap-2">
                    <MasterPrimaryButton onClick={() => router.push(`/products/${selectedPassports[0].id}`)}>Open latest Product Passport</MasterPrimaryButton>
                    <MasterSecondaryButton onClick={() => router.push(`/inventory/product-passport`)}>View all linked Product Passports</MasterSecondaryButton>
                  </div>
                )}
              </MasterContextSection>

              <div className="mt-4 grid gap-2 border-t border-[#e4d9c8] pt-3">
                <MasterPrimaryButton onClick={() => openDetail(selected.id)}>Open Item Detail</MasterPrimaryButton>
                <div className="flex gap-2">
                  <MasterSecondaryButton onClick={() => router.push(`/purchase?item=${selected.id}`)}>View Purchase History</MasterSecondaryButton>
                  <MasterSecondaryButton
                    disabled={!selected.supplier_id}
                    onClick={() => {
                      const person = selected.supplier_id ? store.personForParty(selected.supplier_id) : null;
                      if (person) router.push(`/profiles/${person.id}`);
                      else router.push("/master?tab=suppliers");
                    }}
                  >
                    Open Supplier Passport
                  </MasterSecondaryButton>
                </div>
              </div>
            </MasterContextPanel>
          ) : null
        }
      >
        {rows.length ? (
          <MasterTable
            minWidth={860}
            head={
              <>
                <MasterTh className="w-14">Visual</MasterTh>
                <MasterTh>Item</MasterTh>
                <MasterTh>Supplier Item Code</MasterTh>
                <MasterTh>Category / Type</MasterTh>
                <MasterTh className="w-28">Stock</MasterTh>
                <MasterTh className="w-40">Status / Issues</MasterTh>
              </>
            }
          >
            {rows.map((item) => {
              const issues = itemIssues(item, imageByItem.has(item.id));
              const issue = topIssue(issues)!;
              const stock = item.current_stock_quantity ?? 0;
              const type = itemTypeLabel(item);
              const code = item.supplier_item_code;
              const barcode = barcodeStatus(item);
              return (
                <MasterTableRow
                  key={item.id}
                  selected={selectedId === item.id}
                  onClick={() => setSelectedId(item.id)}
                  onDoubleClick={() => openDetail(item.id)}
                >
                  <MasterTd>
                    <MasterVisualMarker name={item.item_name} imageUrl={imageByItem.get(item.id)} />
                  </MasterTd>
                  <MasterTd>
                    <p className="font-semibold text-[#213629]">{item.item_name}</p>
                    <p className="text-[12px] text-[#776f63]">{item.supplier_name || "No supplier"}</p>
                  </MasterTd>
                  <MasterTd>
                    {code ? <p className="font-mono text-[12px] font-semibold">{code}</p> : <p className="text-[12px] italic text-[#963A2F]">Not set</p>}
                    <div className="mt-1">
                      <MasterStatusBadge tone={barcode.tone}>{barcode.label}</MasterStatusBadge>
                    </div>
                  </MasterTd>
                  <MasterTd>
                    <p className="font-medium">{item.category}</p>
                    <div className="mt-1">
                      <MasterStatusBadge tone={itemTypeTone(type)}>{type}</MasterStatusBadge>
                    </div>
                  </MasterTd>
                  <MasterTd>
                    <p className="font-semibold">
                      {stock} {item.default_unit || "pcs"}
                    </p>
                    <p className={`text-[12px] font-medium ${stock > 0 ? "text-[#2f6b45]" : "text-[#963A2F]"}`}>{stock > 0 ? "active" : "zero"}</p>
                  </MasterTd>
                  <MasterTd>
                    <MasterIssueBadge issue={issue.primary} more={issue.more} />
                  </MasterTd>
                </MasterTableRow>
              );
            })}
          </MasterTable>
        ) : (
          <EmptyMasterState>No matching items.</EmptyMasterState>
        )}
      </MasterLayout>

      <MasterAddDrawer
        open={addOpen}
        title="Add Item"
        onClose={() => setAddOpen(false)}
        footer={
          <div className="flex gap-2">
            <MasterSecondaryButton onClick={() => setAddOpen(false)}>Cancel</MasterSecondaryButton>
            <MasterPrimaryButton onClick={saveItem}>Save Item</MasterPrimaryButton>
          </div>
        }
      >
        <MasterField label="Item name">
          <input className={masterInputClass} value={form.item_name} onChange={(e) => setForm({ ...form, item_name: e.target.value })} placeholder="Blue Chanderi Saree" />
        </MasterField>
        <MasterField label="Supplier">
          <select className={masterInputClass} value={form.supplier_id} onChange={(e) => setForm({ ...form, supplier_id: e.target.value })}>
            <option value="">Select supplier</option>
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </MasterField>
        <MasterField label="Supplier item code">
          <input className={masterInputClass} value={form.supplier_item_code} onChange={(e) => setForm({ ...form, supplier_item_code: e.target.value })} placeholder="RT-BLU-77" />
        </MasterField>
        <div className="grid grid-cols-2 gap-3">
          <MasterField label="Category">
            <input className={masterInputClass} value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} />
          </MasterField>
          <MasterField label="Item type">
            <select className={masterInputClass} value={form.inventory_class} onChange={(e) => setForm({ ...form, inventory_class: e.target.value as typeof form.inventory_class })}>
              <option value="raw">Raw</option>
              <option value="semi_finished">Semi-finished</option>
              <option value="finished">Finished</option>
              <option value="service">Service</option>
            </select>
          </MasterField>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <MasterField label="Unit">
            <input className={masterInputClass} value={form.default_unit} onChange={(e) => setForm({ ...form, default_unit: e.target.value })} />
          </MasterField>
          <MasterField label="Opening stock">
            <input type="number" className={masterInputClass} value={form.opening_stock} onChange={(e) => setForm({ ...form, opening_stock: e.target.value })} />
          </MasterField>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <MasterField label="HSN / SAC">
            <input className={masterInputClass} value={form.hsn_sac} onChange={(e) => setForm({ ...form, hsn_sac: e.target.value })} />
          </MasterField>
          <MasterField label="GST %">
            <input className={masterInputClass} value={form.gst_rate} onChange={(e) => setForm({ ...form, gst_rate: e.target.value })} />
          </MasterField>
        </div>
        <MasterField label="Barcode">
          <input className={masterInputClass} value={form.barcode} onChange={(e) => setForm({ ...form, barcode: e.target.value })} placeholder="Optional barcode" />
        </MasterField>
        {saveError ? <p className="text-sm font-medium text-[#963A2F]">{saveError}</p> : null}
        <p className="mt-2 text-[12px] text-[#776f63]">Saves to the shared Item Master used by Purchase Entry and other operational forms.</p>
      </MasterAddDrawer>
    </>
  );
}

/* ============================================================= SUPPLIER */

function SupplierMasterPanel() {
  const store = useOSStore();
  const router = useRouter();
  const filterAnchor = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [locationFilter, setLocationFilter] = useState("all");
  const [quickFilter, setQuickFilter] = useState<string | null>(null);
  const [form, setForm] = useState({ name: "", supplier_code: "", gstin: "", phone: "", city: "", state: "", notes: "", active: true });
  const [saveError, setSaveError] = useState("");

  const suppliers = useMemo(
    () => store.parties.filter((p) => ["supplier", "manufacturer"].includes(p.party_type)),
    [store.parties],
  );

  const locations = useMemo(() => {
    const set = new Set<string>();
    for (const s of suppliers) {
      const { city } = parseLocation(s.location);
      if (city && city !== "—") set.add(city);
    }
    return Array.from(set).sort();
  }, [suppliers]);

  const enrichment = useMemo(() => {
    return suppliers.map((supplier) => {
      const linkedItems = store.itemMasters.filter((item) => item.supplier_id === supplier.id || item.supplier_name === supplier.name);
      const purchases = store.purchases.filter((p) => p.supplier_id === supplier.id);
      const lastPurchase = [...purchases].sort((a, b) => String(b.invoice_date || b.created_at).localeCompare(String(a.invoice_date || a.created_at)))[0] || null;
      const returnCount = store.purchaseReturns.filter((r) => r.supplier_id === supplier.id && r.status !== "closed" && r.status !== "cancelled").length;
      const { city, state } = parseLocation(supplier.location);
      const issues = supplierIssues(supplier, linkedItems.length, returnCount, purchases.length > 0);
      const inactive = Boolean(supplier.metadata?.inactive);
      return { supplier, linkedItems, lastPurchase, returnCount, city, state, issues, inactive };
    });
  }, [suppliers, store.itemMasters, store.purchases, store.purchaseReturns]);

  const rows = useMemo(() => {
    return enrichment.filter(({ supplier, city, linkedItems, lastPurchase, issues }) => {
      if (!matchesQuery([supplier.name, supplier.supplier_code, supplier.gstin, supplier.phone, city, supplier.location], query)) return false;
      if (locationFilter !== "all" && city !== locationFilter) return false;
      if (quickFilter === "missing_gst" && supplier.gstin) return false;
      if (quickFilter === "missing_code" && supplier.supplier_code) return false;
      if (quickFilter === "has_linked" && linkedItems.length === 0) return false;
      if (quickFilter === "has_purchase" && !lastPurchase) return false;
      if (quickFilter === "has_issues" && issues.length === 0) return false;
      return true;
    });
  }, [enrichment, query, locationFilter, quickFilter]);

  const selected = rows.find((r) => r.supplier.id === selectedId) || enrichment.find((r) => r.supplier.id === selectedId) || null;
  const filtersActive = locationFilter !== "all" || Boolean(quickFilter);

  const openDetail = (supplierId: string) => {
    const person = store.personForParty(supplierId);
    if (person) router.push(`/profiles/${person.id}`);
    else router.push(`/profiles/suppliers`);
  };

  const saveSupplier = () => {
    if (!form.name.trim()) {
      setSaveError("Supplier name is required.");
      return;
    }
    const location = [form.city, form.state].filter(Boolean).join(", ") || null;
    const created = store.createExternalParty({
      name: form.name.trim(),
      party_type: "supplier",
      supplier_code: form.supplier_code || null,
      gstin: form.gstin || null,
      phone: form.phone || null,
      location,
      notes: form.notes || null,
    });
    if (!created) {
      setSaveError("Could not create supplier.");
      return;
    }
    setAddOpen(false);
    setSaveError("");
    setForm({ name: "", supplier_code: "", gstin: "", phone: "", city: "", state: "", notes: "", active: true });
    setSelectedId(created.id);
  };

  return (
    <>
      <MasterToolbar>
        <MasterSearchBar value={query} onChange={setQuery} placeholder="Search supplier name, code, GSTIN, city..." />
        <div ref={filterAnchor} className="relative">
          <MasterFilterButton active={filtersActive} open={filtersOpen} onClick={() => setFiltersOpen((v) => !v)} />
          <MasterFilterPopover open={filtersOpen} onClose={() => setFiltersOpen(false)} anchorRef={filterAnchor} title="Filter suppliers">
            <MasterFilterSelect
              label="Location"
              value={locationFilter}
              onChange={setLocationFilter}
              options={[{ value: "all", label: "All locations" }, ...locations.map((l) => ({ value: l, label: l }))]}
            />
            <MasterQuickFilters
              value={quickFilter}
              onChange={setQuickFilter}
              options={[
                { value: "missing_gst", label: "Missing GST" },
                { value: "missing_code", label: "Missing code" },
                { value: "has_linked", label: "Has linked items" },
                { value: "has_purchase", label: "Has purchase history" },
                { value: "has_issues", label: "Has issues" },
              ]}
            />
            <MasterClearFilters
              onClick={() => {
                setLocationFilter("all");
                setQuickFilter(null);
              }}
            />
          </MasterFilterPopover>
        </div>
        <MasterAddButton label="Add Supplier" onClick={() => setAddOpen(true)} />
      </MasterToolbar>

      <MasterLayout
        contextOpen={Boolean(selected)}
        context={
          selected ? (
            <MasterContextPanel title="Supplier Context" onClose={() => setSelectedId(null)}>
              <div className="mb-3">
                <p className="text-base font-bold text-[#213629]">{selected.supplier.name}</p>
                <div className="mt-1">
                  <MasterStatusBadge tone={selected.inactive ? "neutral" : "ok"}>{selected.inactive ? "inactive" : "active"}</MasterStatusBadge>
                </div>
              </div>

              <MasterNeedsAttention issues={selected.issues} />

              <MasterContextSection title="Identity">
                <MasterInfoRows
                  rows={[
                    ["Supplier code", selected.supplier.supplier_code || <span key="sup-code" className="italic text-[#963A2F]">Not set</span>],
                    ["GSTIN", selected.supplier.gstin || <span key="gst" className="italic text-[#963A2F]">GST missing</span>],
                    ["Phone", selected.supplier.phone || "—"],
                    ["Location", selected.supplier.location || "—"],
                  ]}
                />
              </MasterContextSection>

              <MasterContextSection title="Activity">
                <MasterInfoRows
                  rows={[
                    ["Linked items", `${selected.linkedItems.length} items`],
                    ["Last purchase", formatMasterDate(selected.lastPurchase?.invoice_date || selected.lastPurchase?.created_at)],
                    ["Last amount", selected.lastPurchase ? formatMasterInr(selected.lastPurchase.total) : "—"],
                    ["Returns", String(selected.returnCount)],
                  ]}
                />
              </MasterContextSection>

              <div className="mt-4 grid gap-2 border-t border-[#e4d9c8] pt-3">
                <MasterPrimaryButton onClick={() => openDetail(selected.supplier.id)}>Open Supplier Detail</MasterPrimaryButton>
                <div className="flex gap-2">
                  <MasterSecondaryButton onClick={() => router.push(`/master?tab=items`)}>View Linked Items</MasterSecondaryButton>
                  <MasterSecondaryButton onClick={() => router.push(`/purchase?supplier=${selected.supplier.id}`)}>View Purchase History</MasterSecondaryButton>
                </div>
                <MasterSecondaryButton onClick={() => openDetail(selected.supplier.id)}>Edit Supplier</MasterSecondaryButton>
              </div>
            </MasterContextPanel>
          ) : null
        }
      >
        {rows.length ? (
          <MasterTable
            minWidth={920}
            head={
              <>
                <MasterTh>Supplier</MasterTh>
                <MasterTh>Supplier Code</MasterTh>
                <MasterTh>GST / Phone</MasterTh>
                <MasterTh>Location</MasterTh>
                <MasterTh className="w-24">Linked Items</MasterTh>
                <MasterTh>Last Purchase</MasterTh>
                <MasterTh className="w-40">Issues</MasterTh>
              </>
            }
          >
            {rows.map((row) => {
              const issue = topIssue(row.issues)!;
              return (
                <MasterTableRow
                  key={row.supplier.id}
                  selected={selectedId === row.supplier.id}
                  onClick={() => setSelectedId(row.supplier.id)}
                  onDoubleClick={() => openDetail(row.supplier.id)}
                >
                  <MasterTd>
                    <p className="font-semibold">{row.supplier.name}</p>
                    <div className="mt-1">
                      <MasterStatusBadge tone={row.inactive ? "neutral" : "ok"}>{row.inactive ? "inactive" : "active"}</MasterStatusBadge>
                    </div>
                  </MasterTd>
                  <MasterTd>
                    {row.supplier.supplier_code ? (
                      <span className="font-mono text-[12px] font-semibold">{row.supplier.supplier_code}</span>
                    ) : (
                      <span className="text-[12px] italic text-[#963A2F]">Not set</span>
                    )}
                  </MasterTd>
                  <MasterTd>
                    {row.supplier.gstin ? <p className="font-mono text-[12px]">{row.supplier.gstin}</p> : <p className="text-[12px] italic text-[#963A2F]">GST missing</p>}
                    <p className="text-[12px] text-[#776f63]">{row.supplier.phone || "—"}</p>
                  </MasterTd>
                  <MasterTd>
                    <p className="font-semibold">{row.city}</p>
                    {row.state ? <p className="text-[12px] text-[#776f63]">{row.state}</p> : null}
                  </MasterTd>
                  <MasterTd>
                    <p className="font-semibold">{row.linkedItems.length}</p>
                  </MasterTd>
                  <MasterTd>
                    {row.lastPurchase ? (
                      <>
                        <p className="font-medium">{formatMasterDate(row.lastPurchase.invoice_date || row.lastPurchase.created_at)}</p>
                        <p className="text-[12px] text-[#776f63]">{formatMasterInr(row.lastPurchase.total)}</p>
                      </>
                    ) : (
                      <span className="text-[12px] italic text-[#aca397]">No purchase yet</span>
                    )}
                  </MasterTd>
                  <MasterTd>
                    <MasterIssueBadge issue={issue.primary} more={issue.more} />
                  </MasterTd>
                </MasterTableRow>
              );
            })}
          </MasterTable>
        ) : (
          <EmptyMasterState>No matching suppliers.</EmptyMasterState>
        )}
      </MasterLayout>

      <MasterAddDrawer
        open={addOpen}
        title="Add Supplier"
        onClose={() => setAddOpen(false)}
        footer={
          <div className="flex gap-2">
            <MasterSecondaryButton onClick={() => setAddOpen(false)}>Cancel</MasterSecondaryButton>
            <MasterPrimaryButton onClick={saveSupplier}>Save Supplier</MasterPrimaryButton>
          </div>
        }
      >
        <MasterField label="Supplier name">
          <input className={masterInputClass} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </MasterField>
        <MasterField label="Supplier code">
          <input className={masterInputClass} value={form.supplier_code} onChange={(e) => setForm({ ...form, supplier_code: e.target.value })} />
        </MasterField>
        <MasterField label="GSTIN">
          <input className={masterInputClass} value={form.gstin} onChange={(e) => setForm({ ...form, gstin: e.target.value })} />
        </MasterField>
        <MasterField label="Phone">
          <input className={masterInputClass} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
        </MasterField>
        <div className="grid grid-cols-2 gap-3">
          <MasterField label="City">
            <input className={masterInputClass} value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} />
          </MasterField>
          <MasterField label="State">
            <input className={masterInputClass} value={form.state} onChange={(e) => setForm({ ...form, state: e.target.value })} />
          </MasterField>
        </div>
        <MasterField label="Notes">
          <input className={masterInputClass} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
        </MasterField>
        <label className="mb-3 flex items-center gap-2 text-sm font-medium text-[#213629]">
          <input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} className="accent-[#17452f]" />
          Active supplier
        </label>
        {saveError ? <p className="text-sm font-medium text-[#963A2F]">{saveError}</p> : null}
      </MasterAddDrawer>
    </>
  );
}

/* ============================================================= CUSTOMER */

function CustomerMasterPanel() {
  const store = useOSStore();
  const router = useRouter();
  const filterAnchor = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [quickFilter, setQuickFilter] = useState<string | null>(null);
  const [form, setForm] = useState({ name: "", phone: "", preferences: "", notes: "", active: true });
  const [saveError, setSaveError] = useState("");

  const enrichment = useMemo(() => {
    return store.customerPassports.map((passport) => {
      const prefs = [
        ...passport.preferred_colours,
        ...passport.preferred_fabrics,
        ...passport.preferred_occasions,
        ...passport.preferred_categories,
      ].filter(Boolean);
      const sales = store.saleEntries.filter((s) => s.customer_passport_id === passport.id || s.customer_id === passport.customer_id);
      const interactions = store.interactions.filter((i) => i.customer_passport_id === passport.id || i.customer_id === passport.customer_id);
      const lastSale = [...sales].sort((a, b) => String(b.sale_date || b.created_at).localeCompare(String(a.sale_date || a.created_at)))[0] || null;
      const lastInteraction = [...interactions].sort((a, b) => b.created_at.localeCompare(a.created_at))[0] || null;
      const lastActivity = lastSale?.sale_date || lastSale?.created_at || lastInteraction?.created_at || passport.updated_at || passport.created_at;
      const hasReturn = store.salesReturns.some(
        (r) =>
          (r.customer_passport_id === passport.id || r.customer_id === passport.customer_id) &&
          r.status !== "cancelled",
      );
      const hasAlteration = store.alterationRequests.some(
        (a) =>
          (a.customer_id === passport.customer_id || a.customer_passport_id === passport.id) &&
          !["done", "cancelled", "completed", "closed"].includes(a.status),
      );
      const recentProducts = interactions
        .map((i) => store.products.find((p) => p.id === i.product_id))
        .filter(Boolean)
        .filter((p, idx, arr) => arr.findIndex((x) => x!.id === p!.id) === idx)
        .slice(0, 4) as T.Product[];
      const issues = customerIssues(passport, prefs, hasReturn, hasAlteration, daysBetween(lastActivity));
      const inactive = passport.status === "inactive";
      return {
        passport,
        prefs,
        purchaseCount: sales.length,
        lastActivity,
        hasReturn,
        hasAlteration,
        recentProducts,
        issues,
        inactive,
        daysSince: daysBetween(lastActivity),
      };
    });
  }, [store.customerPassports, store.saleEntries, store.interactions, store.salesReturns, store.alterationRequests, store.products]);

  const rows = useMemo(() => {
    return enrichment.filter((row) => {
      if (!matchesQuery([row.passport.display_name, row.passport.primary_phone, ...row.prefs, row.passport.internal_notes], query)) return false;
      if (quickFilter === "active" && row.inactive) return false;
      if (quickFilter === "has_prefs" && row.prefs.length === 0) return false;
      if (quickFilter === "recent" && (row.daysSince === null || row.daysSince > 30)) return false;
      if (quickFilter === "has_returns" && !row.hasReturn) return false;
      if (quickFilter === "has_alterations" && !row.hasAlteration) return false;
      if (quickFilter === "follow_up" && !row.issues.some((i) => i.label === "Follow-up needed")) return false;
      return true;
    });
  }, [enrichment, query, quickFilter]);

  const selected = rows.find((r) => r.passport.id === selectedId) || enrichment.find((r) => r.passport.id === selectedId) || null;

  const openDetail = (passportId: string) => router.push(`/sales/customers/${passportId}`);

  const saveCustomer = () => {
    if (!form.name.trim() && !form.phone.trim()) {
      setSaveError("Customer name or phone is required.");
      return;
    }
    const created = store.createCustomer({
      name: form.name.trim() || "Walk-in customer",
      phone: form.phone || null,
      status: form.active ? (form.phone ? "active" : "walk_in") : "inactive",
      notes: form.notes || null,
    });
    if (!created) {
      setSaveError("Could not create customer.");
      return;
    }
    const prefs = form.preferences
      .split(",")
      .map((p) => p.trim())
      .filter(Boolean);
    for (const pref of prefs.slice(0, 6)) {
      store.addCustomerPreference(created.passport.id, "style", pref);
    }
    if (prefs.length) {
      store.updateCustomerPassport(created.passport.id, {
        preferred_colours: prefs.filter((_, i) => i % 3 === 0),
        preferred_fabrics: prefs.filter((_, i) => i % 3 === 1),
        preferred_occasions: prefs.filter((_, i) => i % 3 === 2),
      });
    }
    setAddOpen(false);
    setSaveError("");
    setForm({ name: "", phone: "", preferences: "", notes: "", active: true });
    setSelectedId(created.passport.id);
  };

  return (
    <>
      <MasterToolbar>
        <MasterSearchBar value={query} onChange={setQuery} placeholder="Search customer name, phone, preferences..." />
        <div ref={filterAnchor} className="relative">
          <MasterFilterButton active={Boolean(quickFilter)} open={filtersOpen} onClick={() => setFiltersOpen((v) => !v)} />
          <MasterFilterPopover open={filtersOpen} onClose={() => setFiltersOpen(false)} anchorRef={filterAnchor} title="Filter customers">
            <MasterQuickFilters
              value={quickFilter}
              onChange={setQuickFilter}
              options={[
                { value: "active", label: "Active customers" },
                { value: "has_prefs", label: "Has preferences" },
                { value: "recent", label: "Recent activity" },
                { value: "has_returns", label: "Has returns" },
                { value: "has_alterations", label: "Has alterations" },
                { value: "follow_up", label: "Follow-up needed" },
              ]}
            />
            <MasterClearFilters onClick={() => setQuickFilter(null)} />
          </MasterFilterPopover>
        </div>
        <MasterAddButton label="Add Customer" onClick={() => setAddOpen(true)} />
      </MasterToolbar>

      <MasterLayout
        contextOpen={Boolean(selected)}
        context={
          selected ? (
            <MasterContextPanel title="Customer Context" onClose={() => setSelectedId(null)}>
              <div className="mb-3">
                <p className="text-base font-bold text-[#213629]">{selected.passport.display_name}</p>
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <MasterStatusBadge tone={selected.inactive ? "neutral" : "ok"}>{selected.inactive ? "inactive" : "active"}</MasterStatusBadge>
                  <span className="text-[12px] text-[#776f63]">{selected.passport.primary_phone || "No phone"}</span>
                </div>
              </div>

              <MasterNeedsAttention issues={selected.issues} />

              <MasterContextSection title="Preferences">
                <PreferenceChips values={selected.prefs} />
              </MasterContextSection>

              <MasterContextSection title="Activity">
                <MasterInfoRows
                  rows={[
                    ["Last activity", formatMasterDate(selected.lastActivity)],
                    ["Total purchases", String(selected.purchaseCount)],
                  ]}
                />
              </MasterContextSection>

              <MasterContextSection title="Recent products">
                {selected.recentProducts.length ? (
                  <ul className="grid gap-1">
                    {selected.recentProducts.map((p) => (
                      <li key={p.id} className="truncate text-[13px] font-medium text-[#213629]">
                        {p.title}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-[12px] italic text-[#aca397]">No recent products</p>
                )}
              </MasterContextSection>

              <div className="mt-4 grid gap-2 border-t border-[#e4d9c8] pt-3">
                <MasterPrimaryButton onClick={() => openDetail(selected.passport.id)}>Open Customer Detail</MasterPrimaryButton>
                <div className="flex gap-2">
                  <MasterSecondaryButton onClick={() => router.push(`/sales?customer=${selected.passport.id}`)}>View Purchases</MasterSecondaryButton>
                  <MasterSecondaryButton onClick={() => router.push(`/sales?customer=${selected.passport.id}&action=sale`)}>Start Sale</MasterSecondaryButton>
                </div>
                <MasterSecondaryButton onClick={() => openDetail(selected.passport.id)}>Edit Customer</MasterSecondaryButton>
              </div>
            </MasterContextPanel>
          ) : null
        }
      >
        {rows.length ? (
          <MasterTable
            minWidth={860}
            head={
              <>
                <MasterTh>Customer</MasterTh>
                <MasterTh>Phone</MasterTh>
                <MasterTh>Preferences</MasterTh>
                <MasterTh className="w-32">Last Activity</MasterTh>
                <MasterTh className="w-24">Purchases</MasterTh>
                <MasterTh className="w-44">Issues / Notes</MasterTh>
              </>
            }
          >
            {rows.map((row) => {
              const issue = topIssue(row.issues)!;
              return (
                <MasterTableRow
                  key={row.passport.id}
                  selected={selectedId === row.passport.id}
                  onClick={() => setSelectedId(row.passport.id)}
                  onDoubleClick={() => openDetail(row.passport.id)}
                >
                  <MasterTd>
                    <p className="font-semibold">{row.passport.display_name}</p>
                    <p className={`text-[12px] font-medium ${row.inactive ? "text-[#aca397]" : "text-[#2f6b45]"}`}>{row.inactive ? "inactive" : "active"}</p>
                  </MasterTd>
                  <MasterTd>
                    <span className="text-[13px]">{row.passport.primary_phone || "—"}</span>
                  </MasterTd>
                  <MasterTd>
                    <PreferenceChips values={row.prefs} />
                  </MasterTd>
                  <MasterTd>
                    <span className="font-medium">{formatMasterDate(row.lastActivity)}</span>
                  </MasterTd>
                  <MasterTd>
                    <span className="font-semibold">{row.purchaseCount}</span>
                  </MasterTd>
                  <MasterTd>
                    <MasterIssueBadge issue={issue.primary} more={issue.more} />
                  </MasterTd>
                </MasterTableRow>
              );
            })}
          </MasterTable>
        ) : (
          <EmptyMasterState>No matching customers.</EmptyMasterState>
        )}
      </MasterLayout>

      <MasterAddDrawer
        open={addOpen}
        title="Add Customer"
        onClose={() => setAddOpen(false)}
        footer={
          <div className="flex gap-2">
            <MasterSecondaryButton onClick={() => setAddOpen(false)}>Cancel</MasterSecondaryButton>
            <MasterPrimaryButton onClick={saveCustomer}>Save Customer</MasterPrimaryButton>
          </div>
        }
      >
        <MasterField label="Customer name">
          <input className={masterInputClass} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </MasterField>
        <MasterField label="Phone">
          <input className={masterInputClass} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="+91 …" />
        </MasterField>
        <MasterField label="Preferences">
          <input className={masterInputClass} value={form.preferences} onChange={(e) => setForm({ ...form, preferences: e.target.value })} placeholder="blue, pastel, chanderi" />
        </MasterField>
        <MasterField label="Notes">
          <input className={masterInputClass} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
        </MasterField>
        <label className="mb-3 flex items-center gap-2 text-sm font-medium text-[#213629]">
          <input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} className="accent-[#17452f]" />
          Active customer
        </label>
        {saveError ? <p className="text-sm font-medium text-[#963A2F]">{saveError}</p> : null}
      </MasterAddDrawer>
    </>
  );
}

/* ============================================================= PAGE SHELL */

export function MasterWorkspace() {
  const { activeTab, setActiveTab } = useMasterTab();

  return (
    <div className="min-h-[calc(100vh-8rem)] bg-paper text-ink">
      <MasterTabs tabs={TABS} active={activeTab} onChange={(key) => setActiveTab(key as MasterTabKey)} />
      {activeTab === "items" && <ItemMasterPanel />}
      {activeTab === "suppliers" && <SupplierMasterPanel />}
      {activeTab === "customers" && <CustomerMasterPanel />}
    </div>
  );
}

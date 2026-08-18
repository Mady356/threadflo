"use client";

import { ChangeEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useOSStore } from "@/lib/os-store";
import { getAttentionActionLabel, getItemGstRate, getItemNeedsAttention, getNextRecommendedAction, withItemGstRate } from "@/lib/worker-item-details";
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
type RecordKind = "item" | "supplier" | "customer";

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

function isRecordUtilityAction(key?: string | null) {
  return Boolean(key && ["code", "barcode", "print_label", "label", "update_hsn", "update_gst", "hsn", "gst", "supplier_code"].includes(key));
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

type DiscoveryRecord = {
  item: T.ItemMaster;
  product: T.Product | null;
  supplier: T.ExternalParty | null;
  location: T.InventoryLocation | null;
  imageUrl: string | null;
  stockLabel: string;
  stockStatus: "in_stock" | "low_stock" | "out_of_stock";
  nextAction: string;
  searchText: string;
};

function visualDiscoveryStatus(item: T.ItemMaster): DiscoveryRecord["stockStatus"] {
  const qty = item.current_stock_quantity ?? 0;
  if (qty <= 0) return "out_of_stock";
  if (qty <= 2) return "low_stock";
  return "in_stock";
}

function visualDiscoveryGroupLabel(record: DiscoveryRecord, groupBy: string) {
  if (groupBy === "category") return record.item.category || "Uncategorised";
  if (groupBy === "colour") return record.item.colour || "Colour not set";
  if (groupBy === "fabric") return record.item.fabric || "Fabric not set";
  if (groupBy === "location") return record.location?.name || "Location not set";
  if (groupBy === "stock") {
    if (record.stockStatus === "in_stock") return "In stock";
    if (record.stockStatus === "low_stock") return "Low stock";
    return "Out of stock";
  }
  if (groupBy === "supplier") return record.supplier?.name || record.item.supplier_name || "Supplier not set";
  if (groupBy === "production_stage") return record.item.item_type || record.product?.status || "Stage not set";
  if (groupBy === "issue") return record.nextAction || "Review";
  if (groupBy === "sale_readiness") {
    if ((record.item.sale_rate ?? 0) > 0 && record.stockStatus !== "out_of_stock") return "Sale ready";
    if ((record.item.sale_rate ?? 0) > 0) return "Price set, stock needed";
    return "Price not set";
  }
  return "All items";
}

function sortDiscoveryRecords(records: DiscoveryRecord[], sortBy: string) {
  const next = [...records];
  return next.sort((a, b) => {
    if (sortBy === "stock") return (b.item.current_stock_quantity ?? 0) - (a.item.current_stock_quantity ?? 0);
    if (sortBy === "name") return a.item.item_name.localeCompare(b.item.item_name);
    if (sortBy === "category") return (a.item.category || "").localeCompare(b.item.category || "");
    if (sortBy === "supplier") return (a.supplier?.name || a.item.supplier_name || "").localeCompare(b.supplier?.name || b.item.supplier_name || "");
    if (sortBy === "issue") return a.nextAction.localeCompare(b.nextAction);
    if (sortBy === "last_purchase") return String(b.product?.created_at || b.item.created_at || "").localeCompare(String(a.product?.created_at || a.item.created_at || ""));
    if (sortBy === "status") return a.stockStatus.localeCompare(b.stockStatus);
    return new Date(b.item.updated_at || b.item.created_at || "").getTime() - new Date(a.item.updated_at || a.item.created_at || "").getTime();
  });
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
  const [viewMode, setViewMode] = useState<"table" | "visual">("table");
  const [visualGroupBy, setVisualGroupBy] = useState("category");
  const [visualSortBy, setVisualSortBy] = useState("updated");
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
  const [editingItem, setEditingItem] = useState(false);
  const [editingField, setEditingField] = useState<string | null>(null);
  const [relationView, setRelationView] = useState<"item" | "supplier" | "movements">("item");
  const [detailDraft, setDetailDraft] = useState({
    item_name: "",
    supplier_item_code: "",
    category: "",
    item_type: "",
    default_unit: "",
    fabric: "",
    colour: "",
    hsn_sac: "",
    gst_rate: "",
  });
  const [detailStatus, setDetailStatus] = useState("");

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
  const selectedPassports = selected ? linkedPassports.get(selected.id) || [] : [];
  const selectedProduct = selectedPassports[0] || null;
  const selectedVersion = selectedProduct ? store.getCurrentProductVersion(selectedProduct.id) : null;
  const selectedUnit = selectedProduct ? store.inventoryUnits.find((unit) => unit.product_id === selectedProduct.id) || null : null;
  const selectedSupplier = selected?.supplier_id
    ? store.parties.find((party) => party.id === selected.supplier_id) || null
    : store.parties.find((party) => party.name === selected?.supplier_name) || null;
  const selectedLocation = selected?.preferred_location_id
    ? store.locations.find((l) => l.id === selected.preferred_location_id)
    : store.locations[0];
  const selectedPurchaseLinked = selected ? store.purchaseLines.some((line) => {
    const linkedLine = line as T.PurchaseLineItem & { item_master_id?: string | null; product_passport_id?: string | null };
    return linkedLine.item_master_id === selected.id || selectedPassports.some((product) => product.id === linkedLine.product_id || product.id === linkedLine.product_passport_id);
  }) : false;
  const selectedActiveJob = selectedProduct ? store.jobIssueSlips.find((slip) => {
    const lines = slip.line_items || [];
    return slip.product_id === selectedProduct.id || lines.some((line) => line.product_passport_id === selectedProduct.id);
  }) || null : null;
  const selectedHasQcIssue = selectedProduct ? store.qcRecords.some((record) => record.product_id === selectedProduct.id && !["resolved", "accepted_with_discount"].includes(record.resolution_status)) : false;
  const selectedBarcodePrinted = Boolean(selectedProduct?.label_printed || selected?.label_printed);
  const selectedRecord = selected ? {
    product: selectedProduct,
    item: selected,
    version: selectedVersion,
    inventoryUnit: selectedUnit,
    location: selectedLocation,
    supplier: selectedSupplier,
    invoiceLinked: selectedPurchaseLinked,
    hasOpenQcIssue: selectedHasQcIssue,
    activeJobDueDate: selectedActiveJob?.expected_return_date || null,
    barcodeLabelPrinted: selectedBarcodePrinted,
  } : null;
  const selectedNextAction = selectedRecord ? getNextRecommendedAction(selectedRecord) : null;
  const selectedAttention = selectedRecord ? getItemNeedsAttention(selectedRecord) : [];
  const filtersActive = supplierFilter !== "all" || categoryFilter !== "all" || typeFilter !== "all" || stockFilter !== "all" || Boolean(quickFilter);
  const visualRecords = useMemo<DiscoveryRecord[]>(() => {
    return rows.map((item) => {
      const product = linkedPassports.get(item.id)?.[0] || null;
      const supplier = item.supplier_id
        ? store.parties.find((party) => party.id === item.supplier_id) || null
        : store.parties.find((party) => party.name === item.supplier_name) || null;
      const unit = product ? store.inventoryUnits.find((entry) => entry.product_id === product.id) || null : null;
      const location = (item.preferred_location_id && store.locations.find((entry) => entry.id === item.preferred_location_id))
        || (unit?.location_id && store.locations.find((entry) => entry.id === unit.location_id))
        || store.locations[0]
        || null;
      const stockStatus = visualDiscoveryStatus(item);
      const itemRecord = product
        ? {
            product,
            item,
            version: store.getCurrentProductVersion(product.id),
            inventoryUnit: unit,
            location,
            supplier,
            invoiceLinked: true,
            barcodeLabelPrinted: Boolean(product.label_printed || item.label_printed),
            hasOpenQcIssue: store.qcRecords.some((record) => record.product_id === product.id && !["resolved", "accepted_with_discount"].includes(record.resolution_status)),
            activeJobDueDate: null,
          }
        : null;
      const action = itemRecord ? getNextRecommendedAction(itemRecord).label : !item.business_item_code ? "Generate code" : !item.barcode ? "Generate barcode" : "Review item";
      const searchText = [
        item.item_name,
        item.business_item_code,
        item.barcode,
        item.supplier_item_code,
        item.category,
        item.item_type,
        item.fabric,
        item.colour,
        item.style,
        item.work_style,
        item.occasion,
        item.embroidery,
        supplier?.name,
        supplier?.supplier_code,
        location?.name,
        product?.title,
        product?.business_product_code,
        product?.barcode_value,
      ].filter(Boolean).join(" ");
      return {
        item,
        product,
        supplier,
        location,
        imageUrl: imageByItem.get(item.id) || null,
        stockLabel: `${item.current_stock_quantity ?? 0} ${item.default_unit || "pcs"}`,
        stockStatus,
        nextAction: action,
        searchText,
      };
    });
  }, [imageByItem, linkedPassports, rows, store]);
  const visualGroupOptions = useMemo(() => {
    const options = [
      { value: "category", label: "Category" },
      { value: "supplier", label: "Supplier" },
      { value: "location", label: "Location" },
      { value: "stock", label: "Stock status" },
      { value: "issue", label: "Next action" },
    ];
    if (visualRecords.some((record) => Boolean(record.item.colour))) options.splice(1, 0, { value: "colour", label: "Colour family" });
    if (visualRecords.some((record) => Boolean(record.item.fabric))) options.splice(2, 0, { value: "fabric", label: "Fabric / material" });
    if (visualRecords.some((record) => Boolean(record.item.item_type || record.product?.status))) options.push({ value: "production_stage", label: "Production stage" });
    if (visualRecords.some((record) => Boolean(record.item.sale_rate))) options.push({ value: "sale_readiness", label: "Sale readiness" });
    options.push({ value: "none", label: "No grouping" });
    return options;
  }, [visualRecords]);
  const groupedVisualRecords = useMemo(() => {
    const sorted = sortDiscoveryRecords(visualRecords, visualSortBy);
    const groups = new Map<string, DiscoveryRecord[]>();
    sorted.forEach((record) => {
      const label = visualDiscoveryGroupLabel(record, visualGroupBy);
      groups.set(label, [...(groups.get(label) || []), record]);
    });
    return Array.from(groups.entries());
  }, [visualGroupBy, visualRecords, visualSortBy]);

  useEffect(() => {
    if (!selected) return;
    setDetailDraft({
      item_name: selected.item_name || "",
      supplier_item_code: selected.supplier_item_code || "",
      category: selected.category || "",
      item_type: selected.item_type || itemTypeLabel(selected),
      default_unit: selected.default_unit || "pcs",
      fabric: selected.fabric || "",
      colour: selected.colour || "",
      hsn_sac: selected.hsn_sac || "",
      gst_rate: getItemGstRate(selected),
    });
    setEditingItem(false);
    setEditingField(null);
    setRelationView("item");
    setDetailStatus("");
  }, [selected]);

  const clearFilters = () => {
    setSupplierFilter("all");
    setCategoryFilter("all");
    setTypeFilter("all");
    setStockFilter("all");
    setQuickFilter(null);
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const itemId = params.get("item");
    const item = itemId ? store.itemMasters.find((row) => row.id === itemId) : null;
    if (item) setSelectedId(item.id);
  }, [store.itemMasters]);

  const openDetail = (id: string) => {
    const item = store.itemMasters.find((row) => row.id === id);
    if (item) setSelectedId(item.id);
    const params = new URLSearchParams(window.location.search);
    params.set("tab", "items");
    params.set("item", id);
    window.history.replaceState(null, "", `/master?${params.toString()}`);
  };

  const updateSelected = (patch: Parameters<typeof store.updateItemMaster>[1]) => {
    if (!selected) return;
    store.updateItemMaster(selected.id, patch);
    setEditingItem(false);
    setEditingField(null);
  };

  const saveSelectedDetails = () => {
    if (!selected) return;
    updateSelected({
      item_name: detailDraft.item_name || selected.item_name,
      supplier_item_code: detailDraft.supplier_item_code || null,
      category: detailDraft.category || "Uncategorised",
      item_type: detailDraft.item_type || "Material",
      default_unit: detailDraft.default_unit || null,
      fabric: detailDraft.fabric || null,
      colour: detailDraft.colour || null,
      hsn_sac: detailDraft.hsn_sac || null,
      notes: withItemGstRate(selected, detailDraft.gst_rate) || null,
    });
  };

  const saveSelectedField = (field: keyof typeof detailDraft) => {
    if (!selected) return;
    const patch: Parameters<typeof store.updateItemMaster>[1] = {};
    if (field === "item_name") patch.item_name = detailDraft.item_name || selected.item_name;
    if (field === "supplier_item_code") patch.supplier_item_code = detailDraft.supplier_item_code || null;
    if (field === "category") patch.category = detailDraft.category || "Uncategorised";
    if (field === "item_type") patch.item_type = detailDraft.item_type || "Material";
    if (field === "default_unit") patch.default_unit = detailDraft.default_unit || null;
    if (field === "fabric") patch.fabric = detailDraft.fabric || null;
    if (field === "colour") patch.colour = detailDraft.colour || null;
    if (field === "hsn_sac") patch.hsn_sac = detailDraft.hsn_sac || null;
    if (field === "gst_rate") patch.notes = withItemGstRate(selected, detailDraft.gst_rate) || null;
    updateSelected(patch);
  };

  const generateSelectedCode = async () => {
    if (!selected) return;
    const result = await store.generateItemInternalCode(selected.id);
    setDetailStatus(result.ok && result.code ? `Internal code generated: ${result.code}.` : (result.errors || ["Internal code could not be generated."]).join(" "));
  };

  const generateSelectedBarcode = async () => {
    if (!selected) return;
    const result = await store.generateItemBarcode(selected.id);
    setDetailStatus(result.ok && result.barcode ? `Barcode generated: ${result.barcode}.` : (result.errors || ["Barcode could not be generated."]).join(" "));
  };

  const runNeedAction = (key: string) => {
    if (!selected) return;
    if (key === "repair_history") {
      void store.createProductPassportFromItem(selected.id, { quantity: selected.current_stock_quantity || 1, location_id: selected.preferred_location_id || selectedLocation?.id || null });
      return;
    }
    if (key === "barcode") {
      void generateSelectedBarcode();
      return;
    }
    if (key === "code") {
      void generateSelectedCode();
      return;
    }
    if (key === "label") {
      if (selectedProduct) router.push(`/print/barcode/${selectedProduct.id}`);
      return;
    }
    if (key === "hsn") {
      setEditingField("hsn_sac");
      return;
    }
    if (key === "gst") {
      setEditingField("gst_rate");
      return;
    }
    if (key === "supplier_code") {
      setEditingField("supplier_item_code");
      return;
    }
    if (key === "location" || key === "stock") {
      setRelationView("movements");
      return;
    }
  };

  const runNextAction = () => {
    if (!selectedNextAction || !selected) return;
    if (!isRecordUtilityAction(selectedNextAction.key)) return;
    if (selectedNextAction.key === "print_label" && selectedProduct) router.push(`/print/barcode/${selectedProduct.id}`);
    if (selectedNextAction.key === "code") void generateSelectedCode();
    if (selectedNextAction.key === "barcode") void generateSelectedBarcode();
    if (selectedNextAction.key === "repair_history") void store.createProductPassportFromItem(selected.id, { quantity: selected.current_stock_quantity || 1, location_id: selected.preferred_location_id || selectedLocation?.id || null });
    if (selectedNextAction.key === "update_hsn") setEditingField("hsn_sac");
    if (selectedNextAction.key === "update_gst") setEditingField("gst_rate");
    if (selectedNextAction.key === "view_history") setRelationView("movements");
  };

  const renderEditableValue = (field: keyof typeof detailDraft, value?: string | null, missing?: string, options?: string[]) => {
    const active = editingItem || editingField === field;
    if (active) {
      const common = {
        value: detailDraft[field],
        onChange: (event: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setDetailDraft((current) => ({ ...current, [field]: event.target.value })),
        onBlur: () => saveSelectedField(field),
        className: "h-8 w-full border border-[#d8cdbc] bg-white px-2 text-right text-[12px] font-semibold text-[#211e19] outline-none focus:border-[#3f6f5a]",
      };
      return options ? (
        <select {...common}>{options.map((option) => <option key={option} value={option}>{option}</option>)}</select>
      ) : <input {...common} autoFocus={editingField === field} />;
    }
    return (
      <button type="button" onClick={() => setEditingField(field)} className={`max-w-full text-right text-[12px] font-semibold underline decoration-dotted underline-offset-4 ${value ? "text-[#211e19]" : "italic text-[#b55218]"}`}>
        {value || missing || "Add"}
      </button>
    );
  };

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
        <div className="inline-flex h-[34px] shrink-0 border border-[#d8cdbc] bg-[#fbf8f1]" aria-label="Item Master view">
          {(["table", "visual"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => setViewMode(mode)}
              className={`px-3 text-[12px] font-semibold capitalize ${
                viewMode === mode ? "bg-[#e7f0ea] text-[#315746]" : "text-[#776f63] hover:text-[#211e19]"
              }`}
            >
              {mode}
            </button>
          ))}
        </div>
        {viewMode === "visual" ? (
          <>
            <label className="grid gap-0.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-[#776f63]">
              Group
              <select value={visualGroupBy} onChange={(event) => setVisualGroupBy(event.target.value)} className="h-[34px] border border-[#d8cdbc] bg-white px-2 text-[12px] font-semibold normal-case tracking-normal text-[#211e19]">
                {visualGroupOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
            </label>
            <label className="grid gap-0.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-[#776f63]">
              Sort
              <select value={visualSortBy} onChange={(event) => setVisualSortBy(event.target.value)} className="h-[34px] border border-[#d8cdbc] bg-white px-2 text-[12px] font-semibold normal-case tracking-normal text-[#211e19]">
                {[
                  { value: "updated", label: "Recently updated" },
                  { value: "name", label: "Item name" },
                  { value: "stock", label: "Stock quantity" },
                  { value: "category", label: "Category" },
                  { value: "supplier", label: "Supplier" },
                  { value: "issue", label: "Next action" },
                  { value: "last_purchase", label: "Last purchase" },
                ].map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
            </label>
          </>
        ) : null}
        <MasterAddButton label="Add Item" onClick={() => setAddOpen(true)} />
      </MasterToolbar>

      <MasterLayout
        contextOpen={Boolean(selected)}
        context={
          selected ? (
            <MasterContextPanel title="Item Details" onClose={() => setSelectedId(null)}>
              {relationView === "supplier" ? (
                <div className="grid gap-3">
                  <button type="button" onClick={() => setRelationView("item")} className="w-fit text-[12px] font-semibold text-[#315746]">Back to Item</button>
                  <div className="flex items-start gap-2.5">
                    <MasterVisualMarker name={selectedSupplier?.name || selected.supplier_name || "Supplier"} />
                    <div className="min-w-0">
                      <p className="truncate text-base font-semibold text-[#213629]">{selectedSupplier?.name || selected.supplier_name || "Supplier Details"}</p>
                      <p className="text-[12px] text-[#776f63]">{selectedSupplier?.supplier_code || "Supplier code not added"}</p>
                    </div>
                  </div>
                  <MasterInfoRows rows={[
                    ["GSTIN", selectedSupplier?.gstin || "—"],
                    ["Phone", selectedSupplier?.phone || "—"],
                    ["Location", selectedSupplier?.location || "—"],
                    ["Linked item", selected.item_name],
                  ]} />
                  <MasterSecondaryButton onClick={() => router.push("/master?tab=suppliers")}>Open Supplier Details</MasterSecondaryButton>
                </div>
              ) : relationView === "movements" ? (
                <div className="grid gap-3">
                  <button type="button" onClick={() => setRelationView("item")} className="w-fit text-[12px] font-semibold text-[#315746]">Back to Item</button>
                  <MasterContextSection title="Movement History">
                    {selectedProduct ? store.movements.filter((movement) => movement.product_id === selectedProduct.id).slice(0, 8).map((movement) => (
                      <p key={movement.id} className="border-b border-[#e4d9c8] py-1.5 text-[12px] text-[#776f63]">
                        <span className="font-semibold text-[#211e19]">{movement.movement_type}</span> · {movement.quantity} {movement.unit || selected.default_unit || "unit"} · {formatMasterDate(movement.created_at)}
                      </p>
                    )) : <p className="text-[12px] text-[#776f63]">No linked movement history found yet.</p>}
                  </MasterContextSection>
                </div>
              ) : (
                <>
                  <div className="mb-3 flex items-start justify-between gap-2.5">
                    <div className="flex min-w-0 items-start gap-2.5">
                      <button type="button" onClick={() => setEditingField("item_name")} aria-label="Edit item image or name">
                        <MasterVisualMarker name={selected.item_name} imageUrl={imageByItem.get(selected.id)} />
                      </button>
                      <div className="min-w-0">
                        {editingItem || editingField === "item_name" ? renderEditableValue("item_name", selected.item_name, "Add name") : <button type="button" onClick={() => setEditingField("item_name")} className="truncate text-left text-base font-semibold text-[#213629] underline decoration-dotted underline-offset-4">{selected.item_name}</button>}
                        <button type="button" onClick={() => setRelationView("supplier")} className="mt-1 block truncate text-[12px] font-semibold text-[#315746] underline decoration-dotted underline-offset-4">{selected.supplier_name || "Supplier Details"}</button>
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          <button type="button" onClick={() => setEditingField("category")}><MasterStatusBadge tone="neutral">{selected.category || "Add category"}</MasterStatusBadge></button>
                          <button type="button" onClick={() => setEditingField("item_type")}><MasterStatusBadge tone={itemTypeTone(itemTypeLabel(selected))}>{itemTypeLabel(selected)}</MasterStatusBadge></button>
                        </div>
                      </div>
                    </div>
                    <button type="button" onClick={() => setEditingItem((value) => !value)} className="border border-[#d8cdbc] bg-white px-2 py-1 text-[12px] font-semibold text-[#5c5143]">{editingItem ? "Cancel" : "Edit"}</button>
                  </div>

                  <button type="button" onClick={() => setRelationView("movements")} className="mb-3 flex w-full items-center justify-between border border-[#e4d9c8] bg-[#f7f3ea] px-3 py-2 text-left">
                    <span><strong className="text-base text-[#315746]">{selected.current_stock_quantity ?? 0} {selected.default_unit || "pcs"}</strong><span className="ml-2 text-[12px] text-[#776f63]">{selectedLocation?.name || "Location missing"}</span></span>
                    <span className="text-[12px] font-semibold text-[#776f63]">View movements ↗</span>
                  </button>
                  {detailStatus ? <p className="mb-3 border border-[#d8cdbc] bg-[#f7f3ea] px-2.5 py-1.5 text-[12px] font-medium text-[#5c5143]">{detailStatus}</p> : null}

                  {selectedNextAction ? (
                    <MasterContextSection title="Next Action">
                      <button type="button" onClick={runNextAction} className="w-full rounded-md bg-[#e7f0ea] px-3 py-2 text-left text-[13px] font-semibold text-[#315746] hover:bg-[#dce9df]">
                        {selectedNextAction.label}
                        <span className="mt-0.5 block text-[11px] font-medium text-[#776f63]">{selectedNextAction.reason}</span>
                      </button>
                    </MasterContextSection>
                  ) : null}

                  {selectedAttention.length ? (
                    <MasterContextSection title="Needs Attention">
                      <div className="grid gap-1.5">
                        {selectedAttention.slice(0, 4).map((need) => (
                          <div key={need.key} className="flex items-center justify-between gap-2 rounded-md border border-[#d8cdbc] bg-[#f7f3ea] px-2 py-1 text-[12px] font-medium text-[#776f63]">
                            <span>{need.label}</span>
                            <button type="button" onClick={() => runNeedAction(need.key)} className="font-semibold text-[#315746]">{getAttentionActionLabel(need.key)}</button>
                          </div>
                        ))}
                      </div>
                    </MasterContextSection>
                  ) : null}

                  <MasterContextSection title="Codes">
                    <div className="grid gap-2">
                      <div className="flex items-center justify-between gap-2 text-[12px]"><span className="text-[#776f63]">Internal code</span>{selected.business_item_code || selectedProduct?.business_product_code ? <button type="button" onClick={() => navigator.clipboard?.writeText(selected.business_item_code || selectedProduct?.business_product_code || "")} className="font-mono font-semibold underline decoration-dotted underline-offset-4">{selected.business_item_code || selectedProduct?.business_product_code}</button> : <button type="button" onClick={() => { void generateSelectedCode(); }} className="font-semibold text-[#315746]">Generate code</button>}</div>
                      <div className="grid grid-cols-[120px_minmax(0,1fr)] items-center gap-2 text-[12px]"><span className="text-[#776f63]">Supplier code</span>{renderEditableValue("supplier_item_code", selected.supplier_item_code, "Add supplier code")}</div>
                      <div className="flex items-center justify-between gap-2 text-[12px]"><span className="text-[#776f63]">Barcode</span>{selected.barcode || selectedProduct?.barcode_value || selectedProduct?.barcode ? <button type="button" onClick={() => navigator.clipboard?.writeText(selected.barcode || selectedProduct?.barcode_value || selectedProduct?.barcode || "")} className="font-mono font-semibold underline decoration-dotted underline-offset-4">{selected.barcode || selectedProduct?.barcode_value || selectedProduct?.barcode}</button> : <button type="button" onClick={() => { void generateSelectedBarcode(); }} className="font-semibold text-[#315746]">Generate barcode</button>}</div>
                    </div>
                  </MasterContextSection>

                  {editingField && !editingItem ? (
                    <MasterContextSection title="Quick Edit">
                      <div className="grid gap-2">
                        {editingField === "category" && (
                          <div className="grid grid-cols-[94px_minmax(0,1fr)] items-center gap-2 text-[12px]"><span className="font-medium text-[#776f63]">Category</span><span className="min-w-0 justify-self-end">{renderEditableValue("category", selected.category, "Add category", ["Saree", "Fabric", "Lehenga", "Ghagra Set", "Suit", "Dupatta", "Blouse", "Component", "Other"])}</span></div>
                        )}
                        {editingField === "item_type" && (
                          <div className="grid grid-cols-[94px_minmax(0,1fr)] items-center gap-2 text-[12px]"><span className="font-medium text-[#776f63]">Item Type</span><span className="min-w-0 justify-self-end">{renderEditableValue("item_type", itemTypeLabel(selected), "Add type", ["Raw", "Semi-finished", "Finished", "Service", "Material"])}</span></div>
                        )}
                        {editingField === "default_unit" && (
                          <div className="grid grid-cols-[94px_minmax(0,1fr)] items-center gap-2 text-[12px]"><span className="font-medium text-[#776f63]">Unit</span><span className="min-w-0 justify-self-end">{renderEditableValue("default_unit", selected.default_unit || "pcs", "Add unit", ["pcs", "mtr", "kg", "set"])}</span></div>
                        )}
                        {editingField === "fabric" && (
                          <div className="grid grid-cols-[94px_minmax(0,1fr)] items-center gap-2 text-[12px]"><span className="font-medium text-[#776f63]">Material</span><span className="min-w-0 justify-self-end">{renderEditableValue("fabric", selected.fabric, "Add material")}</span></div>
                        )}
                        {editingField === "colour" && (
                          <div className="grid grid-cols-[94px_minmax(0,1fr)] items-center gap-2 text-[12px]"><span className="font-medium text-[#776f63]">Colour</span><span className="min-w-0 justify-self-end">{renderEditableValue("colour", selected.colour, "Add colour")}</span></div>
                        )}
                        {editingField === "hsn_sac" && (
                          <div className="grid grid-cols-[94px_minmax(0,1fr)] items-center gap-2 text-[12px]"><span className="font-medium text-[#776f63]">HSN / SAC</span><span className="min-w-0 justify-self-end">{renderEditableValue("hsn_sac", selected.hsn_sac, "Add HSN")}</span></div>
                        )}
                        {editingField === "gst_rate" && (
                          <div className="grid grid-cols-[94px_minmax(0,1fr)] items-center gap-2 text-[12px]"><span className="font-medium text-[#776f63]">GST %</span><span className="min-w-0 justify-self-end">{renderEditableValue("gst_rate", getItemGstRate(selected), "Add", ["", "0", "3", "5", "12", "18"])}</span></div>
                        )}
                      </div>
                    </MasterContextSection>
                  ) : null}

                  {editingItem ? (
                    <div className="mt-3 flex gap-2 border-t border-[#e4d9c8] pt-3">
                      <MasterPrimaryButton onClick={saveSelectedDetails}>Save Changes</MasterPrimaryButton>
                      <MasterSecondaryButton onClick={() => setEditingItem(false)}>Cancel</MasterSecondaryButton>
                    </div>
                  ) : (
                    <div className="mt-4 grid grid-cols-2 gap-2 border-t border-[#e4d9c8] pt-3">
                      {(selected.barcode || selectedProduct?.barcode_value || selectedProduct?.barcode) && selectedProduct && <MasterSecondaryButton onClick={() => router.push(`/print/barcode/${selectedProduct.id}`)}>Print Label</MasterSecondaryButton>}
                      {!selected.business_item_code && !selectedProduct?.business_product_code && <MasterSecondaryButton onClick={() => { void generateSelectedCode(); }}>Generate Code</MasterSecondaryButton>}
                      {!selected.barcode && !selectedProduct?.barcode_value && !selectedProduct?.barcode && <MasterSecondaryButton onClick={() => { void generateSelectedBarcode(); }}>Generate Barcode</MasterSecondaryButton>}
                      <MasterSecondaryButton onClick={() => setEditingField("hsn_sac")}>Edit HSN</MasterSecondaryButton>
                      <MasterSecondaryButton onClick={() => setRelationView("movements")}>View History</MasterSecondaryButton>
                    </div>
                  )}
                </>
              )}
            </MasterContextPanel>
          ) : null
        }
      >
        {viewMode === "visual" ? (
          groupedVisualRecords.length ? (
            <div className="grid gap-3">
              <div className="flex items-center justify-between border border-[#e4d9c8] bg-[#fbf8f1] px-3 py-2 text-[12px] font-medium text-[#776f63]">
                <span>{visualRecords.length} item{visualRecords.length === 1 ? "" : "s"}</span>
                <span>Grouped from Item Master data</span>
              </div>
              {groupedVisualRecords.map(([label, items]) => (
                <section key={label} className="grid gap-2">
                  <div className="flex items-center justify-between">
                    <h3 className="text-[12px] font-semibold uppercase tracking-[0.12em] text-[#776f63]">{label}</h3>
                    <span className="text-[11px] font-medium text-[#776f63]">{items.length} item{items.length === 1 ? "" : "s"}</span>
                  </div>
                  <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
                    {items.map((record) => {
                      const stockTone = record.stockStatus === "in_stock" ? "ok" : record.stockStatus === "low_stock" ? "warn" : "danger";
                      return (
                        <button
                          key={record.item.id}
                          type="button"
                          onClick={() => openDetail(record.item.id)}
                          className={`grid grid-cols-[40px_minmax(0,1fr)] gap-3 border bg-white p-2.5 text-left transition hover:border-[#cbbda8] hover:bg-[#fbf8f1] ${
                            selectedId === record.item.id ? "border-[#3f6f5a]" : "border-[#e4d9c8]"
                          }`}
                        >
                          <MasterVisualMarker name={record.item.item_name} imageUrl={record.imageUrl} />
                          <div className="min-w-0">
                            <div className="flex min-w-0 items-start justify-between gap-2">
                              <div className="min-w-0">
                                <p className="truncate text-[13px] font-semibold text-[#213629]">{record.item.item_name}</p>
                                <p className="truncate font-mono text-[11px] font-semibold text-[#776f63]">{record.item.business_item_code || record.product?.business_product_code || "Code pending"}</p>
                              </div>
                              <MasterStatusBadge tone={stockTone}>{record.stockStatus.replaceAll("_", " ")}</MasterStatusBadge>
                            </div>
                            <p className="mt-1 truncate text-[12px] font-medium text-[#776f63]">{record.item.supplier_item_code || "Supplier code missing"} · {record.supplier?.name || "Supplier not set"}</p>
                            <p className="mt-0.5 truncate text-[12px] text-[#776f63]">{record.item.category || "Uncategorised"} · {record.location?.name || "Location not set"}</p>
                            <div className="mt-1 flex flex-wrap gap-1">
                              {[record.item.colour, record.item.fabric, record.item.work_style].filter(Boolean).slice(0, 3).map((tag) => (
                                <span key={tag} className="rounded bg-[#f0eadd] px-1.5 py-0.5 text-[10px] font-medium text-[#776f63]">{tag}</span>
                              ))}
                            </div>
                            <div className="mt-2 flex items-center justify-between gap-2 text-[12px]">
                              <span className="font-semibold text-[#315746]">{record.stockLabel}</span>
                              <span className="truncate font-semibold text-[#315746]">{record.nextAction}</span>
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </section>
              ))}
            </div>
          ) : (
            <EmptyMasterState>No matching items.</EmptyMasterState>
          )
        ) : rows.length ? (
          <MasterTable
            minWidth={860}
            head={
              <>
                <MasterTh className="w-14">Visual</MasterTh>
                <MasterTh>Item</MasterTh>
                <MasterTh>Supplier Item Code</MasterTh>
                <MasterTh>Category / Type</MasterTh>
                <MasterTh className="w-28">Stock</MasterTh>
                <MasterTh className="w-44">Next Action / Issues</MasterTh>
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
              const passports = linkedPassports.get(item.id) || [];
              const product = passports[0] || null;
              const version = product ? store.getCurrentProductVersion(product.id) : null;
              const inventoryUnit = product ? store.inventoryUnits.find((unit) => unit.product_id === product.id) || null : null;
              const location = item.preferred_location_id ? store.locations.find((l) => l.id === item.preferred_location_id) : store.locations[0];
              const supplier = item.supplier_id ? store.parties.find((party) => party.id === item.supplier_id) || null : store.parties.find((party) => party.name === item.supplier_name) || null;
              const invoiceLinked = store.purchaseLines.some((line) => {
                const linkedLine = line as T.PurchaseLineItem & { item_master_id?: string | null; product_passport_id?: string | null };
                return linkedLine.item_master_id === item.id || passports.some((passport) => passport.id === linkedLine.product_id || passport.id === linkedLine.product_passport_id);
              });
              const nextAction = getNextRecommendedAction({
                product,
                item,
                version,
                inventoryUnit,
                location,
                supplier,
                invoiceLinked,
                barcodeLabelPrinted: Boolean(product?.label_printed || item.label_printed),
                hasOpenQcIssue: product ? store.qcRecords.some((record) => record.product_id === product.id && !["resolved", "accepted_with_discount"].includes(record.resolution_status)) : false,
                activeJobDueDate: null,
              });
              return (
                <MasterTableRow
                  key={item.id}
                  selected={selectedId === item.id}
                  onClick={() => openDetail(item.id)}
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
                    <button type="button" onClick={(event) => { event.stopPropagation(); openDetail(item.id); }} className="text-left text-[12px] font-semibold text-[#315746] hover:underline">
                      {nextAction.label}
                    </button>
                    {issues.length ? <p className="mt-1 text-[11px] text-[#776f63]">{issue.primary.label}{issue.more > 0 ? ` +${issue.more}` : ""}</p> : null}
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
  const [viewMode, setViewMode] = useState<"table" | "relationship">("table");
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
    const supplier = store.parties.find((party) => party.id === supplierId);
    if (supplier) setSelectedId(supplier.id);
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
        <div className="inline-flex h-[34px] shrink-0 border border-[#d8cdbc] bg-[#fbf8f1]" aria-label="Supplier Master view">
          {[
            { key: "table", label: "Table" },
            { key: "relationship", label: "Relationship" },
          ].map((option) => (
            <button
              key={option.key}
              type="button"
              onClick={() => setViewMode(option.key as typeof viewMode)}
              className={`px-3 text-[12px] font-semibold ${viewMode === option.key ? "bg-[#e7f0ea] text-[#315746]" : "text-[#776f63] hover:text-[#211e19]"}`}
            >
              {option.label}
            </button>
          ))}
        </div>
        <MasterAddButton label="Add Supplier" onClick={() => setAddOpen(true)} />
      </MasterToolbar>

      <MasterLayout
        contextOpen={Boolean(selected)}
        context={
          selected ? (
            <MasterContextPanel title="Supplier Details" onClose={() => setSelectedId(null)}>
              <div className="mb-3 flex items-start gap-2.5">
                <MasterVisualMarker name={selected.supplier.name} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-base font-semibold text-[#213629]">{selected.supplier.name}</p>
                  <p className="mt-0.5 font-mono text-[12px] text-[#776f63]">{selected.supplier.supplier_code || "Supplier code not set"}</p>
                  <div className="mt-1.5">
                    <MasterStatusBadge tone={selected.inactive ? "neutral" : "ok"}>{selected.inactive ? "inactive" : "active"}</MasterStatusBadge>
                  </div>
                </div>
              </div>

              <button type="button" onClick={() => router.push("/master?tab=items")} className="mb-3 flex w-full items-center justify-between border border-[#e4d9c8] bg-[#f7f3ea] px-3 py-2 text-left text-[12px]">
                <span><strong className="text-base text-[#315746]">{selected.linkedItems.length}</strong><span className="ml-2 text-[#776f63]">linked items</span></span>
                <span className="font-semibold text-[#776f63]">View linked items ↗</span>
              </button>

              {selected.issues.length ? (
                <MasterNeedsAttention issues={selected.issues} />
              ) : (
                <MasterContextSection title="Next Action">
                  <button type="button" onClick={() => router.push(`/my-work?form=purchase_entry&supplier=${selected.supplier.id}`)} className="w-full rounded-md bg-[#e7f0ea] px-3 py-2 text-left text-[13px] font-semibold text-[#315746] hover:bg-[#dce9df]">
                    Review Supplier Details
                    <span className="mt-0.5 block text-[11px] font-medium text-[#776f63]">Start Purchase Entry with this supplier when transaction work is needed.</span>
                  </button>
                </MasterContextSection>
              )}

              <MasterContextSection title="Identity">
                <MasterInfoRows rows={[
                  ["Supplier code", selected.supplier.supplier_code || <span key="sup-code" className="italic text-[#963A2F]">Not set</span>],
                  ["GSTIN", selected.supplier.gstin || <span key="gst" className="italic text-[#963A2F]">GST missing</span>],
                  ["Phone", selected.supplier.phone || "—"],
                  ["Location", selected.supplier.location || "—"],
                ]} />
              </MasterContextSection>

              <MasterContextSection title="Purchase Activity">
                <MasterInfoRows rows={[
                  ["Last purchase", formatMasterDate(selected.lastPurchase?.invoice_date || selected.lastPurchase?.created_at)],
                  ["Last amount", selected.lastPurchase ? formatMasterInr(selected.lastPurchase.total) : "—"],
                  ["Returns", String(selected.returnCount)],
                ]} />
              </MasterContextSection>

              <div className="mt-4 grid grid-cols-2 gap-2 border-t border-[#e4d9c8] pt-3">
                <MasterPrimaryButton onClick={() => router.push(`/my-work?form=purchase_entry&supplier=${selected.supplier.id}`)}>Start Purchase Entry</MasterPrimaryButton>
                <MasterSecondaryButton onClick={() => router.push(`/master?tab=items`)}>Linked Items</MasterSecondaryButton>
                <MasterSecondaryButton onClick={() => router.push(`/master?tab=items&supplier=${selected.supplier.id}`)}>Purchase History</MasterSecondaryButton>
              </div>
            </MasterContextPanel>
          ) : null
        }
      >
        {viewMode === "relationship" ? (
          rows.length ? (
            <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
              {rows.map((row) => {
                const issue = topIssue(row.issues)!;
                return (
                  <button
                    key={row.supplier.id}
                    type="button"
                    onClick={() => openDetail(row.supplier.id)}
                    className={`border bg-white p-3 text-left transition hover:border-[#cbbda8] hover:bg-[#fbf8f1] ${selectedId === row.supplier.id ? "border-[#3f6f5a]" : "border-[#e4d9c8]"}`}
                  >
                    <div className="flex items-start gap-2.5">
                      <MasterVisualMarker name={row.supplier.name} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13px] font-semibold text-[#213629]">{row.supplier.name}</p>
                        <p className="font-mono text-[11px] font-semibold text-[#776f63]">{row.supplier.supplier_code || "Code missing"}</p>
                      </div>
                      <MasterIssueBadge issue={issue.primary} more={issue.more} />
                    </div>
                    <div className="mt-3 grid grid-cols-2 gap-2 text-[12px]">
                      <span className="text-[#776f63]">GST</span><span className="truncate text-right font-semibold">{row.supplier.gstin || "Missing"}</span>
                      <span className="text-[#776f63]">Location</span><span className="truncate text-right font-semibold">{row.city}</span>
                      <span className="text-[#776f63]">Linked items</span><span className="text-right font-semibold">{row.linkedItems.length}</span>
                      <span className="text-[#776f63]">Last purchase</span><span className="text-right font-semibold">{formatMasterDate(row.lastPurchase?.invoice_date || row.lastPurchase?.created_at)}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            <EmptyMasterState>No matching suppliers.</EmptyMasterState>
          )
        ) : rows.length ? (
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
                  onClick={() => openDetail(row.supplier.id)}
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
  const [viewMode, setViewMode] = useState<"table" | "insight">("table");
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

  const openDetail = (passportId: string) => {
    const customer = store.customerPassports.find((passport) => passport.id === passportId);
    if (customer) setSelectedId(customer.id);
  };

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
        <div className="inline-flex h-[34px] shrink-0 border border-[#d8cdbc] bg-[#fbf8f1]" aria-label="Customer Master view">
          {[
            { key: "table", label: "Table" },
            { key: "insight", label: "Insight" },
          ].map((option) => (
            <button
              key={option.key}
              type="button"
              onClick={() => setViewMode(option.key as typeof viewMode)}
              className={`px-3 text-[12px] font-semibold ${viewMode === option.key ? "bg-[#e7f0ea] text-[#315746]" : "text-[#776f63] hover:text-[#211e19]"}`}
            >
              {option.label}
            </button>
          ))}
        </div>
        <MasterAddButton label="Add Customer" onClick={() => setAddOpen(true)} />
      </MasterToolbar>

      <MasterLayout
        contextOpen={Boolean(selected)}
        context={
          selected ? (
            <MasterContextPanel title="Customer Details" onClose={() => setSelectedId(null)}>
              <div className="mb-3 flex items-start gap-2.5">
                <MasterVisualMarker name={selected.passport.display_name} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-base font-semibold text-[#213629]">{selected.passport.display_name}</p>
                  <p className="mt-0.5 text-[12px] text-[#776f63]">{selected.passport.primary_phone || "No phone"}</p>
                  <div className="mt-1.5">
                    <MasterStatusBadge tone={selected.inactive ? "neutral" : "ok"}>{selected.inactive ? "inactive" : "active"}</MasterStatusBadge>
                  </div>
                </div>
              </div>

              <button type="button" onClick={() => router.push(`/my-work?form=sales_invoice&customer=${selected.passport.id}`)} className="mb-3 flex w-full items-center justify-between border border-[#e4d9c8] bg-[#f7f3ea] px-3 py-2 text-left text-[12px]">
                <span><strong className="text-base text-[#315746]">{selected.purchaseCount}</strong><span className="ml-2 text-[#776f63]">purchases</span></span>
                <span className="font-semibold text-[#776f63]">Start sale ↗</span>
              </button>

              {selected.issues.length ? (
                <MasterNeedsAttention issues={selected.issues} />
              ) : (
                <MasterContextSection title="Next Action">
                  <button type="button" onClick={() => router.push(`/my-work?form=sales_invoice&customer=${selected.passport.id}`)} className="w-full rounded-md bg-[#e7f0ea] px-3 py-2 text-left text-[13px] font-semibold text-[#315746] hover:bg-[#dce9df]">
                    Update Customer Details
                    <span className="mt-0.5 block text-[11px] font-medium text-[#776f63]">Use Customer Details for notes, then start a Sales Invoice from My Work.</span>
                  </button>
                </MasterContextSection>
              )}

              <MasterContextSection title="Preferences">
                <PreferenceChips values={selected.prefs} />
              </MasterContextSection>

              <MasterContextSection title="Activity">
                <MasterInfoRows rows={[
                  ["Last activity", formatMasterDate(selected.lastActivity)],
                  ["Total purchases", String(selected.purchaseCount)],
                  ["Returns", selected.hasReturn ? "Yes" : "—"],
                  ["Alterations", selected.hasAlteration ? "Pending" : "—"],
                ]} />
              </MasterContextSection>

              <MasterContextSection title="Recent Products">
                {selected.recentProducts.length ? (
                  <ul className="grid gap-1">
                    {selected.recentProducts.map((p) => (
                      <li key={p.id} className="truncate text-[13px] font-medium text-[#213629]">{p.title}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-[12px] italic text-[#aca397]">No recent products</p>
                )}
              </MasterContextSection>

              <div className="mt-4 grid grid-cols-2 gap-2 border-t border-[#e4d9c8] pt-3">
                <MasterPrimaryButton onClick={() => router.push(`/my-work?form=sales_invoice&customer=${selected.passport.id}`)}>Start Sale</MasterPrimaryButton>
                <MasterSecondaryButton onClick={() => store.addCustomerPreference(selected.passport.id, "note", "Follow-up requested")}>Mark Follow-up</MasterSecondaryButton>
              </div>
            </MasterContextPanel>
          ) : null
        }
      >
        {viewMode === "insight" ? (
          rows.length ? (
            <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
              {rows.map((row) => {
                const issue = topIssue(row.issues)!;
                const budget = row.passport.preferred_budget_min || row.passport.preferred_budget_max
                  ? `${row.passport.preferred_budget_min ? formatMasterInr(row.passport.preferred_budget_min) : "—"} – ${row.passport.preferred_budget_max ? formatMasterInr(row.passport.preferred_budget_max) : "—"}`
                  : "Budget not set";
                return (
                  <button
                    key={row.passport.id}
                    type="button"
                    onClick={() => openDetail(row.passport.id)}
                    className={`border bg-white p-3 text-left transition hover:border-[#cbbda8] hover:bg-[#fbf8f1] ${selectedId === row.passport.id ? "border-[#3f6f5a]" : "border-[#e4d9c8]"}`}
                  >
                    <div className="flex items-start gap-2.5">
                      <MasterVisualMarker name={row.passport.display_name} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13px] font-semibold text-[#213629]">{row.passport.display_name}</p>
                        <p className="truncate text-[11px] font-semibold text-[#776f63]">{row.passport.primary_phone || "No phone"}</p>
                      </div>
                      <MasterIssueBadge issue={issue.primary} more={issue.more} />
                    </div>
                    <div className="mt-3 grid gap-2 text-[12px]">
                      <PreferenceChips values={row.prefs.slice(0, 5)} />
                      <div className="grid grid-cols-2 gap-2">
                        <span className="text-[#776f63]">Budget</span><span className="truncate text-right font-semibold">{budget}</span>
                        <span className="text-[#776f63]">Purchases</span><span className="text-right font-semibold">{row.purchaseCount}</span>
                        <span className="text-[#776f63]">Last activity</span><span className="text-right font-semibold">{formatMasterDate(row.lastActivity)}</span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            <EmptyMasterState>No matching customers.</EmptyMasterState>
          )
        ) : rows.length ? (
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
                  onClick={() => openDetail(row.passport.id)}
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

/* ======================================================= RECORD WORKSPACE */

function MasterRecordShell({
  title,
  subtitle,
  badge,
  visual,
  children,
  actions,
}: {
  title: string;
  subtitle?: string | null;
  badge?: string;
  visual: ReactNode;
  children: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <section className="min-h-[calc(100vh-13rem)] border border-[#e4d9c8] bg-[#fbf8f1]">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#e4d9c8] px-4 py-3">
        <div className="flex min-w-0 items-start gap-3">
          {visual}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="truncate text-[20px] font-semibold text-[#213629]">{title}</h2>
              {badge ? <MasterStatusBadge tone={badge === "active" || badge === "ready" ? "ok" : "neutral"}>{badge}</MasterStatusBadge> : null}
            </div>
            {subtitle ? <p className="mt-1 text-[13px] font-medium text-[#776f63]">{subtitle}</p> : null}
          </div>
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
      <div className="grid gap-4 p-4">{children}</div>
    </section>
  );
}

function RecordSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border border-[#e4d9c8] bg-white p-4">
      <h3 className="mb-3 border-b border-[#e4d9c8] pb-2 text-[12px] font-semibold uppercase tracking-[0.14em] text-[#776f63]">{title}</h3>
      {children}
    </section>
  );
}

function EditableRecordField({
  label,
  value,
  placeholder = "Add",
  onSave,
  options,
}: {
  label: string;
  value?: string | null;
  placeholder?: string;
  onSave: (value: string) => void;
  options?: string[];
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value || "");

  useEffect(() => {
    setDraft(value || "");
  }, [value]);

  const commit = () => {
    onSave(draft.trim());
    setEditing(false);
  };

  return (
    <div className="grid grid-cols-[150px_minmax(0,1fr)] items-center gap-3 py-1.5 text-[13px]">
      <span className="font-medium text-[#776f63]">{label}</span>
      {editing ? (
        <div className="flex min-w-0 gap-2 justify-self-end">
          {options ? (
            <select value={draft} onChange={(event) => setDraft(event.target.value)} className="h-8 min-w-[170px] border border-[#d8cdbc] bg-white px-2 text-right font-semibold text-[#211e19] outline-none focus:border-[#3f6f5a]">
              <option value="">Select</option>
              {options.map((option) => <option key={option} value={option}>{option}</option>)}
            </select>
          ) : (
            <input value={draft} onChange={(event) => setDraft(event.target.value)} autoFocus className="h-8 min-w-[170px] border border-[#d8cdbc] bg-white px-2 text-right font-semibold text-[#211e19] outline-none focus:border-[#3f6f5a]" />
          )}
          <button type="button" onClick={commit} className="h-8 border border-[#3f6f5a] bg-[#e7f0ea] px-2 text-[12px] font-semibold text-[#315746]">Save</button>
        </div>
      ) : (
        <button type="button" onClick={() => setEditing(true)} className={`min-w-0 justify-self-end text-right font-semibold underline decoration-dotted underline-offset-4 ${value ? "text-[#211e19]" : "italic text-[#b55218]"}`}>
          {value || placeholder}
        </button>
      )}
    </div>
  );
}

function ItemRecordDetails({ itemId, onOpenRecord }: { itemId: string; onOpenRecord: (kind: RecordKind, recordId: string, label: string) => void }) {
  const store = useOSStore();
  const router = useRouter();
  const [status, setStatus] = useState("");
  const item = store.itemMasters.find((row) => row.id === itemId) || null;
  const passports = item ? store.products.filter((product) => product.item_master_id === item.id) : [];
  const product = passports[0] || null;
  const version = product ? store.getCurrentProductVersion(product.id) : null;
  const inventoryUnit = product ? store.inventoryUnits.find((unit) => unit.product_id === product.id) || null : null;
  const location = item?.preferred_location_id ? store.locations.find((row) => row.id === item.preferred_location_id) : store.locations[0];
  const supplier = item?.supplier_id ? store.parties.find((party) => party.id === item.supplier_id) || null : store.parties.find((party) => party.name === item?.supplier_name) || null;
  const imageUrl = product ? version?.photo_url || store.media.find((media) => media.product_id === product.id && media.media_type === "image")?.media_url : null;
  const invoiceLinked = item ? store.purchaseLines.some((line) => {
    const linkedLine = line as T.PurchaseLineItem & { item_master_id?: string | null; product_passport_id?: string | null };
    return linkedLine.item_master_id === item.id || passports.some((passport) => passport.id === linkedLine.product_id || passport.id === linkedLine.product_passport_id);
  }) : false;
  const record = item ? { product, item, version, inventoryUnit, location, supplier, invoiceLinked, barcodeLabelPrinted: Boolean(product?.label_printed || item.label_printed), hasOpenQcIssue: product ? store.qcRecords.some((qc) => qc.product_id === product.id && !["resolved", "accepted_with_discount"].includes(qc.resolution_status)) : false, activeJobDueDate: null } : null;
  const nextAction = record ? getNextRecommendedAction(record) : null;
  const attention = record ? getItemNeedsAttention(record) : [];
  const utilityNextAction = nextAction && isRecordUtilityAction(nextAction.key) ? nextAction : null;
  const utilityAttention = attention.filter((need) => isRecordUtilityAction(need.key));

  if (!item) return <EmptyMasterState>Item not found.</EmptyMasterState>;

  const updateItem = (patch: Parameters<typeof store.updateItemMaster>[1]) => {
    store.updateItemMaster(item.id, patch);
    setStatus("Item Details updated.");
  };
  const runCode = async () => {
    const result = await store.generateItemInternalCode(item.id);
    setStatus(result.ok && result.code ? `Internal code generated: ${result.code}.` : (result.errors || ["Internal code could not be generated."]).join(" "));
  };
  const runBarcode = async () => {
    const result = await store.generateItemBarcode(item.id);
    setStatus(result.ok && result.barcode ? `Barcode generated: ${result.barcode}.` : (result.errors || ["Barcode could not be generated."]).join(" "));
  };
  const runNeedAction = (key: string) => {
    if (key === "code") void runCode();
    else if (key === "barcode") void runBarcode();
    else if (key === "label" && product) router.push(`/print/barcode/${product.id}`);
    else if (key === "hsn") updateItem({ hsn_sac: item.hsn_sac || "5407" });
    else if (key === "gst") updateItem({ notes: withItemGstRate(item, getItemGstRate(item) || "5") || null });
    else if (key === "supplier_code") updateItem({ supplier_item_code: item.supplier_item_code || "ADD-CODE" });
  };

  return (
    <MasterRecordShell
      title={item.item_name}
      subtitle={supplier?.name || item.supplier_name || "Supplier not linked"}
      badge={item.status}
      visual={<MasterVisualMarker name={item.item_name} imageUrl={imageUrl || undefined} />}
      actions={<><MasterSecondaryButton onClick={() => updateItem({ notes: item.notes || "Reviewed from Item Details" })}>Add note</MasterSecondaryButton>{product ? <MasterPrimaryButton onClick={() => router.push(`/print/barcode/${product.id}`)}>Print label</MasterPrimaryButton> : <MasterPrimaryButton onClick={() => { void runBarcode(); }}>Generate barcode</MasterPrimaryButton>}</>}
    >
      {status ? <p className="border border-[#e4d9c8] bg-[#f7f3ea] px-3 py-2 text-[13px] font-medium text-[#315746]">{status}</p> : null}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="grid gap-4">
          {utilityNextAction ? (
            <RecordSection title="Next Action">
              <button type="button" onClick={() => runNeedAction(utilityNextAction.key)} className="w-full bg-[#e7f0ea] px-4 py-3 text-left text-[14px] font-semibold text-[#315746]">
                {utilityNextAction.label}
                <span className="mt-1 block text-[12px] font-medium text-[#776f63]">{utilityNextAction.reason}</span>
              </button>
            </RecordSection>
          ) : null}
          <RecordSection title="Needs Attention">
            {utilityAttention.length ? (
              <div className="grid gap-2">
                {utilityAttention.map((need) => (
                  <div key={need.key} className="flex items-center justify-between gap-3 border border-[#e4d9c8] bg-[#f7f3ea] px-3 py-2 text-[13px]">
                    <span className="font-medium text-[#776f63]">{need.label}</span>
                    <button type="button" onClick={() => runNeedAction(need.key)} className="font-semibold text-[#315746]">{getAttentionActionLabel(need.key)}</button>
                  </div>
                ))}
              </div>
            ) : <p className="text-[13px] font-medium text-[#776f63]">No immediate item issues.</p>}
          </RecordSection>
          <RecordSection title="Identity">
            <EditableRecordField label="Item name" value={item.item_name} onSave={(value) => updateItem({ item_name: value || item.item_name })} />
            <EditableRecordField label="Supplier item code" value={item.supplier_item_code} placeholder="Add supplier code" onSave={(value) => updateItem({ supplier_item_code: value || null })} />
            <EditableRecordField label="Category" value={item.category} onSave={(value) => updateItem({ category: value || "Uncategorised" })} options={["Saree", "Fabric", "Lehenga", "Ghagra Set", "Suit", "Dupatta", "Blouse", "Component", "Other"]} />
            <EditableRecordField label="Item type" value={itemTypeLabel(item)} onSave={(value) => updateItem({ item_type: value || item.item_type })} options={["Raw", "Semi-finished", "Finished", "Service", "Material"]} />
            <EditableRecordField label="Material" value={item.fabric} placeholder="Add material" onSave={(value) => updateItem({ fabric: value || null })} />
            <EditableRecordField label="Colour" value={item.colour} placeholder="Add colour" onSave={(value) => updateItem({ colour: value || null })} />
            <EditableRecordField label="HSN / SAC" value={item.hsn_sac} placeholder="Add HSN" onSave={(value) => updateItem({ hsn_sac: value || null })} />
            <EditableRecordField label="GST %" value={getItemGstRate(item)} placeholder="Add GST" onSave={(value) => updateItem({ notes: withItemGstRate(item, value) || null })} options={["0", "3", "5", "12", "18"]} />
          </RecordSection>
        </div>
        <div className="grid content-start gap-4">
          <RecordSection title="Codes">
            <MasterInfoRows rows={[
              ["Internal code", item.business_item_code || product?.business_product_code || <button key="code" type="button" onClick={() => { void runCode(); }} className="font-semibold text-[#315746]">Generate code</button>],
              ["Supplier code", item.supplier_item_code || <span key="supplier-code" className="italic text-[#b55218]">Not assigned</span>],
              ["Barcode", item.barcode || product?.barcode_value || product?.barcode || <button key="barcode" type="button" onClick={() => { void runBarcode(); }} className="font-semibold text-[#315746]">Generate barcode</button>],
            ]} />
          </RecordSection>
          <RecordSection title="Stock">
            <MasterInfoRows rows={[
              ["Total stock", `${item.current_stock_quantity ?? 0} ${item.default_unit || "pcs"}`],
              ["Location", location?.name || "Location missing"],
              ["Status", item.status],
            ]} />
          </RecordSection>
          <RecordSection title="Actions">
            <div className="grid grid-cols-2 gap-2">
              {supplier ? <MasterSecondaryButton onClick={() => onOpenRecord("supplier", supplier.id, `Supplier · ${supplier.name}`)}>Supplier Details</MasterSecondaryButton> : null}
              {product ? <MasterSecondaryButton onClick={() => router.push(`/print/barcode/${product.id}`)}>Print label</MasterSecondaryButton> : null}
              {!item.business_item_code && !product?.business_product_code ? <MasterSecondaryButton onClick={() => { void runCode(); }}>Generate code</MasterSecondaryButton> : null}
              {!item.barcode && !product?.barcode_value && !product?.barcode ? <MasterSecondaryButton onClick={() => { void runBarcode(); }}>Generate barcode</MasterSecondaryButton> : null}
              <MasterSecondaryButton onClick={() => navigator.clipboard?.writeText(item.supplier_item_code || item.business_item_code || product?.business_product_code || "")}>Copy code</MasterSecondaryButton>
            </div>
          </RecordSection>
        </div>
      </div>
    </MasterRecordShell>
  );
}

function SupplierRecordDetails({ supplierId, onOpenRecord }: { supplierId: string; onOpenRecord: (kind: RecordKind, recordId: string, label: string) => void }) {
  const store = useOSStore();
  const [status, setStatus] = useState("");
  const supplier = store.parties.find((party) => party.id === supplierId) || null;
  const linkedItems = supplier ? store.itemMasters.filter((item) => item.supplier_id === supplier.id || item.supplier_name === supplier.name) : [];
  const purchases = supplier ? store.purchases.filter((purchase) => purchase.supplier_id === supplier.id) : [];
  const returns = supplier ? store.purchaseReturns.filter((entry) => entry.supplier_id === supplier.id && !["closed", "cancelled"].includes(entry.status)) : [];
  const lastPurchase = [...purchases].sort((a, b) => String(b.invoice_date || b.created_at).localeCompare(String(a.invoice_date || a.created_at)))[0] || null;
  const issues = supplier ? supplierIssues(supplier, linkedItems.length, returns.length, purchases.length > 0) : [];

  if (!supplier) return <EmptyMasterState>Supplier not found.</EmptyMasterState>;
  const updateSupplier = (patch: Parameters<typeof store.updateExternalParty>[1]) => {
    store.updateExternalParty(supplier.id, patch);
    setStatus("Supplier Details updated.");
  };

  return (
    <MasterRecordShell
      title={supplier.name}
      subtitle={supplier.supplier_code || "Supplier code not set"}
      badge={supplier.metadata?.inactive ? "inactive" : "active"}
      visual={<MasterVisualMarker name={supplier.name} />}
      actions={<><MasterSecondaryButton onClick={() => updateSupplier({ notes: supplier.notes || "Reviewed from Supplier Details" })}>Add note</MasterSecondaryButton><MasterPrimaryButton onClick={() => navigator.clipboard?.writeText(supplier.supplier_code || supplier.gstin || supplier.name)}>Copy supplier code</MasterPrimaryButton></>}
    >
      {status ? <p className="border border-[#e4d9c8] bg-[#f7f3ea] px-3 py-2 text-[13px] font-medium text-[#315746]">{status}</p> : null}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="grid gap-4">
          <RecordSection title="Next Action / Issues">
            {issues.length ? <MasterNeedsAttention issues={issues} /> : <p className="text-[13px] font-medium text-[#776f63]">Supplier record is complete enough for purchase entry.</p>}
          </RecordSection>
          <RecordSection title="Identity">
            <EditableRecordField label="Supplier name" value={supplier.name} onSave={(value) => updateSupplier({ name: value || supplier.name })} />
            <EditableRecordField label="Supplier code" value={supplier.supplier_code} placeholder="Add code" onSave={(value) => updateSupplier({ supplier_code: value || null })} />
            <EditableRecordField label="GSTIN" value={supplier.gstin} placeholder="Add GSTIN" onSave={(value) => updateSupplier({ gstin: value || null })} />
            <EditableRecordField label="Phone" value={supplier.phone} placeholder="Add phone" onSave={(value) => updateSupplier({ phone: value || null })} />
            <EditableRecordField label="Location" value={supplier.location} placeholder="Add location" onSave={(value) => updateSupplier({ location: value || null })} />
            <EditableRecordField label="Payment terms" value={supplier.default_payment_terms} placeholder="Add terms" onSave={(value) => updateSupplier({ default_payment_terms: value || null })} />
          </RecordSection>
          <RecordSection title="Linked Items">
            {linkedItems.length ? (
              <div className="grid gap-2">
                {linkedItems.slice(0, 8).map((item) => (
                  <button key={item.id} type="button" onClick={() => onOpenRecord("item", item.id, `Item · ${item.item_name}`)} className="flex items-center justify-between border border-[#e4d9c8] bg-[#f7f3ea] px-3 py-2 text-left text-[13px]">
                    <span className="font-semibold text-[#213629]">{item.item_name}</span>
                    <span className="font-mono text-[12px] text-[#776f63]">{item.supplier_item_code || "No supplier code"}</span>
                  </button>
                ))}
              </div>
            ) : <p className="text-[13px] font-medium text-[#776f63]">No linked items yet.</p>}
          </RecordSection>
        </div>
        <div className="grid content-start gap-4">
          <RecordSection title="Purchase Activity">
            <MasterInfoRows rows={[
              ["Linked items", `${linkedItems.length} items`],
              ["Last purchase", formatMasterDate(lastPurchase?.invoice_date || lastPurchase?.created_at)],
              ["Last amount", lastPurchase ? formatMasterInr(lastPurchase.total) : "—"],
              ["Open returns", String(returns.length)],
            ]} />
          </RecordSection>
          <RecordSection title="Actions">
            <div className="grid gap-2">
              {!supplier.supplier_code ? <MasterPrimaryButton onClick={() => updateSupplier({ supplier_code: supplier.name.split(/\s+/).map((part) => part[0]).join("").slice(0, 4).toUpperCase() || "SUP" })}>Generate supplier code</MasterPrimaryButton> : null}
              <MasterSecondaryButton onClick={() => navigator.clipboard?.writeText(supplier.supplier_code || supplier.name)}>Copy supplier code</MasterSecondaryButton>
              <MasterSecondaryButton onClick={() => updateSupplier({ notes: supplier.notes || "Reviewed from Supplier Details" })}>Add note</MasterSecondaryButton>
            </div>
          </RecordSection>
        </div>
      </div>
    </MasterRecordShell>
  );
}

function CustomerRecordDetails({ customerId, onOpenRecord }: { customerId: string; onOpenRecord: (kind: RecordKind, recordId: string, label: string) => void }) {
  const store = useOSStore();
  const [newPreference, setNewPreference] = useState("");
  const [status, setStatus] = useState("");
  const customer = store.customerPassports.find((passport) => passport.id === customerId) || null;
  const prefs = customer ? [...customer.preferred_colours, ...customer.preferred_fabrics, ...customer.preferred_occasions, ...customer.preferred_categories].filter(Boolean) : [];
  const sales = customer ? store.saleEntries.filter((sale) => sale.customer_passport_id === customer.id || sale.customer_id === customer.customer_id) : [];
  const interactions = customer ? store.interactions.filter((interaction) => interaction.customer_passport_id === customer.id || interaction.customer_id === customer.customer_id) : [];
  const recentProducts = interactions.map((interaction) => store.products.find((product) => product.id === interaction.product_id)).filter(Boolean).filter((product, index, all) => all.findIndex((row) => row!.id === product!.id) === index).slice(0, 6) as T.Product[];
  const lastActivity = [...sales.map((sale) => sale.sale_date || sale.created_at), ...interactions.map((interaction) => interaction.created_at), customer?.updated_at || ""].filter(Boolean).sort().at(-1) || null;
  const hasReturn = customer ? store.salesReturns.some((entry) => (entry.customer_passport_id === customer.id || entry.customer_id === customer.customer_id) && entry.status !== "cancelled") : false;
  const hasAlteration = customer ? store.alterationRequests.some((entry) => (entry.customer_id === customer.customer_id || entry.customer_passport_id === customer.id) && !["done", "cancelled", "completed", "closed"].includes(entry.status)) : false;
  const issues = customer ? customerIssues(customer, prefs, hasReturn, hasAlteration, daysBetween(lastActivity)) : [];

  if (!customer) return <EmptyMasterState>Customer not found.</EmptyMasterState>;

  const updateCustomer = (patch: Parameters<typeof store.updateCustomerPassport>[1]) => {
    store.updateCustomerPassport(customer.id, patch);
    setStatus("Customer Details updated.");
  };
  const addPreference = () => {
    const value = newPreference.trim();
    if (!value) return;
    store.addCustomerPreference(customer.id, "style", value);
    updateCustomer({ preferred_categories: Array.from(new Set([...customer.preferred_categories, value])) });
    setNewPreference("");
  };

  return (
    <MasterRecordShell
      title={customer.display_name}
      subtitle={customer.primary_phone || "Phone not added"}
      badge={customer.status}
      visual={<MasterVisualMarker name={customer.display_name} />}
      actions={<><MasterSecondaryButton onClick={() => updateCustomer({ internal_notes: customer.internal_notes ? `${customer.internal_notes}\nFollow-up marked ${new Date().toLocaleDateString("en-IN")}` : `Follow-up marked ${new Date().toLocaleDateString("en-IN")}` })}>Mark follow-up</MasterSecondaryButton><MasterPrimaryButton onClick={() => navigator.clipboard?.writeText(customer.primary_phone || customer.display_name)}>Copy contact</MasterPrimaryButton></>}
    >
      {status ? <p className="border border-[#e4d9c8] bg-[#f7f3ea] px-3 py-2 text-[13px] font-medium text-[#315746]">{status}</p> : null}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="grid gap-4">
          <RecordSection title="Next Action / Issues">
            {issues.length ? <MasterNeedsAttention issues={issues} /> : <p className="text-[13px] font-medium text-[#776f63]">Customer record is ready for sales service.</p>}
          </RecordSection>
          <RecordSection title="Identity">
            <EditableRecordField label="Customer name" value={customer.display_name} onSave={(value) => updateCustomer({ display_name: value || customer.display_name })} />
            <EditableRecordField label="Phone" value={customer.primary_phone} placeholder="Add phone" onSave={(value) => updateCustomer({ primary_phone: value || null })} />
            <EditableRecordField label="Budget min" value={customer.preferred_budget_min ? String(customer.preferred_budget_min) : ""} placeholder="Add budget" onSave={(value) => updateCustomer({ preferred_budget_min: Number(value || 0) || null })} />
            <EditableRecordField label="Budget max" value={customer.preferred_budget_max ? String(customer.preferred_budget_max) : ""} placeholder="Add budget" onSave={(value) => updateCustomer({ preferred_budget_max: Number(value || 0) || null })} />
          </RecordSection>
          <RecordSection title="Preferences">
            <PreferenceChips values={prefs} />
            <div className="mt-3 flex gap-2">
              <input value={newPreference} onChange={(event) => setNewPreference(event.target.value)} placeholder="Add preference..." className="h-9 min-w-0 flex-1 border border-[#d8cdbc] bg-white px-3 text-[13px] outline-none focus:border-[#3f6f5a]" />
              <MasterSecondaryButton onClick={addPreference}>Add</MasterSecondaryButton>
            </div>
          </RecordSection>
          <RecordSection title="Related Items">
            {recentProducts.length ? (
              <div className="grid gap-2">
                {recentProducts.map((product) => {
                  const item = product.item_master_id ? store.itemMasters.find((row) => row.id === product.item_master_id) : null;
                  return (
                    <button key={product.id} type="button" onClick={() => item && onOpenRecord("item", item.id, `Item · ${item.item_name}`)} className="flex items-center justify-between border border-[#e4d9c8] bg-[#f7f3ea] px-3 py-2 text-left text-[13px]">
                      <span className="font-semibold text-[#213629]">{item?.item_name || product.title}</span>
                      <span className="text-[12px] text-[#776f63]">Open item</span>
                    </button>
                  );
                })}
              </div>
            ) : <p className="text-[13px] font-medium text-[#776f63]">No recent products linked yet.</p>}
          </RecordSection>
        </div>
        <div className="grid content-start gap-4">
          <RecordSection title="Activity">
            <MasterInfoRows rows={[
              ["Last activity", formatMasterDate(lastActivity)],
              ["Purchases", String(sales.length)],
              ["Returns", hasReturn ? "Yes" : "—"],
              ["Alterations", hasAlteration ? "Pending" : "—"],
            ]} />
          </RecordSection>
          <RecordSection title="Customer Requests">
            <p className="text-[13px] font-medium text-[#776f63]">{customer.style_notes || customer.internal_notes || "No active request. Add notes from the customer conversation."}</p>
          </RecordSection>
          <RecordSection title="Actions">
            <div className="grid gap-2">
              <MasterPrimaryButton onClick={addPreference}>Add preference</MasterPrimaryButton>
              <MasterSecondaryButton onClick={() => updateCustomer({ internal_notes: customer.internal_notes ? `${customer.internal_notes}\nNote added ${new Date().toLocaleDateString("en-IN")}` : `Note added ${new Date().toLocaleDateString("en-IN")}` })}>Add note</MasterSecondaryButton>
              <MasterSecondaryButton onClick={() => navigator.clipboard?.writeText(customer.primary_phone || customer.display_name)}>Copy contact</MasterSecondaryButton>
            </div>
          </RecordSection>
        </div>
      </div>
    </MasterRecordShell>
  );
}

function VisualDiscoveryPanel({ onOpenRecord }: { onOpenRecord: (kind: RecordKind, recordId: string, label: string) => void }) {
  const store = useOSStore();
  const filterAnchor = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [supplierFilter, setSupplierFilter] = useState("all");
  const [locationFilter, setLocationFilter] = useState("all");
  const [stockFilter, setStockFilter] = useState("all");
  const [groupBy, setGroupBy] = useState("category");
  const [sortBy, setSortBy] = useState("updated");

  const imageByProduct = useMemo(() => {
    const map = new Map<string, string>();
    store.media.forEach((media) => {
      if (media.product_id && media.media_type === "image" && !map.has(media.product_id)) map.set(media.product_id, media.media_url);
    });
    return map;
  }, [store.media]);

  const records = useMemo<DiscoveryRecord[]>(() => store.itemMasters.map((item) => {
    const product = store.products.find((entry) => entry.item_master_id === item.id) || null;
    const supplier = item.supplier_id
      ? store.parties.find((party) => party.id === item.supplier_id) || null
      : store.parties.find((party) => party.name === item.supplier_name) || null;
    const unit = product ? store.inventoryUnits.find((entry) => entry.product_id === product.id) || null : null;
    const location = (item.preferred_location_id && store.locations.find((entry) => entry.id === item.preferred_location_id))
      || (unit?.location_id && store.locations.find((entry) => entry.id === unit.location_id))
      || null;
    const stockStatus = visualDiscoveryStatus(item);
    const nextAction = !item.business_item_code
      ? "Generate code"
      : !item.barcode
        ? "Generate barcode"
        : (item.current_stock_quantity ?? 0) <= 0
          ? "Review stock"
          : "Open details";
    const searchText = [
      item.item_name,
      item.business_item_code,
      item.barcode,
      item.supplier_item_code,
      item.category,
      item.item_type,
      item.fabric,
      item.colour,
      item.style,
      item.work_style,
      item.occasion,
      item.embroidery,
      supplier?.name,
      supplier?.supplier_code,
      location?.name,
      stockStatus,
      nextAction,
      product?.title,
      product?.business_product_code,
      product?.barcode_value,
    ].filter(Boolean).join(" ");
    return {
      item,
      product,
      supplier,
      location,
      imageUrl: product ? imageByProduct.get(product.id) || null : null,
      stockLabel: `${item.current_stock_quantity ?? 0} ${item.default_unit || "pcs"}`,
      stockStatus,
      nextAction,
      searchText,
    };
  }), [imageByProduct, store.inventoryUnits, store.itemMasters, store.locations, store.parties, store.products]);

  const categories = useMemo(() => Array.from(new Set(records.map((record) => record.item.category).filter(Boolean))).sort(), [records]);
  const suppliers = useMemo(() => Array.from(new Map(records.flatMap((record) => record.supplier ? [[record.supplier.id, record.supplier.name]] : [])).entries()), [records]);
  const locations = useMemo(() => Array.from(new Map(records.flatMap((record) => record.location ? [[record.location.id, record.location.name]] : [])).entries()), [records]);
  const filtered = useMemo(() => sortDiscoveryRecords(records.filter((record) => {
    if (!matchesQuery([record.searchText], query)) return false;
    if (categoryFilter !== "all" && record.item.category !== categoryFilter) return false;
    if (supplierFilter !== "all" && record.supplier?.id !== supplierFilter) return false;
    if (locationFilter !== "all" && record.location?.id !== locationFilter) return false;
    if (stockFilter !== "all" && record.stockStatus !== stockFilter) return false;
    return true;
  }), sortBy), [categoryFilter, locationFilter, query, records, sortBy, stockFilter, supplierFilter]);
  const grouped = useMemo(() => {
    const groups = new Map<string, DiscoveryRecord[]>();
    filtered.forEach((record) => {
      const label = visualDiscoveryGroupLabel(record, groupBy);
      groups.set(label, [...(groups.get(label) || []), record]);
    });
    return Array.from(groups.entries());
  }, [filtered, groupBy]);

  const filtersActive = categoryFilter !== "all" || supplierFilter !== "all" || locationFilter !== "all" || stockFilter !== "all";
  const clearFilters = () => {
    setCategoryFilter("all");
    setSupplierFilter("all");
    setLocationFilter("all");
    setStockFilter("all");
  };
  const stockTone = (status: DiscoveryRecord["stockStatus"]) => status === "in_stock" ? "ok" : status === "low_stock" ? "warn" : "danger";

  return (
    <div className="grid gap-3">
      <MasterToolbar>
        <MasterSearchBar value={query} onChange={setQuery} placeholder="Search visual records by item, code, supplier, colour, fabric..." />
        <div ref={filterAnchor} className="relative">
          <MasterFilterButton active={filtersActive} open={filtersOpen} onClick={() => setFiltersOpen((value) => !value)} />
          <MasterFilterPopover open={filtersOpen} onClose={() => setFiltersOpen(false)} anchorRef={filterAnchor} title="Filter visual records">
            <MasterFilterSelect label="Category" value={categoryFilter} onChange={setCategoryFilter} options={[{ value: "all", label: "All categories" }, ...categories.map((category) => ({ value: category, label: category }))]} />
            <MasterFilterSelect label="Supplier" value={supplierFilter} onChange={setSupplierFilter} options={[{ value: "all", label: "All suppliers" }, ...suppliers.map(([id, name]) => ({ value: id, label: name }))]} />
            <MasterFilterSelect label="Location" value={locationFilter} onChange={setLocationFilter} options={[{ value: "all", label: "All locations" }, ...locations.map(([id, name]) => ({ value: id, label: name }))]} />
            <MasterFilterSelect label="Stock status" value={stockFilter} onChange={setStockFilter} options={[{ value: "all", label: "All stock" }, { value: "in_stock", label: "In stock" }, { value: "low_stock", label: "Low stock" }, { value: "out_of_stock", label: "Out of stock" }]} />
            <MasterClearFilters onClick={clearFilters} />
          </MasterFilterPopover>
        </div>
        <MasterFilterSelect label="Group" value={groupBy} onChange={setGroupBy} options={[{ value: "category", label: "Category" }, { value: "location", label: "Location" }, { value: "stock", label: "Stock status" }, { value: "supplier", label: "Supplier" }, { value: "none", label: "No grouping" }]} />
        <MasterFilterSelect label="Sort" value={sortBy} onChange={setSortBy} options={[{ value: "updated", label: "Recently updated" }, { value: "stock", label: "Stock quantity" }, { value: "name", label: "Name A-Z" }, { value: "category", label: "Category" }, { value: "supplier", label: "Supplier" }, { value: "status", label: "Stock status" }]} />
      </MasterToolbar>

      <div className="flex items-center justify-between border-y border-[#e4d9c8] bg-[#fbf8f1] px-3 py-2 text-[12px] font-medium text-muted">
        <span>{filtered.length} visual record{filtered.length === 1 ? "" : "s"}</span>
        <span>Similarity and trend signals stay hidden until real data is connected.</span>
      </div>

      {grouped.length ? grouped.map(([label, items]) => (
        <section key={label} className="grid gap-2">
          <div className="flex items-center justify-between">
            <h3 className="text-[12px] font-semibold uppercase tracking-[0.12em] text-[#776f63]">{label}</h3>
            <span className="text-[11px] font-medium text-muted">{items.length} item{items.length === 1 ? "" : "s"}</span>
          </div>
          <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
            {items.map((record) => (
              <button
                key={record.item.id}
                type="button"
                onClick={() => onOpenRecord("item", record.item.id, `Item · ${record.item.item_name}`)}
                className="grid grid-cols-[40px_minmax(0,1fr)] gap-3 border border-[#e4d9c8] bg-white p-2.5 text-left transition hover:border-[#cbbda8] hover:bg-[#fbf8f1]"
              >
                <MasterVisualMarker name={record.item.item_name} imageUrl={record.imageUrl} />
                <div className="min-w-0">
                  <div className="flex min-w-0 items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-[13px] font-semibold text-[#213629]">{record.item.item_name}</p>
                      <p className="truncate font-mono text-[11px] font-semibold text-muted">{record.item.business_item_code || record.product?.business_product_code || "Code pending"}</p>
                    </div>
                    <MasterStatusBadge tone={stockTone(record.stockStatus)}>{record.stockStatus.replaceAll("_", " ")}</MasterStatusBadge>
                  </div>
                  <p className="mt-1 truncate text-[12px] font-medium text-muted">{record.item.supplier_item_code || "Supplier code missing"} · {record.location?.name || "Location not set"}</p>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {[record.item.category, record.item.colour, record.item.fabric].filter(Boolean).slice(0, 3).map((tag) => (
                      <span key={tag} className="rounded bg-[#f0eadd] px-1.5 py-0.5 text-[10px] font-medium text-muted">{tag}</span>
                    ))}
                  </div>
                  <div className="mt-2 flex items-center justify-between gap-2 text-[12px]">
                    <span className="font-semibold text-[#315746]">{record.stockLabel}</span>
                    <span className="font-semibold text-[#315746]">{record.nextAction}</span>
                  </div>
                </div>
              </button>
            ))}
          </div>
        </section>
      )) : (
        <EmptyMasterState>
          <p>No visual records found.</p>
          <p className="mt-1 text-[12px]">Try clearing filters or adding Item Master records first.</p>
        </EmptyMasterState>
      )}
    </div>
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

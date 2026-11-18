"use client";
import { ProductShareSheet } from "@/components/share/ProductShareSheet";
import { canShare } from "@/lib/share/policy";
import { PRODUCT_SHARE_LIMIT } from "@/lib/share/product-photos";
import { PassportButton } from '@/components/passport/PassportButton';

import Link from "next/link";
import { useMemo, useState } from "react";
import type { ReactNode } from "react";
import { ArrowRightLeft, Barcode, Boxes, Camera, ClipboardList, PackagePlus, RefreshCw, Search, Truck } from "lucide-react";
import { BulkActionBar, PassportSelectionToolbar, PassportSelectButton } from "@/components/os/BulkActionBar";
import { InventoryBulkTransferDrawer } from "@/components/inventory/InventoryBulkTransferDrawer";
import { FilterDropdown } from "@/components/os/FilterDropdown";
import { ProductCodeScannerDialog } from "@/components/os/ProductCodeScannerDialog";
import { StatusBadge } from "@/components/os/StatusBadge";
import { getProductLabelCodes } from "@/lib/product-labels";
import { canViewField } from "@/lib/persona";
import { formatHumanLabel, formatStatusLabel } from "@/lib/os-format";
import { useOSStore } from "@/lib/os-store";
import type * as T from "@/lib/os-types";

type LegacyInventoryView = "overview" | "stock" | "wip" | "movements" | "passport";
type InventorySection = "stock" | "item-master" | "reorder" | "supplier-items" | "movements";

const sections: Array<{ id: InventorySection; label: string }> = [
  { id: "stock", label: "Stock" },
  { id: "item-master", label: "Item Master" },
  { id: "reorder", label: "Reorder" },
  { id: "supplier-items", label: "Supplier Items" },
  { id: "movements", label: "Movements" },
];

const sectionFromLegacyView = (view: LegacyInventoryView): InventorySection => view === "movements" ? "movements" : "stock";
const money = (value?: number | null) => value == null ? "Not recorded" : `Rs ${Number(value).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const dateLabel = (value?: string | null) => value ? new Date(value).toLocaleDateString("en-IN") : "Not recorded";

export function InventoryWorkspace({ view = "passport" }: { view?: LegacyInventoryView }) {
  const s = useOSStore();
  const [section, setSection] = useState<InventorySection>(sectionFromLegacyView(view));
  const [query, setQuery] = useState("");
  const [supplierFilter, setSupplierFilter] = useState("all");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [stockFilter, setStockFilter] = useState("all");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectionMode, setSelectionMode] = useState(false);
  const [sharing, setSharing] = useState<string[]>([]);
  const [transferOpen, setTransferOpen] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [message, setMessage] = useState("");
  const showRates = canViewField(s.activeUser.role, "accounting") || ["owner", "admin", "accounts", "purchase"].includes(s.activeUser.role);
  const canReorder = ["owner", "admin", "accounts", "purchase"].includes(s.activeUser.role);

  const selectSection = (next: InventorySection) => {
    setSection(next);
    setSelectedIds([]);
    setSelectionMode(false);
  };

  const currentVersion = (productId: string) => s.getCurrentProductVersion(productId);
  const productUnits = (productId: string) => s.inventoryUnits.filter((unit) => unit.product_id === productId);
  const stockQuantity = (productId: string) => productUnits(productId).filter((unit) => !["sold", "written_off"].includes(unit.status)).reduce((sum, unit) => sum + Number(unit.quantity || 0), 0);
  const linkedProducts = (itemMasterId: string) => s.products.filter((product) => product.item_master_id === itemMasterId);
  const activeJobFor = (productId: string) => s.jobs.find((job) => job.product_id === productId && !["completed", "cancelled"].includes(job.status));

  const categories = useMemo(() => Array.from(new Set(s.itemMasters.map((item) => item.category).filter(Boolean))).sort(), [s.itemMasters]);
  const suppliers = useMemo(() => s.parties.filter((party) => ["supplier", "manufacturer"].includes(party.party_type)).sort((a, b) => a.name.localeCompare(b.name)), [s.parties]);

  const stockRows = s.products.map((product) => {
    const units = s.inventoryUnits.filter((unit) => unit.product_id === product.id && !["sold", "written_off"].includes(unit.status));
    const quantity = units.reduce((sum, unit) => sum + Number(unit.quantity || 0), 0);
    const version = currentVersion(product.id);
    const locationId = version?.location || product.current_location_id || units[0]?.location_id;
    const location = s.locations.find((entry) => entry.id === locationId);
    const job = activeJobFor(product.id);
    const holder = job ? s.parties.find((party) => party.id === job.assigned_party_id)?.name || "Production partner" : s.companyEntities.find((entity) => entity.id === product.current_entity_id)?.name || "Business";
    const itemMaster = product.item_master_id ? s.itemMasters.find((item) => item.id === product.item_master_id) : null;
    return { product, units, quantity, version, location, job, holder, itemMaster };
  }).filter((row) => row.quantity > 0 || row.job);

  const filteredStock = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return stockRows.filter(({ product, units, version, location, holder, itemMaster }) => {
      if (supplierFilter !== "all" && product.supplier_id !== supplierFilter && itemMaster?.supplier_id !== supplierFilter) return false;
      if (categoryFilter !== "all" && product.category !== categoryFilter && itemMaster?.category !== categoryFilter) return false;
      if (statusFilter !== "all" && !units.some((unit) => unit.status === statusFilter) && product.status !== statusFilter) return false;
      if (!needle) return true;
      const supplier = s.parties.find((party) => party.id === (itemMaster?.supplier_id || product.supplier_id));
      const invoiceReferences = s.purchaseLines.filter((line) => line.product_id === product.id || line.item_master_id === itemMaster?.id).map((line) => s.purchases.find((purchase) => purchase.id === line.purchase_entry_id)?.invoice_number);
      return [product.title, product.id, product.business_product_code, product.barcode_value, product.barcode, product.supplier_item_code, itemMaster?.item_name, itemMaster?.supplier_item_code, itemMaster?.hsn_sac, supplier?.name, product.category, version?.stage, location?.name, holder, ...invoiceReferences].some((value) => String(value || "").toLowerCase().includes(needle));
    });
  }, [query, stockRows, supplierFilter, categoryFilter, statusFilter, s.parties, s.purchaseLines, s.purchases]);

  const filteredItems = (() => {
    const needle = query.trim().toLowerCase();
    return s.itemMasters.filter((item) => {
      if (supplierFilter !== "all" && item.supplier_id !== supplierFilter) return false;
      if (categoryFilter !== "all" && item.category !== categoryFilter) return false;
      if (statusFilter !== "all" && item.status !== statusFilter) return false;
      if (stockFilter === "zero" && Number(item.current_stock_quantity || 0) !== 0) return false;
      if (stockFilter === "low" && (!item.reorder_level || Number(item.current_stock_quantity || 0) > item.reorder_level)) return false;
      if (stockFilter === "reorderable" && !item.reorderable) return false;
      if (stockFilter === "linked" && !linkedProducts(item.id).length) return false;
      if (!needle) return true;
      return [item.item_name, item.item_type, item.category, item.category_code, item.supplier_name, item.supplier_item_code, item.supplier_item_description, item.hsn_sac, item.default_unit, item.status].some((value) => String(value || "").toLowerCase().includes(needle));
    });
  })();

  const reorderItems = useMemo(() => filteredItems.filter((item) => item.reorderable && (Number(item.current_stock_quantity || 0) <= Number(item.reorder_level || 0) || Number(item.current_stock_quantity || 0) === 0)), [filteredItems]);
  const selectedStock = stockRows.filter((row) => selectedIds.includes(row.product.id));
  const toggleSelection = (productId: string) => {
    setSelectionMode(true);
    setSelectedIds((current) => current.includes(productId) ? current.filter((id) => id !== productId) : [...current, productId]);
  };
  const clearSelection = () => { setSelectedIds([]); setSelectionMode(false); };

  const requestReorder = (item: T.ItemMaster) => {
    const task = s.createItemReorderRequest(item.id);
    setMessage(task ? `Reorder task ready for ${item.item_name}.` : "Reorder task could not be created for this role or an open task already exists.");
  };

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted">Inventory</p>
          <h1 className="mt-1 font-display text-3xl text-ink">Stock and Item Master</h1>
          <p className="mt-1 text-sm font-medium text-muted">Current physical stock and reusable supplier items in one operational record.</p>
        </div>
        <Link href="/purchase" className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-sage px-4 text-sm font-semibold text-white"><PackagePlus size={16} />Add item</Link>
      </header>

      <nav aria-label="Inventory views" className="flex gap-1 overflow-x-auto border-b border-border/80">
        {sections.map((item) => <button key={item.id} onClick={() => selectSection(item.id)} className={`${section === item.id ? "border-sage text-sageDark" : "border-transparent text-muted hover:text-ink"} min-h-10 shrink-0 border-b-2 px-3 text-sm font-medium`}>{item.label}</button>)}
      </nav>

      <section className="rounded-xl bg-white p-2.5 ring-1 ring-border/70">
        <div className="flex flex-col gap-2 xl:flex-row xl:items-center">
          <label className="flex min-h-10 flex-1 items-center gap-2 rounded-lg bg-sageSoft px-3">
            <Search size={17} className="text-muted" />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search product, item, supplier code, HSN, barcode, location, invoice..." className="w-full bg-transparent text-sm font-medium text-ink outline-none placeholder:text-muted/70" />
          </label>
          <button onClick={() => setScannerOpen(true)} className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-white px-3 text-sm font-medium text-ink ring-1 ring-border/80"><Camera size={16} />Scan</button>
          {section !== "movements" && <FilterDropdown label="Supplier" value={supplierFilter} options={[{ value: "all", label: "All suppliers" }, ...suppliers.map((supplier) => ({ value: supplier.id, label: supplier.name }))]} onChange={setSupplierFilter} />}
          {section !== "movements" && <FilterDropdown label="Category" value={categoryFilter} options={[{ value: "all", label: "All categories" }, ...categories.map((category) => ({ value: category, label: category }))]} onChange={setCategoryFilter} />}
          {section === "stock" && <FilterDropdown label="Status" value={statusFilter} options={["all", "in_stock", "reserved", "in_production", "transferred", "returned", "damaged"].map((value) => ({ value, label: value === "all" ? "All statuses" : formatStatusLabel(value) }))} onChange={setStatusFilter} />}
          {["item-master", "reorder", "supplier-items"].includes(section) && <FilterDropdown label="Items" value={stockFilter} options={[{ value: "all", label: "All items" }, { value: "zero", label: "Zero stock" }, { value: "low", label: "Low stock" }, { value: "reorderable", label: "Reorderable" }, { value: "linked", label: "Has passports" }]} onChange={setStockFilter} />}
        </div>
      </section>

      {message && <p className="rounded-lg bg-sageSoft px-3 py-2 text-sm font-medium text-sageDark">{message}</p>}

      {section === "stock" && <>
        <PassportSelectionToolbar active={selectionMode} selectedCount={selectedIds.length} totalCount={filteredStock.length} onToggle={() => { if (selectionMode) clearSelection(); else setSelectionMode(true); }} onClear={clearSelection} onSelectAll={() => { setSelectionMode(true); setSelectedIds(current => [...new Set([...current, ...filteredStock.map(row => row.product.id)])]); }} label="Select stock records" />
        <RecordTable headings={["Product", "Item Master", "Quantity", "Location", "Stage / Holder", "Barcode", "Next action"]}>
          {filteredStock.map(({ product, quantity, version, location, holder, itemMaster, job }) => {
            const codes = getProductLabelCodes(product);
            return <tr key={product.id} className="border-t border-border/60 hover:bg-surface/20">
              <td className="px-3 py-3"><div className="flex items-start gap-2">{selectionMode && <PassportSelectButton selected={selectedIds.includes(product.id)} onToggle={() => toggleSelection(product.id)} />}<div><PassportButton productId={product.id}>{product.title}</PassportButton><p className="mt-0.5 text-xs text-muted">{codes.productCode}</p></div></div></td>
              <td className="px-3 py-3 text-sm text-ink">{itemMaster ? <Link href={`/inventory/items/${itemMaster.id}`} className="font-medium text-sageDark">{itemMaster.supplier_item_code || itemMaster.item_name}</Link> : <span className="text-muted">Not linked</span>}</td>
              <td className="px-3 py-3 text-sm font-medium text-ink">{quantity} {version?.unit || "pcs"}</td>
              <td className="px-3 py-3 text-sm text-ink">{location?.name || "Location pending"}</td>
              <td className="px-3 py-3"><p className="text-sm font-medium text-ink">{formatStatusLabel(version?.stage || product.status)}</p><p className="text-xs text-muted">{holder}</p></td>
              <td className="px-3 py-3 text-xs font-medium text-muted">{codes.barcodeValue}</td>
              <td className="px-3 py-3"><Link href={job ? `/products/${product.id}?tab=production&milestone=job-receive` : `/products/${product.id}?tab=inventory&milestone=location`} className="inline-flex min-h-8 items-center rounded-lg bg-sageSoft px-3 text-xs font-semibold text-sageDark">{job ? "Receive work" : "Open stock"}</Link></td>
            </tr>;
          })}
        </RecordTable>
        {!filteredStock.length && <EmptyState title="No current stock matches this view" text="Try another search or add stock through Purchase." />}
      </>}

      {section === "item-master" && <>
        <RecordTable headings={["Item", "Supplier", "Category / HSN", "Last purchase", "Current / Total", "Reorder", "Passports", "Action"]}>
          {filteredItems.map((item) => <tr key={item.id} className="border-t border-border/60 hover:bg-surface/20">
            <td className="px-3 py-3"><p className="font-semibold text-ink">{item.item_name}</p><p className="mt-0.5 text-xs text-muted">{item.supplier_item_code || "Supplier code not recorded"}</p></td>
            <td className="px-3 py-3 text-sm text-ink">{item.supplier_name || s.parties.find((party) => party.id === item.supplier_id)?.name || "Supplier not recorded"}</td>
            <td className="px-3 py-3"><p className="text-sm text-ink">{item.category}</p><p className="text-xs text-muted">HSN {item.hsn_sac || "not recorded"}</p></td>
            <td className="px-3 py-3"><p className="text-sm text-ink">{showRates ? money(item.last_purchase_rate) : "Restricted"}</p><p className="text-xs text-muted">{dateLabel(item.last_purchase_date)}</p></td>
            <td className="px-3 py-3"><p className="text-sm font-medium text-ink">{item.current_stock_quantity || 0} {item.default_unit || "units"}</p><p className="text-xs text-muted">{item.total_purchased_quantity || 0} purchased</p></td>
            <td className="px-3 py-3"><StatusBadge value={item.reorderable ? "reorderable" : "not_reorderable"} /></td>
            <td className="px-3 py-3 text-sm font-medium text-ink">{linkedProducts(item.id).length}</td>
            <td className="px-3 py-3"><div className="flex flex-wrap gap-2"><Link href={`/inventory/items/${item.id}`} className="rounded-lg bg-sageSoft px-3 py-2 text-xs font-semibold text-sageDark">View item</Link>{canReorder && item.reorderable && <button onClick={() => requestReorder(item)} className="rounded-lg bg-white px-3 py-2 text-xs font-semibold text-ink ring-1 ring-border/70">Reorder</button>}</div></td>
          </tr>)}
        </RecordTable>
        {!filteredItems.length && <EmptyState title="No inventory items yet" text="Items will appear here when products are created from purchase invoices or added manually." />}
      </>}

      {section === "reorder" && <>
        <RecordTable headings={["Item", "Supplier", "Current stock", "Reorder level", "Last purchase", "Suggested quantity", "Action"]}>
          {reorderItems.map((item) => {
            const suggested = item.reorder_level && item.reorder_level > Number(item.current_stock_quantity || 0) ? item.reorder_level - Number(item.current_stock_quantity || 0) : null;
            const task = s.workItems.find((work) => work.linked_item_master_id === item.id && work.type === "reorder_item" && !["done", "cancelled"].includes(work.status));
            return <tr key={item.id} className="border-t border-border/60">
              <td className="px-3 py-3"><Link href={`/inventory/items/${item.id}`} className="font-semibold text-ink hover:text-sageDark">{item.item_name}</Link><p className="text-xs text-muted">{item.supplier_item_code || "No supplier code"}</p></td>
              <td className="px-3 py-3 text-sm text-ink">{item.supplier_name || "Supplier not recorded"}</td>
              <td className="px-3 py-3 text-sm font-medium text-ink">{item.current_stock_quantity || 0} {item.default_unit || "units"}</td>
              <td className="px-3 py-3 text-sm text-ink">{item.reorder_level ?? "Not set"}</td>
              <td className="px-3 py-3"><p className="text-sm text-ink">{showRates ? money(item.last_purchase_rate) : "Restricted"}</p><p className="text-xs text-muted">{dateLabel(item.last_purchase_date)}</p></td>
              <td className="px-3 py-3 text-sm text-ink">{suggested ?? "Set reorder level"}</td>
              <td className="px-3 py-3">{task ? <StatusBadge value={task.status} /> : canReorder ? <button onClick={() => requestReorder(item)} className="rounded-lg bg-sage px-3 py-2 text-xs font-semibold text-white">Create reorder task</button> : <span className="text-xs text-muted">Purchase access required</span>}</td>
            </tr>;
          })}
        </RecordTable>
        {!reorderItems.length && <EmptyState title="No items currently need reorder" text="Enable reorder and set a reorder level from an Item Master record." />}
      </>}

      {section === "supplier-items" && <SupplierItemsView items={filteredItems} showRates={showRates} onReorder={canReorder ? requestReorder : null} />}

      {section === "movements" && <MovementLedger movements={s.movements} query={query} store={s} />}

      <BulkActionBar count={selectedIds.length} actions={[...(canShare(s.activeUser.role as never, "product", "photos") ? [{
        label: "Share selected", onClick: () => setSharing([...selectedIds]), disabled: selectedIds.length > PRODUCT_SHARE_LIMIT,
        disabledReason: selectedIds.length > PRODUCT_SHARE_LIMIT ? `Choose up to ${PRODUCT_SHARE_LIMIT} products per share.` : undefined,
      }] : []), { label: "Transfer", onClick: () => setTransferOpen(true) }, { label: "Print barcodes", onClick: () => { window.location.href = `/print/barcodes?ids=${encodeURIComponent(selectedIds.join(","))}`; }, tone: "light" }]} onClear={clearSelection} />
      {sharing.length > 0 && <ProductShareSheet ids={sharing} onClose={() => setSharing([])} onDone={setMessage} />}
      {transferOpen && <InventoryBulkTransferDrawer selectedProductIds={selectedStock.map((row) => row.product.id)} onClose={() => setTransferOpen(false)} onDone={() => { setTransferOpen(false); clearSelection(); }} />}
      <ProductCodeScannerDialog open={scannerOpen} onClose={() => setScannerOpen(false)} title="Scan product QR or barcode" />
    </div>
  );
}

function RecordTable({ headings, children }: { headings: string[]; children: ReactNode }) {
  return <div className="overflow-x-auto rounded-xl bg-white ring-1 ring-border/70"><table className="w-full min-w-[920px] border-collapse text-left"><thead><tr>{headings.map((heading) => <th key={heading} className="bg-surface/55 px-3 py-2.5 text-xs font-semibold uppercase tracking-[0.08em] text-muted">{heading}</th>)}</tr></thead><tbody>{children}</tbody></table></div>;
}

function EmptyState({ title, text }: { title: string; text: string }) {
  return <div className="rounded-xl bg-white px-5 py-10 text-center ring-1 ring-border/70"><Boxes size={28} className="mx-auto text-muted/50" /><p className="mt-3 font-semibold text-ink">{title}</p><p className="mt-1 text-sm text-muted">{text}</p></div>;
}

function SupplierItemsView({ items, showRates, onReorder }: { items: T.ItemMaster[]; showRates: boolean; onReorder: ((item: T.ItemMaster) => void) | null }) {
  const s = useOSStore();
  const supplierGroups = useMemo(() => {
    const map = new Map<string, T.ItemMaster[]>();
    items.forEach((item) => {
      const key = item.supplier_id || "supplier-pending";
      map.set(key, [...(map.get(key) || []), item]);
    });
    return Array.from(map.entries());
  }, [items]);
  if (!supplierGroups.length) return <EmptyState title="No supplier items found" text="Supplier relationships appear when Item Master records are linked to purchases." />;
  return <div className="space-y-3">{supplierGroups.map(([supplierId, supplierItems]) => {
    const supplier = s.parties.find((party) => party.id === supplierId);
    const purchases = s.purchases.filter((purchase) => purchase.supplier_id === supplierId);
    const returns = s.purchaseReturns.filter((row) => row.supplier_id === supplierId);
    const totalValue = purchases.reduce((sum, purchase) => sum + Number(purchase.total || 0), 0);
    const latest = [...purchases].sort((a, b) => String(b.invoice_date || b.created_at).localeCompare(String(a.invoice_date || a.created_at)))[0];
    return <section key={supplierId} className="rounded-xl bg-white ring-1 ring-border/70">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border/70 p-3">
        <div><h2 className="font-semibold text-ink">{supplier?.name || supplierItems[0]?.supplier_name || "Supplier pending"}</h2><p className="mt-1 text-xs text-muted">{supplier?.supplier_code || "No supplier code"} · GSTIN {supplier?.gstin || "not recorded"}</p></div>
        <div className="flex flex-wrap gap-4 text-xs text-muted"><span>{supplierItems.length} linked items</span><span>Last purchase {dateLabel(latest?.invoice_date)}</span>{showRates && <span>{money(totalValue)} purchased</span>}<span>{returns.length} returns/issues</span></div>
      </div>
      <div className="overflow-x-auto"><table className="w-full min-w-[760px]"><tbody>{supplierItems.map((item) => <tr key={item.id} className="border-t border-border/50"><td className="px-3 py-3"><Link href={`/inventory/items/${item.id}`} className="font-medium text-ink hover:text-sageDark">{item.item_name}</Link><p className="text-xs text-muted">{item.supplier_item_code || "No supplier item code"}</p></td><td className="px-3 py-3 text-sm text-ink">{item.category}</td><td className="px-3 py-3 text-sm text-ink">{showRates ? money(item.last_purchase_rate) : "Restricted"}</td><td className="px-3 py-3 text-sm text-ink">{item.current_stock_quantity || 0} {item.default_unit || "units"}</td><td className="px-3 py-3 text-sm text-ink">{s.products.filter((product) => product.item_master_id === item.id).length} passports</td><td className="px-3 py-3">{onReorder && item.reorderable && <button onClick={() => onReorder(item)} className="rounded-lg bg-sageSoft px-3 py-2 text-xs font-semibold text-sageDark">Reorder</button>}</td></tr>)}</tbody></table></div>
    </section>;
  })}</div>;
}

function MovementLedger({ movements, query, store }: { movements: T.InventoryMovement[]; query: string; store: ReturnType<typeof useOSStore> }) {
  const needle = query.trim().toLowerCase();
  const rows = movements.filter((movement) => {
    const product = store.products.find((item) => item.id === movement.product_id);
    const item = movement.item_master_id ? store.itemMasters.find((entry) => entry.id === movement.item_master_id) : null;
    return !needle || [product?.title, product?.business_product_code, product?.barcode_value, item?.item_name, item?.supplier_item_code, movement.movement_type, movement.reason, store.locations.find((location) => location.id === movement.from_location_id)?.name, store.locations.find((location) => location.id === movement.to_location_id)?.name].some((value) => String(value || "").toLowerCase().includes(needle));
  }).sort((a, b) => b.created_at.localeCompare(a.created_at));
  return <><RecordTable headings={["Date", "Product", "Item Master", "Movement", "From", "To", "Quantity", "Linked record", "Created by"]}>{rows.map((movement) => {
    const product = store.products.find((item) => item.id === movement.product_id);
    const item = movement.item_master_id ? store.itemMasters.find((entry) => entry.id === movement.item_master_id) : null;
    const version = store.getCurrentProductVersion(movement.product_id);
    const actor = store.users.find((user) => user.id === movement.authorized_by);
    return <tr key={movement.id} className="border-t border-border/60"><td className="px-3 py-3 text-xs text-muted">{dateLabel(movement.created_at)}</td><td className="px-3 py-3"><Link href={`/products/${movement.product_id}?tab=inventory&milestone=movements`} className="font-medium text-ink hover:text-sageDark">{product?.title || "Stock item"}</Link><p className="text-xs text-muted">{product?.business_product_code || product?.id}</p></td><td className="px-3 py-3 text-sm text-ink">{item?.supplier_item_code || item?.item_name || "Not linked"}</td><td className="px-3 py-3"><StatusBadge value={movement.movement_type} /></td><td className="px-3 py-3 text-sm text-ink">{store.locations.find((location) => location.id === movement.from_location_id)?.name || "External"}</td><td className="px-3 py-3 text-sm text-ink">{store.locations.find((location) => location.id === movement.to_location_id)?.name || "External"}</td><td className="px-3 py-3 text-sm font-medium text-ink">{movement.quantity} {movement.unit || version?.unit || "units"}</td><td className="px-3 py-3 text-xs text-muted">{movement.related_document_id || "Not linked"}</td><td className="px-3 py-3 text-sm text-ink">{actor?.name || "System"}</td></tr>;
  })}</RecordTable>{!rows.length && <EmptyState title="No movements found" text="Inventory movements will appear as stock is received, transferred, issued, returned, sold, or adjusted." />}</>;
}
